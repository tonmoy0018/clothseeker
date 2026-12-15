import type { Blueprint } from "@/types/blueprint";
import type { PlacementArea } from "@/types/template";

import { NECKBAND_CM } from "./geometry";
import { neckbandPath, outlineFrame, sleeveGeometry, tshirtOutline, type Frame, type Path, type Point, type SleeveGeometry } from "./outline";
import { pictureFrame } from "./template";

// The sewing pattern of a blueprint T-shirt, drafted from the same geometry as its drawing (outline.ts),
// so what the customer saw is what's cut. Pure; every length in cm. The PDF is lib/production/pdf/pattern.ts.
//
// - Front and back: the drawn body, its neckline moved out to the neckband seam (the band fills the rest).
// - Left and right sleeve: the drawn sleeve (its front half) unfolded about the shoulder line, so its cap
//   is exactly the front armhole plus the back armhole.
// - Neckband: a strip folded lengthwise, shorter than the neckline so the rib lies flat when stretched on.
// Pieces are drawn on their stitching line; the cut line is that plus the seam allowance.

export const SEAM_ALLOWANCE_CM = 1;
/** Hems and cuffs are turned up and topstitched (the drawing's stitching sits 2 cm in). */
export const HEM_ALLOWANCE_CM = 2.5;
/** A rib neckband is cut to this share of the neckline it's stretched onto. */
export const NECKBAND_RATIO = 0.85;
/** Segments each curve is drawn with. */
const CURVE_STEPS = 24;

export const PIECE_IDS = ["front", "back", "left-sleeve", "right-sleeve", "neckband"] as const;
export type PieceId = (typeof PIECE_IDS)[number];

export type SeamId =
  | "neckline"
  | "shoulder-left"
  | "shoulder-right"
  | "armhole-left"
  | "armhole-right"
  | "side-left"
  | "side-right"
  | "hem"
  | "cap-front"
  | "cap-back"
  | "underarm-front"
  | "underarm-back"
  | "cuff"
  | "band-edge-top"
  | "band-edge-bottom"
  | "band-end-left"
  | "band-end-right";

/** One stretch of a piece's outline, start to end; the next edge starts where this one ends. */
export type PatternEdge = { seam: SeamId; points: readonly Point[]; allowanceCm: number };

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export type PatternPiece = {
  id: PieceId;
  name: string;
  /** How many to cut, and how. */
  cut: string;
  edges: readonly PatternEdge[];
  /** The stitching line, closed (each edge's points once). */
  stitch: readonly Point[];
  /** The cutting line: the stitching line plus each edge's allowance. */
  cutLine: readonly Point[];
  grain: { from: Point; to: Point };
  /** A fold to press (the neckband) or a centre line (the sleeves' shoulder line), drawn dashed. */
  centreLine: { from: Point; to: Point } | null;
  /** Small marks on the stitching line where pieces line up (the sleeves' shoulder point). */
  notches: readonly Point[];
  /** Around the cutting line. */
  box: Box;
};

export type TshirtPattern = { pieces: readonly PatternPiece[] };

// ─── points and curves ───────────────────────────────────────────────────────

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (x: number, y: number): Point => ({ x: r3(x), y: r3(y) });
const mirror = (p: Point): Point => pt(-p.x, p.y);

function quad(a: Point, c: Point, b: Point): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    out.push(pt(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y));
  }
  return out;
}

function cubic(a: Point, c1: Point, c2: Point, b: Point): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    out.push(
      pt(u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y),
    );
  }
  return out;
}

/** A drawing path (no Z) as points. */
function pathPoints(path: Path): Point[] {
  const out: Point[] = [];
  let at: Point | null = null;
  for (const c of path) {
    if (c.op === "Z") continue;
    const end = pt(c.x, c.y);
    const from: Point | null = at;
    if (c.op === "Q" && from) {
      out.push(...quad(from, { x: c.cx, y: c.cy }, end).slice(1));
    } else if (c.op === "C" && from) {
      out.push(...cubic(from, { x: c.c1x, y: c.c1y }, { x: c.c2x, y: c.c2y }, end).slice(1));
    } else {
      out.push(end);
    }
    at = end;
  }
  return out;
}

