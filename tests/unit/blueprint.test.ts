import { createHash } from "node:crypto";

import sharp from "sharp";

import { describe, expect, it } from "vitest";

import { blueprintStyleOptions, startingBlueprint } from "@/lib/blueprint/blueprint";
import { armholeDepthCm, MIN_SHOULDER_SEAM_CM } from "@/lib/blueprint/geometry";
import { blueprintIssues, measurementLimits } from "@/lib/blueprint/limits";
import { changedMeasurements, lengthAtSizeMCm, measurementsFor } from "@/lib/blueprint/measurements";
import { dimensionLine, tshirtOutline, type Path, type Point } from "@/lib/blueprint/outline";
import { blueprintPictureSvg, withBlueprintPictureUrls } from "@/lib/blueprint/picture";
import { pathToSvg } from "@/lib/blueprint/svg";
import {
  BLUEPRINT_LAYERS,
  BLUEPRINT_REGIONS,
  blueprintAreas,
  blueprintCode,
  blueprintKey,
  blueprintTemplate,
  parseBlueprintCode,
  parseBlueprintKey,
  pictureFrame,
  templateForDesign,
  type BlueprintRegion,
} from "@/lib/blueprint/template";
import { DEFAULT_TEMPLATE_CONFIG, DEFAULT_TSHIRT_TEMPLATE_CONFIG } from "@/lib/catalog/default-template";
import { AUDIENCE_IDS } from "@/lib/catalog/garment-types";
import { SIZE_ORDER } from "@/lib/catalog/size-chart";
import { validateDesignAgainstTemplate } from "@/lib/design/validate";
import { normalizeForRender } from "@/lib/design/normalize";
import { priceDesign } from "@/lib/design/pricing";
import { renderPreview, storageAssets } from "@/lib/renderer/render";
import { MemoryStorageAdapter } from "@/lib/storage/memory";
import { isSafeObjectKey } from "@/lib/storage/object-key";
import { blueprintSchema, MEASUREMENT_KEYS, TSHIRT_FITS, TSHIRT_HEMS, TSHIRT_NECKLINES, TSHIRT_SLEEVES, type Blueprint } from "@/types/blueprint";
import { DESIGN_SPEC_VERSION, parseDesignSpec, type DesignSpec } from "@/types/design-spec";
import { templateConfigSchema } from "@/types/template";

const M_REGULAR: Blueprint = startingBlueprint("men", { fit: "regular", neckline: "crew", sleeves: "short", hem: "straight" }, "M");

const withMeasurements = (blueprint: Blueprint, change: Partial<Blueprint["measurements"]>): Blueprint => ({ ...blueprint, measurements: { ...blueprint.measurements, ...change } });

/** A T-shirt design made from this blueprint, with no colours or items. */
const shirtSpec = (blueprint: Blueprint): DesignSpec => ({
  version: DESIGN_SPEC_VERSION,
  productId: "3f2b8a52-6c1e-4b7a-9d0f-1a2b3c4d5e6f",
  templateId: "4a3b2c1d-1111-4222-8333-444455556666",
  templateVersion: 1,
  size: blueprint.size,
  styleOptions: blueprintStyleOptions(blueprint),
  parts: {},
  layers: [],
  startedFrom: "shop",
  blueprint,
});

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function points(path: Path): Point[] {
  // Each command's end point (control points aren't on the outline).
  return path.flatMap((c) => (c.op === "Z" ? [] : [{ x: c.x, y: c.y }]));
}

/** Every combination of cut, size, fit, sleeves, neckline and hem. */
function everyBlueprint(): Blueprint[] {
  const all: Blueprint[] = [];
  for (const cut of AUDIENCE_IDS)
    for (const size of SIZE_ORDER)
      for (const fit of TSHIRT_FITS)
        for (const sleeves of TSHIRT_SLEEVES)
          for (const neckline of TSHIRT_NECKLINES)
            for (const hem of TSHIRT_HEMS) all.push(startingBlueprint(cut, { fit, neckline, sleeves, hem }, size));
  return all;
}

