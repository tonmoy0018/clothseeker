import { randomUUID } from "node:crypto";

import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";

import { ForbiddenError, type Actor } from "@/lib/auth/policy";
import { garmentImage } from "@/lib/ai/worker/try-on";
import { startingBlueprint } from "@/lib/blueprint/blueprint";
import { lengthAtSizeMCm } from "@/lib/blueprint/measurements";
import { tshirtOutline } from "@/lib/blueprint/outline";
import { blueprintAreas, pictureFrame } from "@/lib/blueprint/template";
import { DEFAULT_TSHIRT_TEMPLATE_CONFIG } from "@/lib/catalog/default-template";
import { SIZE_ORDER } from "@/lib/catalog/size-chart";
import { addDesignToCart, DesignError, getDesignForEdit, saveBlueprintDesign, saveDesign } from "@/lib/design/service";
import { placeOrder } from "@/lib/orders/checkout";
import { patternData } from "@/lib/production/pattern-data";
import { buildPatternPdf } from "@/lib/production/pdf/pattern";
import { getAdminOrder } from "@/lib/production/queries";
import { blueprintRows, specSheetData } from "@/lib/production/spec-data";
import { parsePrintFiles } from "@/lib/orders/print-files";
import { MockPaymentProvider } from "@/lib/payments/mock";
import { PREVIEW_WIDTH } from "@/lib/renderer/render";
import { addToCart } from "@/lib/shop/cart";
import { findBlueprintProduct, listProducts, parseProductFilters } from "@/lib/shop/catalog";
import { ShopError } from "@/lib/shop/errors";
import { designSignature } from "@/lib/tryon/rules";
import { BUCKETS } from "@/lib/storage/buckets";
import { MemoryStorageAdapter } from "@/lib/storage/memory";
import type { Blueprint } from "@/types/blueprint";
import { parseDesignSpec, type DesignLayer } from "@/types/design-spec";

import { pdfText } from "../fixtures/pdf-text";

import { createProduct, createUser, db, resetDatabaseBeforeEach } from "./helpers";

// Made-to-measure T-shirts: the blueprint form saves through the design service, which checks the
// blueprint, builds the design from it on the server and keeps it to the customer who owns it.

resetDatabaseBeforeEach();

let storage: MemoryStorageAdapter;
beforeEach(() => {
  storage = new MemoryStorageAdapter();
});

const BASE_MINOR = 120_000;

async function tshirtProduct() {
  const product = await createProduct({
    slug: "made-to-measure-tshirt",
    garmentType: "tshirt",
    variants: SIZE_ORDER.map((size) => ({ size, color: "White", priceMinor: BASE_MINOR, stock: 5 })),
  });
  const template = await db.customizationTemplate.create({
    data: { productId: product.id, version: 1, config: DEFAULT_TSHIRT_TEMPLATE_CONFIG, isActive: true, aiEnabled: true },
  });
  return { product, template };
}

const blueprint = (change: Partial<Blueprint> = {}): Blueprint => ({
  ...startingBlueprint("women", { fit: "oversized", neckline: "v-neck", sleeves: "long", hem: "curved" }, "L"),
  ...change,
});

async function expectDesignError(promise: Promise<unknown>, code: DesignError["code"]) {
  await expect(promise).rejects.toSatisfy((e) => e instanceof DesignError && e.code === code);
}

