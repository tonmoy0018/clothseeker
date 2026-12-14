import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { startingBlueprint } from "@/lib/blueprint/blueprint";
import type { Point } from "@/lib/blueprint/outline";
import {
  A4_CM,
  areaPlacements,
  HEM_ALLOWANCE_CM,
  itemCorners,
  layoutPattern,
  NECKBAND_RATIO,
  patternTiles,
  polylineLength,
  SEAM_ALLOWANCE_CM,
  seamLength,
  TILE_CM,
  TITLE_BLOCK_CM,
  tshirtPattern,
  type PatternPiece,
  type PieceId,
} from "@/lib/blueprint/pattern";
import { blueprintAreas } from "@/lib/blueprint/template";
import { AUDIENCE_IDS } from "@/lib/catalog/garment-types";
import { SIZE_ORDER } from "@/lib/catalog/size-chart";
import { buildPatternPdf, type PatternPdfData } from "@/lib/production/pdf/pattern";
import { TSHIRT_FITS, TSHIRT_HEMS, TSHIRT_NECKLINES, TSHIRT_SLEEVES, type Blueprint } from "@/types/blueprint";

import { pdfText } from "../fixtures/pdf-text";

const M_REGULAR = startingBlueprint("men", { fit: "regular", neckline: "crew", sleeves: "short", hem: "straight" }, "M");
const WOMEN_OVERSIZED = startingBlueprint("women", { fit: "oversized", neckline: "v-neck", sleeves: "long", hem: "curved" }, "L");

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

const pieceOf = (pieces: readonly PatternPiece[], id: PieceId): PatternPiece => {
  const found = pieces.find((p) => p.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
};

/** The shortest distance from a point to a closed polyline. */
function distanceTo(points: readonly Point[], p: Point): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Even-odd test: is the point inside the closed polyline? */
function inside(points: readonly Point[], p: Point): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

describe("tshirtPattern", () => {
  it("sews together for every blueprint: every seam meets a seam of the same length", () => {
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.02);
    for (const blueprint of everyBlueprint()) {
      const { pieces } = tshirtPattern(blueprint);
      const front = pieceOf(pieces, "front");
      const back = pieceOf(pieces, "back");
      for (const seam of ["shoulder-left", "shoulder-right", "side-left", "side-right"] as const) close(seamLength(front, seam), seamLength(back, seam));
      for (const [side, sleeveId] of [
        ["left", "left-sleeve"],
        ["right", "right-sleeve"],
      ] as const) {
        const sleeve = pieceOf(pieces, sleeveId);
        close(seamLength(front, `armhole-${side}`), seamLength(sleeve, "cap-front"));
        close(seamLength(back, `armhole-${side}`), seamLength(sleeve, "cap-back"));
        close(seamLength(sleeve, "underarm-front"), seamLength(sleeve, "underarm-back"));
      }
      const band = pieceOf(pieces, "neckband");
      close(seamLength(band, "band-edge-top"), NECKBAND_RATIO * (seamLength(front, "neckline") + seamLength(back, "neckline")));
      close(seamLength(band, "band-edge-top"), seamLength(band, "band-edge-bottom"));
      close(seamLength(band, "band-end-left"), seamLength(band, "band-end-right"));
    }
  });

  it("is cut to the blueprint: chest, length and the two sleeves", () => {
    const { pieces } = tshirtPattern(M_REGULAR);
    const front = pieceOf(pieces, "front");
    const xs = front.stitch.map((p) => p.x);
    // The underarms are a quarter of the chest each side of the centre.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(M_REGULAR.measurements.chestCm / 2, 1);
    expect(Math.max(...front.stitch.map((p) => p.y))).toBeCloseTo(M_REGULAR.measurements.lengthCm, 1);
    const left = pieceOf(pieces, "left-sleeve");
    const right = pieceOf(pieces, "right-sleeve");
    // The right sleeve is the left one mirrored.
    expect(right.stitch).toHaveLength(left.stitch.length);
    right.stitch.forEach((p, i) => {
      expect(p.x + (left.stitch[i]?.x ?? NaN)).toBeCloseTo(0, 6);
      expect(p.y).toBe(left.stitch[i]?.y);
    });
    // The sleeve is as long as the blueprint says, along its shoulder line.
    expect(left.centreLine?.to.y).toBeCloseTo(M_REGULAR.measurements.sleeveCm, 1);
  });

  it("adds the seam allowance outside the stitching line: 1 cm, hems and cuffs 2.5 cm", () => {
    for (const blueprint of [M_REGULAR, WOMEN_OVERSIZED]) {
      for (const piece of tshirtPattern(blueprint).pieces) {
        for (const p of piece.stitch) expect(inside(piece.cutLine, p)).toBe(true);
        for (const edge of piece.edges) {
          if (polylineLength(edge.points) < 3) continue;
          const k = Math.floor(edge.points.length / 2);
          const mid = { x: (edge.points[k - 1]!.x + edge.points[k]!.x) / 2, y: (edge.points[k - 1]!.y + edge.points[k]!.y) / 2 };
          expect(Math.abs(distanceTo(piece.cutLine, mid) - edge.allowanceCm)).toBeLessThan(0.05);
          expect(edge.allowanceCm).toBe(edge.seam === "hem" || edge.seam === "cuff" ? HEM_ALLOWANCE_CM : SEAM_ALLOWANCE_CM);
        }
      }
    }
  });
});

