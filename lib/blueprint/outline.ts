import type { Blueprint, MeasurementKey, TshirtFit, TshirtSleeves } from "@/types/blueprint";

import { armholeDepthCm, hemRiseCm, NECKBAND_CM, NECKLINE_DEPTH_CM, shoulderSlopeCm, STITCH_IN_CM } from "./geometry";

// The flat technical drawing of a blueprint T-shirt, front and back, as vector paths in centimetres:
// x to the wearer's left (right on the page), y down, (0, 0) at the centre between the two highest
// shoulder points. Pure and deterministic (every number rounded to 0.1 mm), so the same blueprint always
// gives the same drawing. The form draws it as SVG (svg.ts); the T-shirt's template pictures and the
// sewing pattern will be made from the same geometry.

export type Point = { x: number; y: number };

export type PathCommand =
  | { op: "M" | "L"; x: number; y: number }
  | { op: "Q"; cx: number; cy: number; x: number; y: number }
  | { op: "C"; c1x: number; c1y: number; c2x: number; c2y: number; x: number; y: number }
  | { op: "Z" };

export type Path = readonly PathCommand[];

export type OutlineView = {
  /** The body, closed: neckline, shoulders, armholes, side seams and hem. */
  body: Path;
  /** Wearer's right then left sleeve, each closed along its armhole. */
  sleeves: readonly [Path, Path];
  /** The seam where the neckband joins the body. */
  neckband: Path;
  /** Topstitching at the hem and cuffs, drawn dashed. */
  stitches: readonly Path[];
};

/** A labelled measurement on the drawing, from one point to another, drawn `offsetCm` to the side. */
export type Dimension = {
  key: MeasurementKey;
  view: "front" | "back";
  from: Point;
  to: Point;
  valueCm: number;
  /** How far to draw the line from the points, perpendicular to them (positive = up or right of the line). */
  offsetCm: number;
};