describe("saveBlueprintDesign", () => {
  it("saves a design built from the blueprint, priced with its style choices, and reloads the same blueprint", async () => {
    const { product, template } = await tshirtProduct();
    const customer = await createUser();
    const input = blueprint();

    const saved = await saveBlueprintDesign(db, storage, customer, { blueprint: input });

    expect(saved.productId).toBe(product.id);
    const design = await db.design.findUniqueOrThrow({ where: { id: saved.designId } });
    expect(design).toMatchObject({ customerId: customer.id, productId: product.id, templateId: template.id, status: "SAVED", startedFrom: "SHOP" });
    const spec = parseDesignSpec(design.spec);
    expect(spec.blueprint).toEqual(input);
    expect(spec.size).toBe("L");
    expect(spec.styleOptions).toEqual({ fit: "oversized", neckline: "v-neck", sleeveLength: "long", hem: "curved" });
    expect(storage.has(BUCKETS.designAssets, saved.previewKey)).toBe(true);
    // Base for size L, plus the template's oversized fit and long sleeves.
    expect(saved.price.totalMinor).toBe(BASE_MINOR + 15_000 + 12_000);

    const reloaded = await getDesignForEdit(db, storage, customer, saved.designId, product.id);
    expect(reloaded?.spec.blueprint).toEqual(input);
  });

  it("replaces the blueprint of the customer's own design and keeps its colours and items", async () => {
    const { product } = await tshirtProduct();
    const customer = await createUser();
    const first = await saveBlueprintDesign(db, storage, customer, { blueprint: blueprint() });
    const designed = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: first.designId } })).spec);
    await saveDesign(db, storage, customer, { designId: first.designId, spec: { ...designed, parts: { body: { color: "#1b1b1b" } } } });

    const changed = blueprint({ fit: "regular", measurements: { ...blueprint().measurements, chestCm: 120, hemCm: 120 } });
    const second = await saveBlueprintDesign(db, storage, customer, { designId: first.designId, blueprint: changed });

    expect(second.designId).toBe(first.designId);
    const spec = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: first.designId } })).spec);
    expect(spec.blueprint).toEqual(changed);
    expect(spec.styleOptions.fit).toBe("regular");
    expect(spec.parts).toEqual({ body: { color: "#1b1b1b" } });
    expect(await db.design.count({ where: { productId: product.id } })).toBe(1);
  });

  it("refuses a blueprint that can't be sewn or read, and saves nothing", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const tooWideNeck = blueprint({ measurements: { ...blueprint().measurements, neckCm: 26, shoulderCm: 36 } });

    await expect(saveBlueprintDesign(db, storage, customer, { blueprint: tooWideNeck })).rejects.toSatisfy(
      (e) => e instanceof DesignError && e.code === "INVALID" && e.issues[0]?.path === "blueprint.measurements.neckCm" && e.message.includes("neck is wider"),
    );
    await expectDesignError(saveBlueprintDesign(db, storage, customer, { blueprint: { ...blueprint(), fit: "baggy" } }), "INVALID");
    await expectDesignError(saveBlueprintDesign(db, storage, customer, { blueprint: blueprint({ measurements: { ...blueprint().measurements, chestCm: 110.25 } }) }), "INVALID");
    expect(await db.design.count()).toBe(0);
  });

  it("only touches the customer's own T-shirt designs", async () => {
    await tshirtProduct();
    const owner = await createUser();
    const other = await createUser();
    const admin = await createUser("ADMIN");
    const saved = await saveBlueprintDesign(db, storage, owner, { blueprint: blueprint() });

    await expectDesignError(saveBlueprintDesign(db, storage, other, { designId: saved.designId, blueprint: blueprint() }), "NOT_FOUND");
    await expectDesignError(saveBlueprintDesign(db, storage, owner, { designId: "not-a-uuid", blueprint: blueprint() }), "INVALID");
    await expect(saveBlueprintDesign(db, storage, admin, { blueprint: blueprint() })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await getDesignForEdit(db, storage, other, saved.designId, saved.productId)).toBeNull();
  });

  it("says when made-to-measure T-shirts aren't offered", async () => {
    const customer = await createUser();
    await expectDesignError(saveBlueprintDesign(db, storage, customer, { blueprint: blueprint() }), "NOT_CUSTOMIZABLE");
  });
});

describe("a blueprint design saved from the design screen", () => {
  it("takes its size and style from the blueprint, never from the client", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const saved = await saveBlueprintDesign(db, storage, customer, { blueprint: blueprint() });
    const spec = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: saved.designId } })).spec);

    await saveDesign(db, storage, customer, { designId: saved.designId, spec: { ...spec, size: "XS", styleOptions: { ...spec.styleOptions, fit: "slim" } } });

    const stored = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: saved.designId } })).spec);
    expect(stored.size).toBe("L");
    expect(stored.styleOptions.fit).toBe("oversized");
  });

  it("can't drop its blueprint or carry an unsewable one", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const saved = await saveBlueprintDesign(db, storage, customer, { blueprint: blueprint() });
    const spec = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: saved.designId } })).spec);
    const { blueprint: _dropped, ...withoutBlueprint } = spec;

    await expectDesignError(saveDesign(db, storage, customer, { designId: saved.designId, spec: withoutBlueprint }), "INVALID");
    const unsewable = { ...spec, blueprint: blueprint({ measurements: { ...blueprint().measurements, hemCm: 100 } }) };
    await expectDesignError(saveDesign(db, storage, customer, { designId: saved.designId, spec: unsewable }), "INVALID");
  });
});

