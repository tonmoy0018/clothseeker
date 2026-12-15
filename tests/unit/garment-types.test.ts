import { describe, expect, it } from "vitest";

import { BLUEPRINT_TYPES, GARMENT_TYPE_IDS, GARMENT_TYPES, garmentTypesFor, listedGarmentTypesFor, primaryAudience, STYLE_GROUP_LABEL, styleGroupsOf } from "@/lib/catalog/garment-types";
import { sizeChartFor } from "@/lib/catalog/size-chart";
import { priceDesign } from "@/lib/design/pricing";
import { validateDesignAgainstTemplate } from "@/lib/design/validate";
import { templateConfigSchema } from "@/types/template";

import { CONTEXT, TEMPLATE, validSpec } from "../fixtures/design";

// Garment types decide which style choices a template offers; validation, prices and labels follow them.

const option = (id: string, addOnPriceMinor = 0) => ({ id, label: id[0]?.toUpperCase() + id.slice(1), addOnPriceMinor });

const SHIRT = templateConfigSchema.parse({
  ...TEMPLATE,
  garmentType: "shirt",
  styleOptions: {
    collar: [option("classic"), option("mandarin", 20_000)],
    sleeveLength: [option("short"), option("long", 15_000)],
    fit: [option("slim"), option("regular")],
  },
});

describe("garment types", () => {
  it("each type has its own style groups, all labelled", () => {
    for (const type of GARMENT_TYPE_IDS) {
      const groups = styleGroupsOf(type);
      expect(groups.length, type).toBeGreaterThan(0);
      expect(new Set(groups).size, type).toBe(groups.length);
      for (const group of groups) expect(STYLE_GROUP_LABEL[group]).toBeTruthy();
    }
    expect(styleGroupsOf("dress")).toEqual(["neckline", "sleeveLength", "dressLength"]);
    expect(styleGroupsOf("shirt")).toEqual(["collar", "sleeveLength", "fit"]);
    expect(GARMENT_TYPES.shirt.tryOnCategory).toBe("Upper-body");
  });

  it("a shirt design validates and prices with collar, sleeves and fit", () => {
    const spec = validSpec({ styleOptions: { collar: "mandarin", sleeveLength: "long", fit: "slim" } });
    expect(validateDesignAgainstTemplate(spec, SHIRT, CONTEXT)).toEqual([]);
    const price = priceDesign(spec, SHIRT, 300_000);
    expect(price.lines.map((l) => l.label)).toEqual(expect.arrayContaining(["Shirt, size M", "Collar: Mandarin", "Sleeves: Long"]));
  });

  it("refuses dress choices on a shirt, and missing shirt choices, in the shirt's own words", () => {
    const issues = validateDesignAgainstTemplate(validSpec(), SHIRT, CONTEXT);
    expect(issues.map((i) => i.path)).toEqual(expect.arrayContaining(["styleOptions.collar", "styleOptions.fit", "styleOptions.neckline", "styleOptions.dressLength"]));
    expect(issues.find((i) => i.path === "styleOptions.neckline")?.message).toBe("A shirt has no neckline option.");
  });
});

describe("size charts", () => {
  it("men's clothing uses chest, waist and neck; dresses bust, waist and hip", () => {
    expect(sizeChartFor("dress").columns).toEqual(["Bust", "Waist", "Hip"]);
    expect(sizeChartFor("shirt").columns).toEqual(["Chest", "Waist", "Neck"]);
    expect(sizeChartFor("panjabi")).toBe(sizeChartFor("shirt"));
    for (const row of sizeChartFor("shirt").rows) expect(row.cm).toHaveLength(3);
  });

  it("a T-shirt, made in both cuts, has a chart for each and the men's by default", () => {
    expect(sizeChartFor("tshirt", "women")).toBe(sizeChartFor("dress"));
    expect(sizeChartFor("tshirt")).toBe(sizeChartFor("shirt"));
  });
});

describe("made-to-measure T-shirts", () => {
  it("are in both shop sections but never in their product grids", () => {
    expect(GARMENT_TYPES.tshirt.audiences).toEqual(["men", "women"]);
    expect(primaryAudience("tshirt")).toBe("men");
    expect(garmentTypesFor("women")).toEqual(["dress", "tshirt"]);
    expect(garmentTypesFor("men")).toEqual(["shirt", "panjabi", "tshirt"]);
    expect(listedGarmentTypesFor("women")).toEqual(["dress"]);
    expect(listedGarmentTypesFor("men")).toEqual(["shirt", "panjabi"]);
    expect(BLUEPRINT_TYPES).toEqual(["tshirt"]);
  });

  it("offer fit, neckline, sleeves and hem", () => {
    expect(styleGroupsOf("tshirt")).toEqual(["fit", "neckline", "sleeveLength", "hem"]);
    expect(STYLE_GROUP_LABEL.hem).toBe("Hem");
  });
});