export function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/** The stitching length of a seam on a piece (cm), or 0 if the piece hasn't got it. */
export function seamLength(piece: PatternPiece, seam: SeamId): number {
  return piece.edges.filter((e) => e.seam === seam).reduce((sum, e) => sum + polylineLength(e.points), 0);
}

function boxOf(points: readonly Point[]): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

// ─── seam allowance ──────────────────────────────────────────────────────────

/** The closed stitching line, each edge's start point once. */
function loop(edges: readonly PatternEdge[]): Point[] {
  return edges.flatMap((e) => e.points.slice(0, -1));
}

/** Twice the signed area (positive when the loop turns the positive way). */
function signedArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a && b) sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

type Segment = { a: Point; b: Point; offset: number };

/**
 * The cutting line: every segment of the stitching line moved outwards by its edge's allowance, neighbours
 * meeting where their moved lines cross (a mitre; cut short to a bevel where a corner is very sharp).
 */
function cutLine(edges: readonly PatternEdge[]): Point[] {
  const outward = signedArea(loop(edges)) > 0 ? 1 : -1;
  const segments: Segment[] = [];
  for (const edge of edges) {
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1];
      const b = edge.points[i];
      if (a && b && Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) segments.push({ a, b, offset: edge.allowanceCm });
    }
  }
  const moved = segments.map(({ a, b, offset }) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = (outward * (b.y - a.y)) / len;
    const ny = (outward * -(b.x - a.x)) / len;
    return { a: { x: a.x + nx * offset, y: a.y + ny * offset }, b: { x: b.x + nx * offset, y: b.y + ny * offset }, corner: a, offset };
  });
  const out: Point[] = [];
  for (let i = 0; i < moved.length; i++) {
    const prev = moved[(i - 1 + moved.length) % moved.length];
    const next = moved[i];
    if (!prev || !next) continue;
    const d1 = { x: prev.b.x - prev.a.x, y: prev.b.y - prev.a.y };
    const d2 = { x: next.b.x - next.a.x, y: next.b.y - next.a.y };
    const cross = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(cross) < 1e-9) {
      out.push(pt(next.a.x, next.a.y));
      continue;
    }
    const t = ((next.a.x - prev.a.x) * d2.y - (next.a.y - prev.a.y) * d2.x) / cross;
    const hit = { x: prev.a.x + d1.x * t, y: prev.a.y + d1.y * t };
    const reach = Math.hypot(hit.x - next.corner.x, hit.y - next.corner.y);
    if (reach > 3 * Math.max(prev.offset, next.offset)) {
      out.push(pt(prev.b.x, prev.b.y), pt(next.a.x, next.a.y));
    } else {
      out.push(pt(hit.x, hit.y));
    }
  }
  return out;
}

function piece(id: PieceId, name: string, cut: string, edges: PatternEdge[], extra: Pick<PatternPiece, "grain" | "centreLine" | "notches">): PatternPiece {
  const outline = cutLine(edges);
  return { id, name, cut, edges, stitch: loop(edges), cutLine: outline, box: boxOf(outline), ...extra };
}

const edge = (seam: SeamId, points: Point[], allowanceCm = SEAM_ALLOWANCE_CM): PatternEdge => ({ seam, points, allowanceCm });

// ─── the pieces ──────────────────────────────────────────────────────────────