describe("the T-shirt drawn from its blueprint", () => {
  const provider = new MockPaymentProvider("test-webhook-secret-0123456789abcdef");
  const ADDRESS = { name: "Ava Rahman", phone: "+8801712345678", line1: "House 12, Road 5, Dhanmondi", city: "Dhaka", postalCode: "1205" };

  /** A saved blueprint design, then coloured with a text item on its left sleeve, from the design screen. */
  async function decorated(customer: Actor, input: Blueprint, box: Partial<Pick<DesignLayer, "x" | "y" | "w" | "h">> = {}) {
    const first = await saveBlueprintDesign(db, storage, customer, { blueprint: input });
    const spec = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: first.designId } })).spec);
    const text: DesignLayer = { id: "sleeve-text", areaId: "left-sleeve", kind: "text", x: 0.2, y: 0.3, w: 0.5, h: 0.15, rotation: 0, text: { content: "TEAM", fontId: "inter", color: "#f7f7f4" }, ...box };
    return saveDesign(db, storage, customer, { designId: first.designId, spec: { ...spec, parts: { body: { color: "#1b1b1b" }, sleeves: { color: "#6e2132" } }, layers: [text] } });
  }

  it("places items in the print areas drawn for it, prices each custom measurement and previews the drawn garment", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const input = blueprint();
    const custom = { ...input, measurements: { ...input.measurements, lengthCm: input.measurements.lengthCm + 8, sleeveCm: input.measurements.sleeveCm + 6 } };

    const saved = await decorated(customer, custom);

    // Base, oversized fit, long sleeves, a text item and two measurements cut to measure.
    expect(saved.price.lines.map((l) => [l.label, l.amountMinor])).toEqual([
      ["T-shirt, size L", BASE_MINOR],
      ["Fit: Oversized", 15_000],
      ["Sleeves: Long", 12_000],
      ["Custom measurement × 2", 10_000],
      ["Text", DEFAULT_TSHIRT_TEMPLATE_CONFIG.addOns.textMinor],
    ]);
    const preview = await storage.get(BUCKETS.designAssets, saved.previewKey);
    if (!preview) throw new Error("no preview");
    const { data, info } = await sharp(preview).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(PREVIEW_WIDTH);
    // The middle of the body is the design's near-black, drawn from the blueprint (no template pictures exist).
    const frame = pictureFrame(tshirtOutline(custom));
    const y = Math.round(((custom.measurements.lengthCm * 0.6 - frame.minY) / frame.heightCm) * info.height);
    const i = (y * info.width + Math.round(info.width / 2)) * 3;
    expect(Math.max(data[i] ?? 255, data[i + 1] ?? 255, data[i + 2] ?? 255)).toBeLessThan(60);
  });

  it("refuses an item that doesn't fit the sleeve this blueprint draws", async () => {
    await tshirtProduct();
    const customer = await createUser();
    await expect(decorated(customer, blueprint(), { x: 0.5, w: 0.7 })).rejects.toSatisfy((e) => e instanceof DesignError && e.code === "INVALID" && e.message.includes("Left sleeve"));
  });

  it("is ordered instantly with print files at the blueprint's sizes, and only by its owner", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const other = await createUser();
    const input = blueprint();
    const saved = await decorated(customer, input);

    await expectDesignError(addDesignToCart(db, storage, other, saved.designId), "NOT_FOUND");
    await addDesignToCart(db, storage, customer, saved.designId);
    const placed = await placeOrder(db, storage, provider, customer, { idempotencyKey: randomUUID(), zone: "INSIDE_DHAKA", address: ADDRESS }, { returnUrlFor: (id) => `/account/orders/${id}` });

    const item = await db.orderItem.findFirstOrThrow({ where: { orderId: placed.orderId } });
    expect(item).toMatchObject({ kind: "CUSTOM_DESIGN", status: "PENDING_PAYMENT", unitPriceMinor: saved.price.totalMinor, size: "L" });
    expect(parseDesignSpec(item.designSpec).blueprint).toEqual(input);
    const sleeve = blueprintAreas(input).find((a) => a.id === "left-sleeve");
    const files = parsePrintFiles(item.printFiles);
    expect(files.map((f) => [f.areaId, f.widthCm, f.heightCm])).toEqual([["left-sleeve", sleeve?.widthCm, sleeve?.heightCm]]);
    expect(files.every((f) => storage.has(BUCKETS.designAssets, f.key))).toBe(true);
  });

  it("gives the team a sewing pattern with each piece's placement file, and a spec sheet listing the blueprint, without contact details", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const admin = await createUser("ADMIN");
    const input = blueprint();
    const saved = await decorated(customer, input);
    await addDesignToCart(db, storage, customer, saved.designId);
    const placed = await placeOrder(db, storage, provider, customer, { idempotencyKey: randomUUID(), zone: "INSIDE_DHAKA", address: ADDRESS }, { returnUrlFor: (id) => `/account/orders/${id}` });

    const order = await getAdminOrder(db, admin, placed.orderId);
    const item = order?.items[0];
    if (!order || !item) throw new Error("no order");
    const data = await patternData(db, storage, order, item);
    if (!data) throw new Error("no pattern");
    expect(data.blueprint).toEqual(input);
    expect(data.areas.map((a) => a.id)).toEqual(blueprintAreas(input).map((a) => a.id));
    expect(data.items).toEqual([expect.objectContaining({ areaId: "left-sleeve", label: '"TEAM"', finish: "print" })]);
    expect(data.placementFiles.map((f) => [f.areaId, f.finish])).toEqual([["left-sleeve", "print"]]);

    const pdf = pdfText(await buildPatternPdf(data));
    expect(pdf).toContain("LEFT SLEEVE");
    expect(pdf).toContain("Left sleeve - print placement");
    for (const secret of [ADDRESS.name, ADDRESS.phone, ADDRESS.line1, "@example.test"]) expect(pdf).not.toContain(secret);

    const sheet = await specSheetData(db, storage, order, item, "https://example.test/admin");
    expect(sheet.blueprint).toEqual(blueprintRows(input));
    expect(sheet.printFiles.map((f) => f.label)).toEqual([expect.stringMatching(/^Left sleeve piece: /)]);

    // Not a blueprint design: no pattern.
    const { blueprint: _dropped, ...plain } = parseDesignSpec(item.designSpec);
    expect(_dropped).toEqual(input);
    expect(await patternData(db, storage, order, { ...item, designSpec: plain })).toBeNull();
  });
});

