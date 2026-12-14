import { beforeEach, describe, expect, it } from "vitest";

import { ForbiddenError } from "@/lib/auth/policy";
import { startingBlueprint } from "@/lib/blueprint/blueprint";
import { DEFAULT_TSHIRT_TEMPLATE_CONFIG } from "@/lib/catalog/default-template";
import { SIZE_ORDER } from "@/lib/catalog/size-chart";
import { DesignError, getDesignForEdit, saveBlueprintDesign, saveDesign } from "@/lib/design/service";
import { addToCart } from "@/lib/shop/cart";
import { findBlueprintProduct, listProducts, parseProductFilters } from "@/lib/shop/catalog";
import { ShopError } from "@/lib/shop/errors";
import { BUCKETS } from "@/lib/storage/buckets";
import { MemoryStorageAdapter } from "@/lib/storage/memory";
import type { Blueprint } from "@/types/blueprint";
import { parseDesignSpec } from "@/types/design-spec";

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