describe("measurementsFor", () => {
  it("gives a sewable T-shirt, in whole millimetres, for every size, fit, cut and style", () => {
    for (const blueprint of everyBlueprint()) {
      expect(blueprintIssues(blueprint), `${blueprint.cut} ${blueprint.size} ${blueprint.fit} ${blueprint.sleeves} ${blueprint.hem}`).toEqual([]);
      expect(blueprintSchema.safeParse(blueprint).success).toBe(true);
      for (const key of MEASUREMENT_KEYS) expect(Number.isInteger(Math.round(blueprint.measurements[key] * 10 * 1000) / 1000)).toBe(true);
    }
  });

  it("follows the size chart: bigger sizes are bigger", () => {
    for (const cut of AUDIENCE_IDS) {
      const chests = SIZE_ORDER.map((size) => measurementsFor(size, "regular", cut, "short").chestCm);
      expect(chests).toEqual([...chests].sort((a, b) => a - b));
      expect(new Set(chests).size).toBe(chests.length);
    }
    // Men's M: body chest 94–100 cm, plus 10 cm of ease for a regular fit.
    expect(measurementsFor("M", "regular", "men", "short")).toEqual({ chestCm: 107, lengthCm: 72, shoulderCm: 46, sleeveCm: 21, neckCm: 18, hemCm: 107 });
  });

  it("shapes each fit: slim is closer, oversized wider with dropped shoulders, cropped shorter", () => {
    const regular = measurementsFor("M", "regular", "women", "short");
    const slim = measurementsFor("M", "slim", "women", "short");
    const oversized = measurementsFor("M", "oversized", "women", "long");
    const cropped = measurementsFor("M", "cropped", "women", "short");
    expect(slim.chestCm).toBeLessThan(regular.chestCm);
    expect(slim.hemCm).toBeLessThan(slim.chestCm);
    expect(oversized.chestCm).toBeGreaterThan(regular.chestCm);
    expect(oversized.shoulderCm).toBeGreaterThan(regular.shoulderCm);
    expect(oversized.hemCm).toBeGreaterThanOrEqual(oversized.chestCm);
    expect(oversized.sleeveCm).toBeLessThan(measurementsFor("M", "regular", "women", "long").sleeveCm);
    expect(cropped.lengthCm).toBeLessThan(regular.lengthCm - 10);
  });
});