describe("try-on and the 3D view of a blueprint T-shirt", () => {
  it("get the garment drawn from its blueprint, as long as the customer made it", async () => {
    await tshirtProduct();
    const customer = await createUser();
    const input = blueprint();
    const saved = await saveBlueprintDesign(db, storage, customer, { blueprint: input });
    const spec = parseDesignSpec((await db.design.findUniqueOrThrow({ where: { id: saved.designId } })).spec);
    const coloured = { ...spec, parts: { body: { color: "#1f2a44" } } };

    const garment = await garmentImage({ db, storage }, { customerId: customer.id }, { kind: "design", designId: saved.designId, spec: coloured }, designSignature(coloured));

    expect(garment.type).toBe("tshirt");
    expect(garment.lengthCm).toBe(lengthAtSizeMCm(input));
    // The cut-out is the garment alone: transparent around it, the design's navy inside.
    const { data, info } = await sharp(garment.cutout).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
    const centre = (Math.round(info.height / 2) * info.width + Math.round(info.width / 2)) * 4;
    expect(data[centre + 3]).toBe(255);
    expect(data[centre + 2] ?? 0).toBeGreaterThan(data[centre] ?? 0);
    // Another length is another garment: its try-on isn't reused.
    const longer = { ...coloured, blueprint: { ...input, measurements: { ...input.measurements, lengthCm: input.measurements.lengthCm + 4 } } };
    expect(designSignature(longer)).not.toBe(designSignature(coloured));
  });
});

describe("the T-shirt product in the shop", () => {
  it("isn't listed or sold ready-made, but is found for the blueprint form", async () => {
    const { product } = await tshirtProduct();
    const shirt = await createProduct({ garmentType: "shirt", variants: [{ size: "M", color: "Navy", priceMinor: 200_000, stock: 2 }] });
    const customer = await createUser();

    expect((await listProducts(db, parseProductFilters({ for: "men" }))).map((p) => p.id)).toEqual([shirt.id]);
    expect((await listProducts(db, parseProductFilters({ for: "women" }))).map((p) => p.id)).toEqual([]);
    expect((await listProducts(db, parseProductFilters({}))).map((p) => p.id)).toEqual([shirt.id]);
    await expect(addToCart(db, customer, { productId: product.id, size: "M", color: "White", quantity: 1 })).rejects.toSatisfy(
      (e) => e instanceof ShopError && e.code === "UNAVAILABLE",
    );
    expect(await findBlueprintProduct(db)).toBe(product.id);
  });
});