function bodyPiece(blueprint: Blueprint, f: Frame, view: "front" | "back"): PatternPiece {
  const neckline = pathPoints(neckbandPath(blueprint, f, view));
  const bandStart = neckline[0] ?? pt(f.neck.x, f.neck.y);
  const sideRight = f.waistControl ? quad(mirror(f.underarm), mirror(f.waistControl), mirror(f.hemCorner)) : [mirror(f.underarm), mirror(f.hemCorner)];
  const sideLeft = f.waistControl ? quad(f.hemCorner, f.waistControl, f.underarm) : [f.hemCorner, f.underarm];
  const rise = f.hemCentreY - f.hemCorner.y;
  const hem = rise > 0 ? quad(mirror(f.hemCorner), pt(0, f.hemCentreY + rise), f.hemCorner) : [mirror(f.hemCorner), f.hemCorner];
  const edges = [
    edge("shoulder-right", [mirror(bandStart), mirror(f.shoulder)]),
    edge("armhole-right", quad(mirror(f.shoulder), mirror(f.armholeControl), mirror(f.underarm))),
    edge("side-right", sideRight),
    edge("hem", hem, HEM_ALLOWANCE_CM),
    edge("side-left", sideLeft),
    edge("armhole-left", quad(f.underarm, f.armholeControl, f.shoulder)),
    edge("shoulder-left", [f.shoulder, bandStart]),
    edge("neckline", neckline),
  ];
  const top = Math.max(...neckline.map((p) => p.y)) + 4;
  return piece(view, view === "front" ? "Front" : "Back", "Cut 1", edges, {
    grain: { from: pt(0, top), to: pt(0, f.hemCentreY - 6) },
    centreLine: null,
    notches: [],
  });
}

/**
 * The wearer's-left sleeve's drawing turned so its shoulder line runs straight down from (0, 0): the drawn
 * (front) half lands left of it. A rotation, so lengths and the drawing's orientation are kept.
 */
export function sleeveTransform(s: Pick<SleeveGeometry, "top" | "direction">, side: "left" | "right"): (p: Point) => Point {
  const top = side === "left" ? s.top : mirror(s.top);
  const d = side === "left" ? s.direction : { x: -s.direction.x, y: s.direction.y };
  return (p) => {
    const qx = p.x - top.x;
    const qy = p.y - top.y;
    return pt(d.y * qx - d.x * qy, d.x * qx + d.y * qy);
  };
}

function sleevePiece(f: Frame, s: SleeveGeometry, side: "left" | "right"): PatternPiece {
  // Drafted as the left sleeve; the right one is its mirror image (front half on the other side).
  const turn = sleeveTransform(s, "left");
  const flip = side === "left" ? (p: Point) => p : mirror;
  const front = (p: Point) => flip(turn(p));
  const back = (p: Point) => flip(mirror(turn(p)));
  const capDown = quad(s.top, f.armholeControl, f.underarm);
  const capUp = quad(f.underarm, f.armholeControl, s.top);
  const edges = [
    edge("cap-back", capDown.map(back)),
    edge("underarm-back", [back(f.underarm), back(s.cuffBottom)]),
    edge("cuff", [back(s.cuffBottom), front(s.cuffBottom)], HEM_ALLOWANCE_CM),
    edge("underarm-front", [front(s.cuffBottom), front(f.underarm)]),
    edge("cap-front", capUp.map(front)),
  ];
  const length = turn(s.cuffTop).y;
  return piece(side === "left" ? "left-sleeve" : "right-sleeve", side === "left" ? "Left sleeve" : "Right sleeve", "Cut 1", edges, {
    grain: { from: pt(0, Math.min(length * 0.3, 6)), to: pt(0, length - Math.min(4, length * 0.2)) },
    centreLine: { from: pt(0, 0), to: pt(0, length) },
    notches: [pt(0, 0)],
  });
}