describe("blueprintIssues", () => {
  it("flags a neck wider than the shoulders allow", () => {
    const issues = blueprintIssues(withMeasurements(M_REGULAR, { neckCm: 25, shoulderCm: 36 }));
    expect(issues).toEqual([{ field: "neckCm", message: expect.stringContaining("neck is wider than the shoulders allow") }]);
    // Exactly enough shoulder seam on each side is fine.
    expect(blueprintIssues(withMeasurements(M_REGULAR, { shoulderCm: 18 + 2 * MIN_SHOULDER_SEAM_CM + 10, neckCm: 18 }))).toEqual([]);
  });

  it("wants an oversized hem at least as wide as its chest", () => {
    const oversized = startingBlueprint("men", { fit: "oversized", neckline: "crew", sleeves: "short", hem: "straight" }, "L");
    expect(blueprintIssues(withMeasurements(oversized, { hemCm: oversized.measurements.chestCm - 1 })).map((i) => i.field)).toEqual(["hemCm"]);
    expect(blueprintIssues(withMeasurements(oversized, { hemCm: oversized.measurements.chestCm }))).toEqual([]);
  });

  it("keeps the hem within reach of the chest", () => {
    expect(blueprintIssues(withMeasurements(M_REGULAR, { hemCm: 80 }))[0]?.message).toContain("hem is much narrower");
    expect(blueprintIssues(withMeasurements(M_REGULAR, { hemCm: 130 }))[0]?.message).toContain("hem is much wider");
  });

  it("limits the sleeve length by sleeve style, and says which style to pick instead", () => {
    expect(measurementLimits({ fit: "regular", sleeves: "short" }).sleeveCm).toEqual({ min: 10, max: 30 });
    expect(measurementLimits({ fit: "regular", sleeves: "long" }).sleeveCm).toEqual({ min: 50, max: 75 });
    const [issue] = blueprintIssues(withMeasurements(M_REGULAR, { sleeveCm: 45 }));
    expect(issue).toEqual({ field: "sleeveCm", message: "Short sleeves are 10–30 cm long. For another length, choose different sleeves." });
  });

  it("keeps a cropped T-shirt cropped and the others long enough", () => {
    const cropped = startingBlueprint("women", { fit: "cropped", neckline: "crew", sleeves: "short", hem: "straight" }, "S");
    expect(blueprintIssues(withMeasurements(cropped, { lengthCm: 70 }))[0]?.message).toContain("A cropped T-shirt is 35–62 cm long");
    expect(blueprintIssues(withMeasurements(M_REGULAR, { lengthCm: 45 }))[0]?.message).toContain("choose the cropped fit");
  });

  it("needs a body long enough for the armholes", () => {
    const cropped = startingBlueprint("men", { fit: "cropped", neckline: "crew", sleeves: "short", hem: "curved" }, "XXL");
    const short = withMeasurements(cropped, { lengthCm: 36 });
    expect(armholeDepthCm(short.measurements.chestCm, "cropped") + 8).toBeGreaterThan(36 - 3);
    expect(blueprintIssues(short)).toEqual([{ field: "lengthCm", message: expect.stringContaining("too short for armholes") }]);
  });

  it("flags shoulders out of proportion with the chest", () => {
    expect(blueprintIssues(withMeasurements(M_REGULAR, { shoulderCm: 60 }))[0]?.message).toContain("shoulders are wider than the chest allows");
    expect(blueprintIssues(withMeasurements(M_REGULAR, { chestCm: 150, hemCm: 150, shoulderCm: 50 }))[0]?.message).toContain("shoulders are too narrow");
  });

  it("checks ranges first, one message per measurement, and treats a missing number as out of range", () => {
    const issues = blueprintIssues(withMeasurements(M_REGULAR, { chestCm: 200, neckCm: Number.NaN }));
    expect(issues.map((i) => i.field)).toEqual(["chestCm", "neckCm"]);
    expect(issues[0]?.message).toBe("The chest must be 70–170 cm.");
  });
});

describe("blueprintSchema", () => {
  it("takes at most one decimal place and refuses values outside the outer range", () => {
    expect(blueprintSchema.safeParse(withMeasurements(M_REGULAR, { chestCm: 101.5 })).success).toBe(true);
    expect(blueprintSchema.safeParse(withMeasurements(M_REGULAR, { chestCm: 101.55 })).success).toBe(false);
    expect(blueprintSchema.safeParse(withMeasurements(M_REGULAR, { sleeveCm: 200 })).success).toBe(false);
    expect(blueprintSchema.safeParse({ ...M_REGULAR, neckline: "boat" }).success).toBe(false);
  });
});

