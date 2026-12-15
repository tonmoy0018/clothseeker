import { describe, expect, it } from "vitest";

import { normalizeForRender } from "@/lib/design/normalize";
import { priceDesign } from "@/lib/design/pricing";
import { validateDesignAgainstTemplate } from "@/lib/design/validate";
import { MIN_ZONE_AREA, moveZone, polygonArea, simplifyPath, zoneFromStroke } from "@/lib/design/zones";
import { parseDesignSpec, ZONE_POINTS, type DesignZone, type ZonePoint } from "@/types/design-spec";

import { CONTEXT, TEMPLATE, validSpec } from "../fixtures/design";

/** A square on the skirt (fractions of the picture). */
const square: ZonePoint[] = [
  [0.4, 0.7],
  [0.6, 0.7],
  [0.6, 0.85],
  [0.4, 0.85],
];
const zone = (overrides: Partial<DesignZone> = {}): DesignZone => ({ id: "z1", side: "front", points: square, color: "#722f37", ...overrides });

/** A freehand circle of `n` points, as dragged by the customer. */
function circle(n: number, r = 0.1): ZonePoint[] {
  return Array.from({ length: n }, (_, i): ZonePoint => [0.5 + r * Math.cos((i / n) * 2 * Math.PI), 0.5 + r * Math.sin((i / n) * 2 * Math.PI)]);
}

describe("zone geometry", () => {
  it("measures polygon area as a share of the picture", () => {
    expect(polygonArea(square)).toBeCloseTo(0.03, 6);
  });

  it("drops points on a straight line", () => {
    const line: ZonePoint[] = [
      [0, 0],
      [0.25, 0.25],
      [0.5, 0.5],
      [1, 0],
    ];
    expect(simplifyPath(line, 0.001)).toEqual([
      [0, 0],
      [0.5, 0.5],
      [1, 0],
    ]);
  });

  it("turns a long freehand stroke into an outline of at most the allowed corners, kept on the picture", () => {
    const outline = zoneFromStroke([...circle(800), [1.2, -0.3]]);
    expect(outline).not.toBeNull();
    expect(outline?.length).toBeLessThanOrEqual(ZONE_POINTS.max);
    expect(outline?.length).toBeGreaterThanOrEqual(ZONE_POINTS.min);
    for (const [x, y] of outline ?? []) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it("refuses a stroke that encloses almost nothing", () => {
    expect(zoneFromStroke(circle(40, 0.005))).toBeNull();
    expect(zoneFromStroke([[0.1, 0.1], [0.2, 0.2]])).toBeNull();
  });

  it("moves an area as a whole and stops at the picture's edge", () => {
    const moved = moveZone(square, 0.5, -0.05);
    expect(moved).toEqual([
      [0.8, 0.65],
      [1, 0.65],
      [1, 0.8],
      [0.8, 0.8],
    ]);
  });
});

describe("custom areas in a design", () => {
  it("parses designs with and without areas", () => {
    expect(parseDesignSpec(validSpec()).zones).toBeUndefined();
    expect(parseDesignSpec(validSpec({ zones: [zone({ color: "#722F37" })] })).zones?.[0]?.color).toBe("#722f37");
    expect(() => parseDesignSpec(validSpec({ zones: [zone({ points: square.slice(0, 2) })] }))).toThrow();
    expect(() => parseDesignSpec({ ...validSpec(), zones: [{ ...zone(), points: [[0.1, 1.5], [0.2, 0.2], [0.3, 0.1]] }] })).toThrow();
  });

  it("checks colours, patterns, size and duplicates against the template", () => {
    const issues = (zones: DesignZone[]) => validateDesignAgainstTemplate(validSpec({ zones }), TEMPLATE, CONTEXT).map((i) => i.path);
    expect(issues([zone(), zone({ id: "z2", pattern: { id: "polka-dots", color: "#f5f5f0" } })])).toEqual([]);
    expect(issues([zone({ color: "#123456" })])).toEqual(["zones.0.color"]);
    expect(issues([zone(), zone()])).toEqual(["zones.1"]);
    const tiny: ZonePoint[] = [
      [0.5, 0.5],
      [0.51, 0.5],
      [0.51, 0.51],
    ];
    expect(polygonArea(tiny)).toBeLessThan(MIN_ZONE_AREA);
    expect(issues([zone({ points: tiny })])).toEqual(["zones.0.points"]);
  });

  it("charges each area like a pattern, plus its own pattern", () => {
    const lines = priceDesign(validSpec({ zones: [zone(), zone({ id: "z2", pattern: { id: "polka-dots", color: "#f5f5f0" } })] }), TEMPLATE, 300_000).lines;
    expect(lines).toContainEqual({ label: "Custom area × 2", amountMinor: 40_000 });
    // The skirt's polka dots and the second area's.
    expect(lines).toContainEqual({ label: "Pattern × 2", amountMinor: 40_000 });
  });

  it("plans areas on their own side only, and leaves plans without areas unchanged", () => {
    const plain = normalizeForRender(validSpec(), TEMPLATE);
    expect("zones" in plain.front).toBe(false);
    expect("zones" in plain.back).toBe(false);
    expect(JSON.stringify(normalizeForRender(validSpec({ zones: [] }), TEMPLATE))).toBe(JSON.stringify(plain));

    const plan = normalizeForRender(validSpec({ zones: [zone({ points: [[0.123456, 0.7], [0.6, 0.7], [0.6, 0.85]] }), zone({ id: "z2", side: "back" })] }), TEMPLATE);
    expect(plan.front.zones).toEqual([{ id: "z1", points: [[0.1235, 0.7], [0.6, 0.7], [0.6, 0.85]], color: "#722f37", pattern: null }]);
    expect(plan.back.zones?.map((z) => z.id)).toEqual(["z2"]);
  });
});