function neckbandPiece(necklineCm: number): PatternPiece {
  const half = (necklineCm * NECKBAND_RATIO) / 2;
  const width = 2 * NECKBAND_CM;
  const edges = [
    edge("band-edge-top", [pt(-half, 0), pt(half, 0)]),
    edge("band-end-right", [pt(half, 0), pt(half, width)]),
    edge("band-edge-bottom", [pt(half, width), pt(-half, width)]),
    edge("band-end-left", [pt(-half, width), pt(-half, 0)]),
  ];
  return piece("neckband", "Neckband", "Cut 1 in rib, stretch along its length", edges, {
    grain: { from: pt(-half + 3, width * 0.15), to: pt(-half + 3, width * 0.85) },
    centreLine: { from: pt(-half, width / 2), to: pt(half, width / 2) },
    notches: [],
  });
}

/** Every piece of a blueprint T-shirt's pattern. */
export function tshirtPattern(blueprint: Blueprint): TshirtPattern {
  const f = outlineFrame(blueprint);
  const s = sleeveGeometry(blueprint, f);
  const front = bodyPiece(blueprint, f, "front");
  const back = bodyPiece(blueprint, f, "back");
  const neckline = seamLength(front, "neckline") + seamLength(back, "neckline");
  return { pieces: [front, back, sleevePiece(f, s, "left"), sleevePiece(f, s, "right"), neckbandPiece(neckline)] };
}

// ─── layout ──────────────────────────────────────────────────────────────────

/** The title block and check square, top left of the layout. */
export const TITLE_BLOCK_CM = { width: 16, height: 9 };
export const CHECK_SQUARE_CM = 5;
const SHEET_MARGIN_CM = 2;
const GAP_CM = 3;

export type PlacedPiece = { piece: PatternPiece; dx: number; dy: number };
export type PatternLayout = { pieces: readonly PlacedPiece[]; widthCm: number; heightCm: number; titleAt: Point };

/**
 * The pieces laid out on one sheet: the title block with the neckband under it, then the two sleeves,
 * then front and back on the next row.
 */
export function layoutPattern(pattern: TshirtPattern): PatternLayout {
  const find = (id: PieceId) => pattern.pieces.find((p) => p.id === id);
  const size = (p: PatternPiece | undefined) => (p ? { w: p.box.maxX - p.box.minX, h: p.box.maxY - p.box.minY } : { w: 0, h: 0 });
  const placed: PlacedPiece[] = [];
  const put = (p: PatternPiece | undefined, x: number, y: number) => {
    if (p) placed.push({ piece: p, dx: r3(x - p.box.minX), dy: r3(y - p.box.minY) });
  };
  const band = find("neckband");
  const sleeves = [find("left-sleeve"), find("right-sleeve")];
  // Row 1: title block over the neckband, then the sleeves.
  const firstColumn = Math.max(TITLE_BLOCK_CM.width, size(band).w);
  put(band, SHEET_MARGIN_CM, SHEET_MARGIN_CM + TITLE_BLOCK_CM.height + GAP_CM);
  let x = SHEET_MARGIN_CM + firstColumn + GAP_CM;
  let rowHeight = TITLE_BLOCK_CM.height + GAP_CM + size(band).h;
  for (const sleeve of sleeves) {
    put(sleeve, x, SHEET_MARGIN_CM);
    x += size(sleeve).w + GAP_CM;
    rowHeight = Math.max(rowHeight, size(sleeve).h);
  }
  let width = x - GAP_CM + SHEET_MARGIN_CM;
  // Row 2: front and back.
  const y = SHEET_MARGIN_CM + rowHeight + GAP_CM;
  x = SHEET_MARGIN_CM;
  let bodyHeight = 0;
  for (const body of [find("front"), find("back")]) {
    put(body, x, y);
    x += size(body).w + GAP_CM;
    bodyHeight = Math.max(bodyHeight, size(body).h);
  }
  width = Math.max(width, x - GAP_CM + SHEET_MARGIN_CM);
  return { pieces: placed, widthCm: r3(width), heightCm: r3(y + bodyHeight + SHEET_MARGIN_CM), titleAt: pt(SHEET_MARGIN_CM, SHEET_MARGIN_CM) };
}