describe("tshirtOutline", () => {
  it("is deterministic and rounded to a tenth of a millimetre", () => {
    const a = JSON.stringify(tshirtOutline(M_REGULAR));
    expect(JSON.stringify(tshirtOutline(structuredClone(M_REGULAR)))).toBe(a);
    for (const value of a.match(/-?\d+\.\d+/g) ?? []) expect(value.split(".")[1]?.length ?? 0).toBeLessThanOrEqual(2);
    // A fixed drawing for a fixed blueprint: change this only on purpose.
    expect(createHash("sha256").update(a).digest("hex").slice(0, 16)).toMatchInlineSnapshot(`"279e26de0c5333e0"`);
  });

  it("draws each labelled measurement at its true size", () => {
    for (const blueprint of [M_REGULAR, startingBlueprint("women", { fit: "oversized", neckline: "v-neck", sleeves: "long", hem: "curved" }, "XL")]) {
      const m = blueprint.measurements;
      const byKey = new Map(tshirtOutline(blueprint).dimensions.map((d) => [d.key, d]));
      const length = (key: (typeof MEASUREMENT_KEYS)[number]) => {
        const d = byKey.get(key);
        if (!d) throw new Error(`no ${key} dimension`);
        expect(d.valueCm).toBe(m[key]);
        return distance(d.from, d.to);
      };
      // Chest and hem are all the way round: the flat drawing shows half.
      expect(length("chestCm")).toBeCloseTo(m.chestCm / 2, 1);
      expect(length("hemCm")).toBeCloseTo(m.hemCm / 2, 1);
      expect(length("shoulderCm")).toBeCloseTo(m.shoulderCm, 1);
      expect(length("neckCm")).toBeCloseTo(m.neckCm, 1);
      expect(length("sleeveCm")).toBeCloseTo(m.sleeveCm, 1);
      expect(length("lengthCm")).toBeCloseTo(m.lengthCm, 1);
    }
  });

  it("is symmetric, front and back, and the body reaches the hem at the centre", () => {
    const outline = tshirtOutline(startingBlueprint("men", { fit: "slim", neckline: "scoop", sleeves: "three-quarter", hem: "curved" }, "S"));
    for (const view of [outline.front, outline.back]) {
      const body = points(view.body);
      for (const pt of body) expect(body.some((other) => Math.abs(other.x + pt.x) < 0.02 && Math.abs(other.y - pt.y) < 0.02)).toBe(true);
      const [right, left] = view.sleeves.map(points);
      expect(right?.map((pt) => ({ x: -pt.x, y: pt.y }))).toEqual(left);
    }
  });

  it("draws the neckline and hem the customer chose", () => {
    const v = tshirtOutline({ ...M_REGULAR, neckline: "v-neck", hem: "curved" });
    const crew = tshirtOutline(M_REGULAR);
    // A V-neck is two straight lines to its point; the back neck stays a curve.
    expect(pathToSvg(v.front.body)).toContain("L0 14");
    expect(pathToSvg(v.back.body)).not.toContain("L0 14");
    // A curved hem: the sides rise 5 cm and a curve reaches the full length at the centre.
    expect(pathToSvg(v.front.body)).toContain(`Q0 ${M_REGULAR.measurements.lengthCm + 5}`);
    expect(pathToSvg(crew.front.body)).not.toContain("Q0 7");
    expect(crew.front.stitches).toHaveLength(3);
  });

  it("puts every path and dimension line inside its bounds", () => {
    const outline = tshirtOutline(startingBlueprint("women", { fit: "cropped", neckline: "crew", sleeves: "long", hem: "straight" }, "XS"));
    const { minX, minY, maxX, maxY } = outline.bounds;
    const all = [outline.front, outline.back].flatMap((v) => [v.body, ...v.sleeves, v.neckband, ...v.stitches].flatMap(points));
    for (const d of outline.dimensions) all.push(dimensionLine(d).from, dimensionLine(d).to);
    for (const pt of all) {
      expect(pt.x).toBeGreaterThanOrEqual(minX);
      expect(pt.x).toBeLessThanOrEqual(maxX);
      expect(pt.y).toBeGreaterThanOrEqual(minY);
      expect(pt.y).toBeLessThanOrEqual(maxY);
    }
  });
});

describe("blueprint keys", () => {
  const custom = withMeasurements(M_REGULAR, { chestCm: 112.5, neckCm: 19.3 });

  it("name the blueprint exactly, as safe storage keys", () => {
    for (const blueprint of [...everyBlueprint(), custom]) {
      expect(parseBlueprintCode(blueprintCode(blueprint))).toEqual(blueprint);
      for (const layer of BLUEPRINT_LAYERS) {
        const key = blueprintKey(blueprint, "back", layer);
        expect(isSafeObjectKey(key)).toBe(true);
        expect(parseBlueprintKey(key)).toEqual({ blueprint, side: "back", layer });
      }
    }
    expect(blueprintCode(M_REGULAR)).toBe("tm0000-m-1070-720-460-210-180-1070");
  });

  it("refuse anything that isn't a sewable-shaped blueprint", () => {
    const good = blueprintKey(M_REGULAR, "front", "garment");
    expect(parseBlueprintKey(good.replace("front-garment", "front-collar"))).toBeNull();
    expect(parseBlueprintKey(good.replace("tm0000", "tm9000"))).toBeNull();
    expect(parseBlueprintKey(good.replace("-1070-720", "-9999-720"))).toBeNull();
    expect(parseBlueprintKey(good.replace("-m-", "-xxxl-"))).toBeNull();
    expect(parseBlueprintKey(`prefix/${good}`)).toBeNull();
  });
});