describe("layoutPattern", () => {
  it("puts every piece on the sheet without overlaps, clear of the title block, and tiles the sheet on A4", () => {
    for (const blueprint of [M_REGULAR, WOMEN_OVERSIZED, startingBlueprint("women", { fit: "cropped", neckline: "scoop", sleeves: "three-quarter", hem: "straight" }, "XS")]) {
      const layout = layoutPattern(tshirtPattern(blueprint));
      const boxes = layout.pieces.map(({ piece, dx, dy }) => ({ minX: piece.box.minX + dx, minY: piece.box.minY + dy, maxX: piece.box.maxX + dx, maxY: piece.box.maxY + dy }));
      boxes.push({ minX: layout.titleAt.x, minY: layout.titleAt.y, maxX: layout.titleAt.x + TITLE_BLOCK_CM.width, maxY: layout.titleAt.y + TITLE_BLOCK_CM.height });
      expect(layout.pieces).toHaveLength(5);
      boxes.forEach((a, i) => {
        expect(a.minX).toBeGreaterThanOrEqual(0);
        expect(a.minY).toBeGreaterThanOrEqual(0);
        expect(a.maxX).toBeLessThanOrEqual(layout.widthCm);
        expect(a.maxY).toBeLessThanOrEqual(layout.heightCm);
        boxes.slice(i + 1).forEach((b) => expect(a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY).toBe(true));
      });
      const tiles = patternTiles(layout);
      const columns = Math.ceil(layout.widthCm / TILE_CM.width);
      expect(tiles).toHaveLength(columns * Math.ceil(layout.heightCm / TILE_CM.height));
      expect(tiles[0]?.label).toBe("A1");
      expect(tiles[columns]?.label).toBe("B1");
    }
  });
});

describe("areaPlacements", () => {
  it("puts each print area on its piece: body areas as drawn, sleeve areas turned with their sleeve", () => {
    for (const blueprint of [M_REGULAR, WOMEN_OVERSIZED]) {
      const { pieces } = tshirtPattern(blueprint);
      const placements = areaPlacements(blueprint, blueprintAreas(blueprint));
      expect(placements.map((p) => [p.areaId, p.pieceId])).toEqual([
        ["chest", "front"],
        ["front", "front"],
        ["left-sleeve", "left-sleeve"],
        ["right-sleeve", "right-sleeve"],
        ["back", "back"],
      ]);
      for (const placement of placements) {
        const piece = pieceOf(pieces, placement.pieceId);
        // An item in the middle of its area lands on the fabric of its piece.
        const middle = itemCorners(placement, { x: 0.4, y: 0.4, w: 0.2, h: 0.2, rotation: 0 });
        const centre = { x: middle.reduce((s, p) => s + p.x, 0) / 4, y: middle.reduce((s, p) => s + p.y, 0) / 4 };
        if (placement.areaId !== "front" && placement.areaId !== "back") expect(inside(piece.stitch, centre)).toBe(true);
      }
      const left = placements.find((p) => p.areaId === "left-sleeve")!;
      const right = placements.find((p) => p.areaId === "right-sleeve")!;
      // Mirror images: the right sleeve's area is the left's, mirrored, on its own (mirrored) piece.
      expect(right.angleDeg).toBeCloseTo(-left.angleDeg, 3);
      const l = itemCorners(left, { x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 0 });
      const r = itemCorners(right, { x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 0 });
      const mean = (pts: Point[]) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
      expect(mean(r).x).toBeCloseTo(-mean(l).x, 1);
      expect(mean(r).y).toBeCloseTo(mean(l).y, 1);
    }
  });
});

