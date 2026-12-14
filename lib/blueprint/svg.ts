import { NECKBAND_CM } from "./geometry";
import type { Path, TshirtOutline } from "./outline";

/** An SVG path `d` attribute for a drawing path (coordinates in cm, as given). */
export function pathToSvg(path: Path): string {
  return path
    .map((c) => {
      switch (c.op) {
        case "M":
        case "L":
          return `${c.op}${c.x} ${c.y}`;
        case "Q":
          return `Q${c.cx} ${c.cy} ${c.x} ${c.y}`;
        case "C":
          return `C${c.c1x} ${c.c1y} ${c.c2x} ${c.c2y} ${c.x} ${c.y}`;
        case "Z":
          return "Z";
      }
    })
    .join(" ");
}

export type OutlineColours = { body: string; sleeves: string; neckband: string };

/**
 * One view of the drawing as a standalone SVG document `widthPx` wide, its parts filled with the
 * design's colours (the server's preview of a blueprint garment before it has template pictures).
 */
export function outlineSvg(outline: TshirtOutline, view: "front" | "back", colours: OutlineColours, widthPx: number): string {
  const pad = 3;
  const { minX, minY, maxX, maxY } = outline.bounds;
  const width = maxX - minX + 2 * pad;
  const height = maxY - minY + 2 * pad;
  const heightPx = Math.round((widthPx * height) / width);
  const v = outline[view];
  const hex = (colour: string) => (/^#[0-9a-f]{6}$/i.test(colour) ? colour : "#f7f7f4");
  const line = 'stroke="#2b2b2b" stroke-linejoin="round"';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="${minX - pad} ${minY - pad} ${width} ${height}">`,
    ...v.sleeves.map((sleeve) => `<path d="${pathToSvg(sleeve)}" fill="${hex(colours.sleeves)}" ${line} stroke-width="0.28"/>`),
    `<path d="${pathToSvg(v.body)}" fill="${hex(colours.body)}" ${line} stroke-width="0.28"/>`,
    `<path d="${pathToSvg(v.neckband)}" fill="none" stroke="${hex(colours.neckband)}" stroke-width="${NECKBAND_CM * 0.9}" stroke-opacity="0.55"/>`,
    `<path d="${pathToSvg(v.neckband)}" fill="none" ${line} stroke-width="0.16"/>`,
    ...v.stitches.map((stitch) => `<path d="${pathToSvg(stitch)}" fill="none" ${line} stroke-width="0.14" stroke-dasharray="0.7 0.5"/>`),
    "</svg>",
  ].join("");
}