describe("blueprintTemplate", () => {
  const stored = templateConfigSchema.parse(DEFAULT_TSHIRT_TEMPLATE_CONFIG);

  it("is a valid template for every blueprint, with print areas inside the picture at one scale", () => {
    for (const blueprint of everyBlueprint()) {
      const config = blueprintTemplate(stored, blueprint);
      expect(() => templateConfigSchema.parse(config)).not.toThrow();
      const frame = pictureFrame(tshirtOutline(blueprint));
      expect(config.placementAreas.map((a) => a.id)).toEqual(["chest", "front", "left-sleeve", "right-sleeve", "back"]);
      for (const area of config.placementAreas) {
        // Every area agrees on how many cm the picture spans (to within its 1 mm rounding).
        expect(Math.abs(area.widthCm / area.rect.w - frame.widthCm)).toBeLessThan(0.06 / area.rect.w + 0.01);
        expect(Math.abs(area.heightCm / area.rect.h - frame.heightCm)).toBeLessThan(0.06 / area.rect.h + 0.01);
      }
    }
  });

  it("keeps the stored template's colours, prices and area names, and replaces its pictures", () => {
    const renamed = { ...stored, placementAreas: [{ ...stored.placementAreas[0]!, label: "Chest print" }] };
    const config = blueprintTemplate(renamed, M_REGULAR);
    expect(config.allowedColors).toEqual(stored.allowedColors);
    expect(config.addOns).toEqual(stored.addOns);
    expect(config.styleOptions).toEqual(stored.styleOptions);
    expect(config.placementAreas[0]?.label).toBe("Chest print");
    expect(config.garmentImages.front).toBe(blueprintKey(M_REGULAR, "front", "garment"));
    expect(config.regions.map((r) => r.masks.back)).toEqual(BLUEPRINT_REGIONS.map((id) => blueprintKey(M_REGULAR, "back", id)));
    expect(config.recolor).toBe("multiply");
    expect(templateForDesign(stored, {})).toBe(stored);
  });

  it("sizes the chest print to the T-shirt: a bigger chest gets a wider one, never past 30 cm", () => {
    const chest = (b: Blueprint) => blueprintAreas(b).find((a) => a.id === "chest");
    expect(chest(startingBlueprint("men", { fit: "regular", neckline: "crew", sleeves: "short", hem: "straight" }, "XS"))!.widthCm).toBeLessThan(chest(M_REGULAR)!.widthCm);
    expect(chest(startingBlueprint("men", { fit: "oversized", neckline: "crew", sleeves: "short", hem: "straight" }, "XXL"))!.widthCm).toBeLessThanOrEqual(30);
  });
});

