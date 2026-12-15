import { ZONE_POINTS, type ZonePoint } from "@/types/design-spec";

// Custom areas ("zones"): shapes the customer draws on the garment picture, each with its own colour
// or pattern. Pure geometry, shared by the browser (drawing, preview) and the server (validation,
// renderer). Points are fractions of the garment picture: [x, y], 0..1.

/** Smallest custom area, as a share of the picture (about 2 % × 2 %): smaller is a slip of the finger. */
export const MIN_ZONE_AREA = 0.0004;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** Area of a polygon (shoelace), as a share of the picture. */
export function polygonArea(points: readonly ZonePoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i] ?? [0, 0];
    const [x2, y2] = points[(i + 1) % points.length] ?? [0, 0];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function distanceToSegment(p: ZonePoint, a: ZonePoint, b: ZonePoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer–Douglas–Peucker: drops points that lie within `tolerance` of the line through their neighbours. */
export function simplifyPath(points: readonly ZonePoint[], tolerance: number): ZonePoint[] {
  if (points.length < 3) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop() ?? [0, 0];
    let worst = -1;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = distanceToSegment(points[i] ?? [0, 0], points[first] ?? [0, 0], points[last] ?? [0, 0]);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index > 0 && worst > tolerance) {
      keep[index] = true;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * A freehand stroke (the customer dragging around an area) → a custom area's outline: kept on the
 * picture, smoothed to at most ZONE_POINTS.max corners, rounded. Null when it encloses too little.
 */
export function zoneFromStroke(stroke: readonly ZonePoint[]): ZonePoint[] | null {
  const clamped = stroke.map(([x, y]): ZonePoint => [clamp01(x), clamp01(y)]);
  if (clamped.length < ZONE_POINTS.min) return null;
  // A closed loop: the start point again at the end, so the closing edge is simplified too.
  const loop = [...clamped, clamped[0] ?? [0, 0]];
  let tolerance = 0.002;
  let simple = simplifyPath(loop, tolerance).slice(0, -1);
  while (simple.length > ZONE_POINTS.max) {
    tolerance *= 1.5;
    simple = simplifyPath(loop, tolerance).slice(0, -1);
  }
  const rounded = simple.map(([x, y]): ZonePoint => [r4(x), r4(y)]);
  if (rounded.length < ZONE_POINTS.min || polygonArea(rounded) < MIN_ZONE_AREA) return null;
  return rounded;
}

/** The area's outline moved by (dx, dy), kept on the picture as a whole (its shape doesn't change). */
export function moveZone(points: readonly ZonePoint[], dx: number, dy: number): ZonePoint[] {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const mx = Math.min(Math.max(dx, -Math.min(...xs)), 1 - Math.max(...xs));
  const my = Math.min(Math.max(dy, -Math.min(...ys)), 1 - Math.max(...ys));
  return points.map(([x, y]): ZonePoint => [r4(x + mx), r4(y + my)]);
}

/** SVG path data of the outline on a width×height picture. */
export function zonePathData(points: readonly ZonePoint[], width: number, height: number): string {
  return `${points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${(x * width).toFixed(2)} ${(y * height).toFixed(2)}`).join(" ")} Z`;
}

/** The area as a white-on-black mask picture (width×height), for the renderer. */
export function zoneMaskSvg(points: readonly ZonePoint[], width: number, height: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#000000"/><path d="${zonePathData(points, width, height)}" fill="#ffffff"/></svg>`
  );
}