describe("buildPatternPdf", () => {
  async function data(): Promise<PatternPdfData> {
    const png = await sharp({ create: { width: 120, height: 100, channels: 4, background: { r: 30, g: 40, b: 70, alpha: 1 } } })
      .png()
      .toBuffer();
    return {
      orderNumber: "CS-20261214-TSHRT",
      itemId: "11111111-2222-4333-8444-555555555555",
      productName: "Made-to-Measure T-shirt",
      blueprint: WOMEN_OVERSIZED,
      areas: blueprintAreas(WOMEN_OVERSIZED),
      items: [
        { areaId: "chest", x: 0.1, y: 0.2, w: 0.8, h: 0.3, rotation: 0, label: '"HELLO"', finish: "print" },
        { areaId: "left-sleeve", x: 0.2, y: 0.3, w: 0.5, h: 0.2, rotation: 15, label: "Star", finish: "embroidery" },
      ],
      placementFiles: [
        { areaId: "chest", finish: "print", label: "Chest", png },
        { areaId: "left-sleeve", finish: "embroidery", label: "Left sleeve: embroidery placement", png },
      ],
    };
  }

  it("has a cover, the A4 pages, one full-size page and a placement page per piece and finish, at true scale", async () => {
    const input = await data();
    const bytes = await buildPatternPdf(input);
    const doc = await PDFDocument.load(bytes);
    const layout = layoutPattern(tshirtPattern(WOMEN_OVERSIZED));
    const tiles = patternTiles(layout);
    const pages = doc.getPages();
    expect(pages).toHaveLength(1 + tiles.length + 1 + 2);
    const cm = (pt: number) => Math.round((pt / 72) * 2.54 * 10) / 10;
    expect(pages.slice(0, 1 + tiles.length).every((p) => cm(p.getWidth()) === A4_CM.width && cm(p.getHeight()) === A4_CM.height)).toBe(true);
    const full = pages[1 + tiles.length]!;
    expect([cm(full.getWidth()), cm(full.getHeight())]).toEqual([Math.round(layout.widthCm * 10) / 10, Math.round(layout.heightCm * 10) / 10]);

    const text = pdfText(bytes);
    for (const expected of ["Sewing pattern", "CS-20261214-TSHRT", "5 x 5 cm", "FRONT", "BACK", "LEFT SLEEVE", "RIGHT SLEEVE", "NECKBAND", "Page A1", "Front - print placement", "Left sleeve - embroidery placement", '"HELLO"', "Star (embroidery)"]) {
      expect(text).toContain(expected);
    }
    expect(text).toContain(`Chest: ${WOMEN_OVERSIZED.measurements.chestCm} cm`);
    expect(text).toContain("no customer contact details");
    expect(text).not.toContain("@");
  });

  it("is the same document for the same order", async () => {
    const input = await data();
    const a = Buffer.from(await buildPatternPdf(input)).toString("latin1").replace(/\/(CreationDate|ModDate) \(D:[^)]*\)/g, "");
    const b = Buffer.from(await buildPatternPdf(input)).toString("latin1").replace(/\/(CreationDate|ModDate) \(D:[^)]*\)/g, "");
    expect(a).toBe(b);
  });
});