describe("blueprint pictures", () => {
  const PX = 150;
  async function maskPixels(blueprint: Blueprint, side: "front" | "back", layer: BlueprintRegion): Promise<Buffer> {
    return sharp(Buffer.from(blueprintPictureSvg(blueprint, side, layer, PX))).extractChannel(0).raw().toBuffer();
  }

  it("have masks that line up with the garment without overlapping", async () => {
    for (const blueprint of [M_REGULAR, startingBlueprint("women", { fit: "oversized", neckline: "v-neck", sleeves: "long", hem: "curved" }, "XL")]) {
      for (const side of ["front", "back"] as const) {
        const [body, sleeves, band] = await Promise.all(BLUEPRINT_REGIONS.map((r) => maskPixels(blueprint, side, r)));
        let overlap = 0;
        const covered = { body: 0, sleeves: 0, band: 0 };
        for (let i = 0; i < body!.length; i++) {
          const b = body![i]!, s = sleeves![i]!, n = band![i]!;
          if (b > 200) covered.body++;
          if (s > 200) covered.sleeves++;
          if (n > 200) covered.band++;
          // Edges are antialiased; a pixel fully in two regions is an overlap.
          if ([b, s, n].filter((v) => v > 200).length > 1) overlap++;
        }
        expect(overlap).toBe(0);
        expect(covered.body).toBeGreaterThan(covered.sleeves);
        expect(covered.sleeves).toBeGreaterThan(0);
        expect(covered.band).toBeGreaterThan(0);
      }
    }
  });

  it("are deterministic SVG, and the design screen gets them as data URLs", () => {
    const svg = blueprintPictureSvg(M_REGULAR, "front", "garment");
    expect(svg).toBe(blueprintPictureSvg(M_REGULAR, "front", "garment"));
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1200" height="1560"/);
    const config = blueprintTemplate(templateConfigSchema.parse(DEFAULT_TSHIRT_TEMPLATE_CONFIG), M_REGULAR);
    const urls = withBlueprintPictureUrls(config, { "stored/key.png": "https://signed" });
    expect(urls["stored/key.png"]).toBe("https://signed");
    expect(urls[config.garmentImages.front!]).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    expect(Object.keys(urls)).toHaveLength(1 + 2 + 2 * BLUEPRINT_REGIONS.length);
  });

  it("render the same preview for the same design, drawn from the blueprint in the key", async () => {
    const config = blueprintTemplate(templateConfigSchema.parse(DEFAULT_TSHIRT_TEMPLATE_CONFIG), M_REGULAR);
    const design = { ...shirtSpec(M_REGULAR), parts: { body: { color: "#1f2a44" }, sleeves: { color: "#d9a93f" } } };
    const assets = storageAssets(new MemoryStorageAdapter());
    const a = await renderPreview(normalizeForRender(design, config), "front", assets, 300);
    const b = await renderPreview(normalizeForRender(design, config), "front", storageAssets(new MemoryStorageAdapter()), 300);
    expect(a.equals(b)).toBe(true);
    const longer = { ...M_REGULAR, sleeves: "long" as const, measurements: { ...M_REGULAR.measurements, sleeveCm: 62 } };
    const other = await renderPreview(normalizeForRender({ ...design, blueprint: longer }, blueprintTemplate(config, longer)), "front", assets, 300);
    expect(other.equals(a)).toBe(false);
    await expect(storageAssets(new MemoryStorageAdapter()).product("blueprint/front-garment/not-a-blueprint.png")).rejects.toThrow("A template image is missing");
  });
});

describe("made-to-measure prices", () => {
  it("counts only measurements moved more than a size step from the size chart", () => {
    expect(changedMeasurements(M_REGULAR)).toEqual([]);
    expect(changedMeasurements(withMeasurements(M_REGULAR, { chestCm: M_REGULAR.measurements.chestCm + 3 }))).toEqual([]);
    expect(changedMeasurements(withMeasurements(M_REGULAR, { chestCm: M_REGULAR.measurements.chestCm + 12, lengthCm: 60 }))).toEqual(["chestCm", "lengthCm"]);
    // However close the sizes, 1 cm is never a change.
    expect(changedMeasurements(withMeasurements(M_REGULAR, { neckCm: M_REGULAR.measurements.neckCm + 1 }))).toEqual([]);
  });

  it("adds the fit and sleeves extras and each custom measurement to the T-shirt's price", () => {
    const template = templateConfigSchema.parse(DEFAULT_TSHIRT_TEMPLATE_CONFIG);
    const oversized = startingBlueprint("women", { fit: "oversized", neckline: "crew", sleeves: "long", hem: "straight" }, "L");
    const blueprint = withMeasurements(oversized, { lengthCm: oversized.measurements.lengthCm + 8, sleeveCm: oversized.measurements.sleeveCm - 6 });
    const price = priceDesign(shirtSpec(blueprint), blueprintTemplate(template, blueprint), 120_000);
    expect(price.lines).toEqual([
      { label: "T-shirt, size L", amountMinor: 120_000 },
      { label: "Fit: Oversized", amountMinor: 15_000 },
      { label: "Sleeves: Long", amountMinor: 12_000 },
      { label: "Custom measurement × 2", amountMinor: 10_000 },
    ]);
    expect(priceDesign(shirtSpec(M_REGULAR), blueprintTemplate(template, M_REGULAR), 120_000).totalMinor).toBe(120_000);
  });

  it("gives the try-on the size-M length of a customer's length", () => {
    expect(lengthAtSizeMCm(M_REGULAR)).toBe(M_REGULAR.measurements.lengthCm);
    const large = startingBlueprint("men", { fit: "regular", neckline: "crew", sleeves: "short", hem: "straight" }, "L");
    expect(lengthAtSizeMCm(withMeasurements(large, { lengthCm: large.measurements.lengthCm + 5 }))).toBe(M_REGULAR.measurements.lengthCm + 5);
  });
});

