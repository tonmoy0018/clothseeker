import type { Blueprint } from "@/types/blueprint";

import { tshirtOutline, type Path } from "./outline";
import { pathToSvg } from "./svg";
import { isBlueprintKey, parseBlueprintKey, PICTURE_HEIGHT_PX, PICTURE_WIDTH_PX, pictureFrame, type BlueprintLayer, type Side } from "./template";

// The pictures of a blueprint T-shirt's template (template.ts), as SVG documents: the garment drawn
// near-white with soft shading (the renderer multiplies colours onto it, so the shading shows through,
// like the seeded dresses' drawings), and each region's mask (white = the region) from the very same
// shapes, so they line up exactly. Pure and deterministic: the server rasterises these with sharp, the
// design screen shows them as they are.

/** Behind the garment: the seeded drawings' backdrop. */
const BACKDROP = "#f3f2ef";
const FABRIC = "#fbfbf9";
const EDGE = 'fill="none" stroke="#a7a7a2" stroke-linejoin="round"';

/** The neckband: the part of the body above its seam (closed far above the drawing, then cut to the body). */
function bandArea(seam: Path): string {
  const first = seam[0];
  const last = seam[seam.length - 1];
  if (!first || !last || first.op === "Z" || last.op === "Z") return "";
  const top = -50;
  return `${pathToSvg(seam)} L${last.x} ${top} L${first.x} ${top} Z`;
}

function svgOpen(blueprint: Blueprint, widthPx: number): string {
  const f = pictureFrame(tshirtOutline(blueprint));
  const heightPx = Math.round((widthPx * PICTURE_HEIGHT_PX) / PICTURE_WIDTH_PX);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="${f.minX} ${f.minY} ${f.widthCm} ${f.heightCm}" preserveAspectRatio="none">`;
}

function garmentSvg(blueprint: Blueprint, side: Side, widthPx: number): string {
  const outline = tshirtOutline(blueprint);
  const v = outline[side];
  const f = pictureFrame(outline);
  const body = pathToSvg(v.body);
  const sleeves = v.sleeves.map(pathToSvg);
  const half = blueprint.measurements.chestCm / 4;
  const defs =
    "<defs>" +
    '<filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="0.9"/></filter>' +
    // Light from the front: the sides of the body and the sleeves fall away a little.
    `<linearGradient id="side" gradientUnits="userSpaceOnUse" x1="${-half}" y1="0" x2="${half}" y2="0">` +
    '<stop offset="0" stop-color="#000" stop-opacity="0.07"/><stop offset="0.2" stop-color="#000" stop-opacity="0.015"/>' +
    '<stop offset="0.5" stop-color="#fff" stop-opacity="0.35"/><stop offset="0.8" stop-color="#000" stop-opacity="0.015"/>' +
    '<stop offset="1" stop-color="#000" stop-opacity="0.07"/></linearGradient>' +
    `<linearGradient id="drop" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${blueprint.measurements.lengthCm}">` +
    '<stop offset="0" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#000" stop-opacity="0.04"/></linearGradient>' +
    `<clipPath id="body"><path d="${body}"/></clipPath>` +
    "</defs>";
  const shadow = `<g filter="url(#shadow)" opacity="0.16" transform="translate(0 0.5)">${[...sleeves, body].map((d) => `<path d="${d}" fill="#000"/>`).join("")}</g>`;
  const sleeveLayer = sleeves.map((d) => `<path d="${d}" fill="${FABRIC}"/><path d="${d}" fill="#000" opacity="0.03"/><path d="${d}" ${EDGE} stroke-width="0.2"/>`).join("");
  const band = bandArea(v.neckband);
  const bodyLayer =
    `<path d="${body}" fill="${FABRIC}"/>` +
    `<g clip-path="url(#body)"><rect x="${f.minX}" y="${f.minY}" width="${f.widthCm}" height="${f.heightCm}" fill="url(#side)"/>` +
    `<rect x="${f.minX}" y="${f.minY}" width="${f.widthCm}" height="${f.heightCm}" fill="url(#drop)"/>` +
    (band ? `<path d="${band}" fill="#000" opacity="0.035"/>` : "") +
    "</g>" +
    `<path d="${body}" ${EDGE} stroke-width="0.2"/>` +
    `<path d="${pathToSvg(v.neckband)}" fill="none" stroke="#b7b7b2" stroke-width="0.14"/>` +
    v.stitches.map((s) => `<path d="${pathToSvg(s)}" fill="none" stroke="#bdbdb8" stroke-width="0.1" stroke-dasharray="0.5 0.4"/>`).join("");
  return `${svgOpen(blueprint, widthPx)}<rect x="${f.minX}" y="${f.minY}" width="${f.widthCm}" height="${f.heightCm}" fill="${BACKDROP}"/>${defs}${shadow}${sleeveLayer}${bodyLayer}</svg>`;
}

function maskSvg(blueprint: Blueprint, side: Side, region: Exclude<BlueprintLayer, "garment">, widthPx: number): string {
  const outline = tshirtOutline(blueprint);
  const v = outline[side];
  const f = pictureFrame(outline);
  const body = pathToSvg(v.body);
  const band = bandArea(v.neckband);
  const white = (d: string) => `<path d="${d}" fill="#fff"/>`;
  const black = (d: string) => `<path d="${d}" fill="#000"/>`;
  let shapes: string;
  switch (region) {
    // The body is drawn over the sleeves, and the neckband is part of the body's shape: masks never overlap.
    case "sleeves":
      shapes = v.sleeves.map((s) => white(pathToSvg(s))).join("") + black(body);
      break;
    case "body":
      shapes = white(body) + (band ? `<g clip-path="url(#body)">${black(band)}</g>` : "");
      break;
    case "neckband":
      shapes = band ? `<g clip-path="url(#body)">${white(band)}</g>` : "";
      break;
  }
  return `${svgOpen(blueprint, widthPx)}<defs><clipPath id="body"><path d="${body}"/></clipPath></defs><rect x="${f.minX}" y="${f.minY}" width="${f.widthCm}" height="${f.heightCm}" fill="#000"/>${shapes}</svg>`;
}

/** One picture of a blueprint T-shirt's template as an SVG document, `widthPx` wide (the template's shape). */
export function blueprintPictureSvg(blueprint: Blueprint, side: Side, layer: BlueprintLayer, widthPx: number = PICTURE_WIDTH_PX): string {
  return layer === "garment" ? garmentSvg(blueprint, side, widthPx) : maskSvg(blueprint, side, layer, widthPx);
}

/**
 * The design screen's address for every blueprint picture a template names (as SVG data URLs, drawn in
 * the browser), added to the signed URLs of its stored pictures.
 */
export function withBlueprintPictureUrls(config: { garmentImages: Partial<Record<Side, string>>; regions: readonly { masks: Partial<Record<Side, string>> }[] }, urls: Readonly<Record<string, string>>): Record<string, string> {
  const keys = [...Object.values(config.garmentImages), ...config.regions.flatMap((r) => Object.values(r.masks))];
  const drawn: Record<string, string> = {};
  for (const key of keys) {
    const parsed = key && isBlueprintKey(key) ? parseBlueprintKey(key) : null;
    if (key && parsed) drawn[key] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(blueprintPictureSvg(parsed.blueprint, parsed.side, parsed.layer))}`;
  }
  return { ...urls, ...drawn };
}