/** A4 portrait with a 1 cm margin: the part of the layout each printed page shows. */
export const A4_CM = { width: 21, height: 29.7 };
export const TILE_CM = { width: 19, height: 27.7 };

export type Tile = { row: number; column: number; label: string; x: number; y: number };

/** The A4 pages the layout is printed on, row by row ("A1", "A2", … then "B1" …). */
export function patternTiles(layout: Pick<PatternLayout, "widthCm" | "heightCm">): Tile[] {
  const columns = Math.ceil(layout.widthCm / TILE_CM.width);
  const rows = Math.ceil(layout.heightCm / TILE_CM.height);
  const tiles: Tile[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      tiles.push({ row, column, label: `${String.fromCharCode(65 + row)}${column + 1}`, x: column * TILE_CM.width, y: row * TILE_CM.height });
    }
  }
  return tiles;
}

// ─── print placement ─────────────────────────────────────────────────────────

/** Which piece each print area of a blueprint T-shirt (template.ts) is on. */
export const AREA_PIECE: Readonly<Record<string, PieceId>> = { chest: "front", front: "front", back: "back", "left-sleeve": "left-sleeve", "right-sleeve": "right-sleeve" };

/**
 * Where a print area lies on its piece: its top-left corner, the direction of its top edge (degrees,
 * clockwise, y down) and its true size. Its print file goes exactly there.
 */
export type AreaPlacement = { areaId: string; pieceId: PieceId; origin: Point; angleDeg: number; widthCm: number; heightCm: number };

export function areaPlacements(blueprint: Blueprint, areas: readonly PlacementArea[]): AreaPlacement[] {
  const outline = tshirtOutline(blueprint);
  const frame = pictureFrame(outline);
  const f = outlineFrame(blueprint);
  const s = sleeveGeometry(blueprint, f);
  return areas.flatMap((area): AreaPlacement[] => {
    const pieceId = AREA_PIECE[area.id];
    if (!pieceId) return [];
    const corner = { x: frame.minX + area.rect.x * frame.widthCm, y: frame.minY + area.rect.y * frame.heightCm };
    const base = { areaId: area.id, pieceId, widthCm: area.widthCm, heightCm: area.heightCm };
    if (pieceId !== "left-sleeve" && pieceId !== "right-sleeve") {
      return [{ ...base, origin: pt(corner.x, corner.y), angleDeg: 0 }];
    }
    const side = pieceId === "left-sleeve" ? "left" : "right";
    const d = side === "left" ? s.direction : { x: -s.direction.x, y: s.direction.y };
    return [{ ...base, origin: sleeveTransform(s, side)(corner), angleDeg: Math.round(((Math.atan2(d.x, d.y) * 180) / Math.PI) * 1000) / 1000 }];
  });
}

/** A point given in cm from an area's top-left corner, on its piece. */
export function onPiece(placement: Pick<AreaPlacement, "origin" | "angleDeg">, x: number, y: number): Point {
  const a = (placement.angleDeg * Math.PI) / 180;
  return pt(placement.origin.x + x * Math.cos(a) - y * Math.sin(a), placement.origin.y + x * Math.sin(a) + y * Math.cos(a));
}

/** The four corners of an item (fractions of its area, rotated about its centre) on its piece. */
export function itemCorners(placement: AreaPlacement, item: { x: number; y: number; w: number; h: number; rotation: number }): Point[] {
  const cx = (item.x + item.w / 2) * placement.widthCm;
  const cy = (item.y + item.h / 2) * placement.heightCm;
  const hw = (item.w * placement.widthCm) / 2;
  const hh = (item.h * placement.heightCm) / 2;
  const r = (item.rotation * Math.PI) / 180;
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x = 0, y = 0]) => onPiece(placement, cx + x * Math.cos(r) - y * Math.sin(r), cy + x * Math.sin(r) + y * Math.cos(r)));
}