describe("a T-shirt template and its designs", () => {
  const template = templateConfigSchema.parse(DEFAULT_TSHIRT_TEMPLATE_CONFIG);
  const context = { productId: "3f2b8a52-6c1e-4b7a-9d0f-1a2b3c4d5e6f", templateId: "4a3b2c1d-1111-4222-8333-444455556666", availableSizes: SIZE_ORDER, customerId: null };
  const spec = (blueprint: Blueprint | undefined, change: Partial<DesignSpec> = {}): DesignSpec => ({
    version: DESIGN_SPEC_VERSION,
    productId: context.productId,
    templateId: context.templateId,
    templateVersion: 1,
    size: blueprint?.size ?? "M",
    styleOptions: blueprint ? blueprintStyleOptions(blueprint) : { fit: "regular", neckline: "crew", sleeveLength: "short", hem: "straight" },
    parts: {},
    layers: [],
    startedFrom: "shop",
    ...(blueprint ? { blueprint } : {}),
    ...change,
  });

  it("offers only the options the drawing knows", () => {
    expect(template.garmentType).toBe("tshirt");
    const unknown = { ...DEFAULT_TSHIRT_TEMPLATE_CONFIG, styleOptions: { ...DEFAULT_TSHIRT_TEMPLATE_CONFIG.styleOptions, neckline: [{ id: "boat", label: "Boat", addOnPriceMinor: 0 }] } };
    const result = templateConfigSchema.safeParse(unknown);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("must use these ids: crew, v-neck, scoop (not boat)");
  });

  it("accepts a design whose blueprint is sewable and matches its size and style", () => {
    expect(validateDesignAgainstTemplate(spec(M_REGULAR), template, context)).toEqual([]);
    expect(parseDesignSpec(spec(M_REGULAR)).blueprint).toEqual(M_REGULAR);
  });

  it("refuses a T-shirt without a blueprint, an unsewable one, or one that disagrees with the design", () => {
    const paths = (s: DesignSpec) => validateDesignAgainstTemplate(s, template, context).map((i) => i.path);
    expect(paths(spec(undefined))).toEqual(["blueprint"]);
    expect(paths(spec(withMeasurements(M_REGULAR, { neckCm: 26, shoulderCm: 36 })))).toEqual(["blueprint.measurements.neckCm"]);
    expect(paths(spec(M_REGULAR, { size: "L" }))).toEqual(["size"]);
    expect(paths(spec(M_REGULAR, { styleOptions: { ...blueprintStyleOptions(M_REGULAR), neckline: "scoop" } }))).toEqual(["styleOptions"]);
  });

  it("refuses a blueprint on a garment that isn't made from one", () => {
    const dress = templateConfigSchema.parse(DEFAULT_TEMPLATE_CONFIG);
    const dressSpec = spec(M_REGULAR, { styleOptions: { neckline: "round", sleeveLength: "short", dressLength: "midi" } });
    expect(validateDesignAgainstTemplate(dressSpec, dress, context).map((i) => i.path)).toContain("blueprint");
  });
});