export type TshirtOutline = {
  front: OutlineView;
  back: OutlineView;
  dimensions: readonly Dimension[];
  /** A box around both views' paths and dimension lines (each view on its own), in cm. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

/** Rounds to a tenth of a millimetre, so the drawing doesn't depend on floating-point noise. */
const r = (value: number): number => Math.round(value * 100) / 100;
const p = (x: number, y: number): Point => ({ x: r(x), y: r(y) });

const M = (pt: Point): PathCommand => ({ op: "M", x: pt.x, y: pt.y });
const L = (pt: Point): PathCommand => ({ op: "L", x: pt.x, y: pt.y });
const Q = (c: Point, pt: Point): PathCommand => ({ op: "Q", cx: c.x, cy: c.y, x: pt.x, y: pt.y });
const C = (c1: Point, c2: Point, pt: Point): PathCommand => ({ op: "C", c1x: c1.x, c1y: c1.y, c2x: c2.x, c2y: c2.y, x: pt.x, y: pt.y });
const Z: PathCommand = { op: "Z" };

const mirror = (pt: Point): Point => p(-pt.x, pt.y);

/** How far the sleeve falls from horizontal, in degrees: short sleeves stand out, long ones hang. */
const SLEEVE_ANGLE: Record<TshirtSleeves, number> = { short: 30, "three-quarter": 52, long: 68 };

/** The sleeve's flat width at its end, as a share of its width at the armhole. */
const CUFF_SHARE: Record<TshirtSleeves, number> = { short: 0.88, "three-quarter": 0.62, long: 0.48 };

/** The flat width of the sleeve where it meets the body. */
function sleeveWidthCm(chestCm: number, fit: TshirtFit): number {
  return chestCm * (fit === "oversized" ? 0.21 : 0.19);
}

/** The drawing's key points (wearer's-left side; the right side mirrors them). The sewing pattern drafts from these too. */
export type Frame = {
  neck: Point; // wearer's-left highest shoulder point (beside the neck)
  shoulder: Point; // wearer's-left shoulder point
  underarm: Point; // wearer's-left underarm
  armholeControl: Point; // the armhole curve's control point (wearer's left)
  hemCorner: Point; // wearer's-left end of the hem
  waistControl: Point | null; // side seam curve control (slim fit only)
  hemCentreY: number;
};

export function outlineFrame(blueprint: Blueprint): Frame {
  const m = blueprint.measurements;
  const slope = shoulderSlopeCm(blueprint.fit);
  const depth = armholeDepthCm(m.chestCm, blueprint.fit);
  const half = { neck: m.neckCm / 2, shoulder: m.shoulderCm / 2, chest: m.chestCm / 4, hem: m.hemCm / 4 };
  const sideY = m.lengthCm - hemRiseCm(blueprint.hem, blueprint.fit);
  return {
    neck: p(half.neck, 0),
    shoulder: p(half.shoulder, slope),
    underarm: p(half.chest, depth),
    armholeControl: p(half.shoulder - 0.5, depth),
    hemCorner: p(half.hem, sideY),
    // A slim T-shirt comes in a little at the waist.
    waistControl: blueprint.fit === "slim" ? p((half.chest + half.hem) / 2 - 1.5, (depth + sideY) / 2) : null,
    hemCentreY: r(m.lengthCm),
  };
}

/** The neckline from the wearer's-left neck point across to the right one, `depth` deep at the centre. */
function neckline(blueprint: Blueprint, from: Point, depth: number, view: "front" | "back"): PathCommand[] {
  const to = mirror(from);
  if (view === "front" && blueprint.neckline === "v-neck") {
    return [L(p(0, from.y + depth)), L(to)];
  }
  // A cubic whose middle reaches `depth`: control points 4/3 as deep. A scoop is rounder at the sides.
  const k = from.y + (depth * 4) / 3;
  const spread = view === "front" && blueprint.neckline === "scoop" ? 1.1 : 1;
  return [C(p(from.x * spread, k), p(to.x * spread, k), to)];
}

function bodyPath(blueprint: Blueprint, f: Frame, view: "front" | "back"): Path {
  const depth = NECKLINE_DEPTH_CM[blueprint.neckline][view];
  const side = (to: Point, control: Point | null): PathCommand => (control ? Q(control, to) : L(to));
  const hemRise = f.hemCentreY - f.hemCorner.y;
  // A curved hem: a quadratic whose middle reaches the centre's length.
  const hem = hemRise > 0 ? Q(p(0, f.hemCentreY + hemRise), f.hemCorner) : L(f.hemCorner);
  return [
    // Start at the wearer's-right neck point (left on the page) and go round clockwise on the page.
    M(mirror(f.neck)),
    L(mirror(f.shoulder)),
    Q(mirror(f.armholeControl), mirror(f.underarm)),
    side(mirror(f.hemCorner), f.waistControl && mirror(f.waistControl)),
    hem,
    side(f.underarm, f.waistControl),
    Q(f.armholeControl, f.shoulder),
    L(f.neck),
    // Back across the neckline to the start.
    ...neckline(blueprint, f.neck, depth, view),
    Z,
  ];
}

/** The wearer's-left sleeve as drawn: its fold from `top` along `direction` to the cuff, and the cuff's far corner. */
export type SleeveGeometry = { top: Point; cuffTop: Point; cuffBottom: Point; direction: Point };

export function sleeveGeometry(blueprint: Blueprint, f: Frame): SleeveGeometry {
  const angle = (SLEEVE_ANGLE[blueprint.sleeves] * Math.PI) / 180;
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  const length = blueprint.measurements.sleeveCm;
  const cuff = sleeveWidthCm(blueprint.measurements.chestCm, blueprint.fit) * CUFF_SHARE[blueprint.sleeves];
  const cuffTop = p(f.shoulder.x + length * direction.x, f.shoulder.y + length * direction.y);
  // The cuff runs at right angles to the sleeve, towards the body.
  const cuffBottom = p(cuffTop.x - cuff * direction.y, cuffTop.y + cuff * direction.x);
  return { top: f.shoulder, cuffTop, cuffBottom, direction };
}

function sleevePath(f: Frame, s: SleeveGeometry, flip: (pt: Point) => Point): Path {
  return [M(flip(s.top)), L(flip(s.cuffTop)), L(flip(s.cuffBottom)), L(flip(f.underarm)), Q(flip(f.armholeControl), flip(s.top)), Z];
}

/** The neckband seam: the neckline moved out along the shoulders by the band's width. */
export function neckbandPath(blueprint: Blueprint, f: Frame, view: "front" | "back"): Path {
  const along = { x: f.shoulder.x - f.neck.x, y: f.shoulder.y - f.neck.y };
  const size = Math.hypot(along.x, along.y) || 1;
  const start = p(f.neck.x + (NECKBAND_CM * along.x) / size, f.neck.y + (NECKBAND_CM * along.y) / size);
  const depth = NECKLINE_DEPTH_CM[blueprint.neckline][view] + NECKBAND_CM;
  return [M(start), ...neckline(blueprint, start, depth - start.y, view)];
}

function stitchPaths(f: Frame, s: SleeveGeometry): Path[] {
  const up = STITCH_IN_CM;
  const rise = f.hemCentreY - f.hemCorner.y;
  const hemLeft = mirror(p(f.hemCorner.x, f.hemCorner.y - up));
  const hemRight = p(f.hemCorner.x, f.hemCorner.y - up);
  const hem: Path = rise > 0 ? [M(hemLeft), Q(p(0, f.hemCentreY + rise - up), hemRight)] : [M(hemLeft), L(hemRight)];
  const back = (pt: Point) => p(pt.x - up * s.direction.x, pt.y - up * s.direction.y);
  const cuff = (flip: (pt: Point) => Point): Path => [M(flip(back(s.cuffTop))), L(flip(back(s.cuffBottom)))];
  return [hem, cuff(mirror), cuff((pt) => pt)];
}

function view(blueprint: Blueprint, f: Frame, s: SleeveGeometry, side: "front" | "back"): OutlineView {
  return {
    body: bodyPath(blueprint, f, side),
    sleeves: [sleevePath(f, s, mirror), sleevePath(f, s, (pt) => pt)],
    neckband: neckbandPath(blueprint, f, side),
    stitches: stitchPaths(f, s),
  };
}

function pathPoints(path: Path): Point[] {
  return path.flatMap((c): Point[] => {
    switch (c.op) {
      case "M":
      case "L":
        return [{ x: c.x, y: c.y }];
      case "Q":
        return [{ x: c.cx, y: c.cy }, { x: c.x, y: c.y }];
      case "C":
        return [{ x: c.c1x, y: c.c1y }, { x: c.c2x, y: c.c2y }, { x: c.x, y: c.y }];
      case "Z":
        return [];
    }
  });
}

/** Where a dimension's line is drawn: its points moved `offsetCm` perpendicular to it. */
export function dimensionLine(d: Pick<Dimension, "from" | "to" | "offsetCm">): { from: Point; to: Point } {
  const dx = d.to.x - d.from.x;
  const dy = d.to.y - d.from.y;
  const size = Math.hypot(dx, dy) || 1;
  // Perpendicular, pointing up for a horizontal line and right for a vertical one.
  const nx = dy / size;
  const ny = -dx / size;
  const shift = (pt: Point) => p(pt.x + nx * d.offsetCm, pt.y + ny * d.offsetCm);
  return { from: shift(d.from), to: shift(d.to) };
}

function dimensions(blueprint: Blueprint, f: Frame, s: SleeveGeometry): Dimension[] {
  const m = blueprint.measurements;
  return [
    { key: "neckCm", view: "front", from: mirror(f.neck), to: f.neck, valueCm: m.neckCm, offsetCm: 3 },
    { key: "chestCm", view: "front", from: mirror(f.underarm), to: f.underarm, valueCm: m.chestCm, offsetCm: -3 },
    // From the highest shoulder point straight down to the hem's level at the centre.
    { key: "lengthCm", view: "front", from: p(-f.neck.x - 3, f.hemCentreY), to: p(-f.neck.x - 3, 0), valueCm: m.lengthCm, offsetCm: 0 },
    { key: "sleeveCm", view: "front", from: s.top, to: s.cuffTop, valueCm: m.sleeveCm, offsetCm: 3 },
    { key: "shoulderCm", view: "back", from: mirror(f.shoulder), to: f.shoulder, valueCm: m.shoulderCm, offsetCm: 5 },
    { key: "hemCm", view: "back", from: mirror(f.hemCorner), to: f.hemCorner, valueCm: m.hemCm, offsetCm: -4 },
  ];
}

/** The front and back drawing of a blueprint, with its labelled measurements. */
export function tshirtOutline(blueprint: Blueprint): TshirtOutline {
  const f = outlineFrame(blueprint);
  const s = sleeveGeometry(blueprint, f);
  const front = view(blueprint, f, s, "front");
  const back = view(blueprint, f, s, "back");
  const dims = dimensions(blueprint, f, s);
  const points = [front, back].flatMap((v) => [v.body, ...v.sleeves, v.neckband, ...v.stitches].flatMap(pathPoints));
  for (const d of dims) {
    const line = dimensionLine(d);
    points.push(line.from, line.to);
  }
  const xs = points.map((pt) => pt.x);
  const ys = points.map((pt) => pt.y);
  return { front, back, dimensions: dims, bounds: { minX: r(Math.min(...xs)), minY: r(Math.min(...ys)), maxX: r(Math.max(...xs)), maxY: r(Math.max(...ys)) } };
}
