import { AUDIENCE_IDS } from "@/lib/catalog/garment-types";
import { SIZE_ORDER } from "@/lib/catalog/size-chart";
import { blueprintSchema, MEASUREMENT_KEYS, TSHIRT_FITS, TSHIRT_HEMS, TSHIRT_NECKLINES, TSHIRT_SLEEVES, type Blueprint } from "@/types/blueprint";
import type { PlacementArea, TemplateConfig } from "@/types/template";

import { armholeDepthCm, NECKLINE_DEPTH_CM } from "./geometry";
import { tshirtOutline, type Path, type TshirtOutline } from "./outline";

// A blueprint T-shirt's own template: the stored T-shirt template (colours, patterns, fonts, prices…)
// with its pictures, region masks and print areas replaced by ones drawn from the blueprint's outline.
// Pure. The pictures are named by keys that encode the blueprint, so a render plan stays the renderer's
// only input: the server draws a `blueprint/…` key with sharp (lib/renderer/blueprint-assets.ts), the
// design screen as SVG (picture.ts draws both).

export type Side = "front" | "back";
/** What a blueprint picture shows: the garment, or one region's mask. */
export const BLUEPRINT_LAYERS = ["garment", "body", "sleeves", "neckband"] as const;
export type BlueprintLayer = (typeof BLUEPRINT_LAYERS)[number];
export type BlueprintRegion = Exclude<BlueprintLayer, "garment">;
export const BLUEPRINT_REGIONS: readonly BlueprintRegion[] = ["body", "sleeves", "neckband"];

/** Every blueprint picture, garment and masks alike, is this many pixels (the seeded dresses' 200:260). */
export const PICTURE_WIDTH_PX = 1200;
export const PICTURE_HEIGHT_PX = 1560;
const ASPECT = PICTURE_HEIGHT_PX / PICTURE_WIDTH_PX;
/** Space around the drawing (which already includes its dimension lines), in cm. */
const FRAME_PAD_CM = 4;

export const BLUEPRINT_KEY_PREFIX = "blueprint/";

// ─── keys ────────────────────────────────────────────────────────────────────

const CUT_LETTER = { men: "m", women: "w" } as const;

/**
 * The blueprint as a short key segment: "t", the cut's letter, the fit, neckline, sleeves and hem as
 * digits, the size and the measurements in millimetres, e.g. `tm0000-m-1070-720-460-210-180-1070`.
 */
export function blueprintCode(blueprint: Blueprint): string {
  const digits = [TSHIRT_FITS.indexOf(blueprint.fit), TSHIRT_NECKLINES.indexOf(blueprint.neckline), TSHIRT_SLEEVES.indexOf(blueprint.sleeves), TSHIRT_HEMS.indexOf(blueprint.hem)].join("");
  const mm = MEASUREMENT_KEYS.map((key) => Math.round(blueprint.measurements[key] * 10));
  return [`t${CUT_LETTER[blueprint.cut]}${digits}`, blueprint.size.toLowerCase(), ...mm].join("-");
}

const CODE_PATTERN = /^t([mw])(\d)(\d)(\d)(\d)-([a-z]{1,3})((?:-\d{1,4}){6})$/;

/** The blueprint a code names, or null if it isn't one (checked with the blueprint schema). */
export function parseBlueprintCode(code: string): Blueprint | null {
  const match = CODE_PATTERN.exec(code);
  if (!match) return null;
  const [, cut, fit, neckline, sleeves, hem, size, mm] = match;
  const values = (mm ?? "").split("-").slice(1).map(Number);
  const parsed = blueprintSchema.safeParse({
    garment: "tshirt",
    cut: AUDIENCE_IDS.find((a) => CUT_LETTER[a] === cut),
    fit: TSHIRT_FITS[Number(fit)],
    neckline: TSHIRT_NECKLINES[Number(neckline)],
    sleeves: TSHIRT_SLEEVES[Number(sleeves)],
    hem: TSHIRT_HEMS[Number(hem)],
    size: SIZE_ORDER.find((s) => s.toLowerCase() === size),
    measurements: Object.fromEntries(MEASUREMENT_KEYS.map((key, i) => [key, (values[i] ?? 0) / 10])),
  });
  return parsed.success ? parsed.data : null;
}

/** The key of one blueprint picture: `blueprint/<side>-<layer>/<code>.png`. */
export function blueprintKey(blueprint: Blueprint, side: Side, layer: BlueprintLayer): string {
  return `${BLUEPRINT_KEY_PREFIX}${side}-${layer}/${blueprintCode(blueprint)}.png`;
}

const KEY_PATTERN = /^blueprint\/(front|back)-(garment|body|sleeves|neckband)\/([a-z0-9-]+)\.png$/;

export function isBlueprintKey(key: string): boolean {
  return key.startsWith(BLUEPRINT_KEY_PREFIX);
}

/** What a blueprint key draws, or null if it isn't a valid one. */
export function parseBlueprintKey(key: string): { blueprint: Blueprint; side: Side; layer: BlueprintLayer } | null {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  const side = match[1] === "back" ? "back" : "front";
  const layer = BLUEPRINT_LAYERS.find((l) => l === match[2]);
  const blueprint = parseBlueprintCode(match[3] ?? "");
  return layer && blueprint ? { blueprint, side, layer } : null;
}

// ─── the picture's frame ─────────────────────────────────────────────────────

/** The part of the drawing (cm) a picture shows: both views' box plus padding, widened or heightened to the picture's shape. */
export type PictureFrame = { minX: number; minY: number; widthCm: number; heightCm: number };

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const r1 = (v: number) => Math.round(v * 10) / 10;

export function pictureFrame(outline: TshirtOutline): PictureFrame {
  const { minX, minY, maxX, maxY } = outline.bounds;
  const w = maxX - minX + 2 * FRAME_PAD_CM;
  const h = maxY - minY + 2 * FRAME_PAD_CM;
  const widthCm = Math.max(w, h / ASPECT);
  const heightCm = widthCm * ASPECT;
  return { minX: r2((minX + maxX) / 2 - widthCm / 2), minY: r2((minY + maxY) / 2 - heightCm / 2), widthCm: r2(widthCm), heightCm: r2(heightCm) };
}

// ─── print areas ─────────────────────────────────────────────────────────────

type BoxCm = { x: number; y: number; w: number; h: number };

function pathBox(path: Path): BoxCm {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const c of path) {
    if (c.op === "M" || c.op === "L") {
      xs.push(c.x);
      ys.push(c.y);
    } else if (c.op === "Q" || c.op === "C") {
      // End points only: the curves here bulge inwards, so their control points would overstate the box.
      xs.push(c.x);
      ys.push(c.y);
    }
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/** A box in cm as a placement area of the picture (fractions), with its size in cm. */
function area(id: string, label: string, side: Side, box: BoxCm, f: PictureFrame, clipToFabric: boolean): PlacementArea {
  const x = Math.max(0, (box.x - f.minX) / f.widthCm);
  const y = Math.max(0, (box.y - f.minY) / f.heightCm);
  const w = Math.min(1 - x, box.w / f.widthCm);
  const h = Math.min(1 - y, box.h / f.heightCm);
  return {
    id,
    label,
    side,
    rect: { x: r4(x), y: r4(y), w: r4(w), h: r4(h) },
    // Sizes follow the rounded fractions, so every area agrees on how many cm the picture spans.
    widthCm: r1(r4(w) * f.widthCm),
    heightCm: r1(r4(h) * f.heightCm),
    ...(clipToFabric ? { clipToFabric: true } : {}),
  };
}

/** The chest print: centred under the neckline, 60% of the front's width (at most 30 cm, a usual chest print). */
function chestBox(blueprint: Blueprint): BoxCm {
  const m = blueprint.measurements;
  const top = NECKLINE_DEPTH_CM[blueprint.neckline].front + 4;
  const w = Math.min(30, (m.chestCm / 2) * 0.6);
  const below = m.lengthCm - top - 8;
  const h = Math.max(8, Math.min(w * 1.1, below, armholeDepthCm(m.chestCm, blueprint.fit) + 12 - top));
  return { x: -w / 2, y: top, w, h };
}

/** The print areas of a blueprint T-shirt, ids kept stable so a design's items stay put when measurements change. */
export function blueprintAreas(blueprint: Blueprint, outline: TshirtOutline = tshirtOutline(blueprint)): PlacementArea[] {
  const f = pictureFrame(outline);
  const [rightSleeve, leftSleeve] = outline.front.sleeves;
  return [
    area("chest", "Chest", "front", chestBox(blueprint), f, false),
    area("front", "Whole front", "front", pathBox(outline.front.body), f, true),
    area("left-sleeve", "Left sleeve", "front", pathBox(leftSleeve), f, true),
    area("right-sleeve", "Right sleeve", "front", pathBox(rightSleeve), f, true),
    area("back", "Whole back", "back", pathBox(outline.back.body), f, true),
  ];
}

// ─── the template ────────────────────────────────────────────────────────────

function isBlueprintRegion(id: string): id is BlueprintRegion {
  return BLUEPRINT_REGIONS.some((r) => r === id);
}

/**
 * The stored T-shirt template made into this blueprint's own: drawn pictures and masks, print areas
 * from the outline (the stored areas' labels are kept for the same ids), no style pictures, multiply
 * recolouring. Everything else (colours, patterns, fonts, fabrics, finishes, prices) is the stored one's.
 */
export function blueprintTemplate(config: TemplateConfig, blueprint: Blueprint): TemplateConfig {
  const labels = new Map(config.placementAreas.map((a) => [a.id, a.label]));
  return {
    ...config,
    recolor: "multiply",
    garmentImages: { front: blueprintKey(blueprint, "front", "garment"), back: blueprintKey(blueprint, "back", "garment") },
    styleVariants: [],
    regions: config.regions.map((region) =>
      isBlueprintRegion(region.id) ? { ...region, masks: { front: blueprintKey(blueprint, "front", region.id), back: blueprintKey(blueprint, "back", region.id) } } : { ...region, masks: {} },
    ),
    placementAreas: blueprintAreas(blueprint).map((a) => ({ ...a, label: labels.get(a.id) ?? a.label })),
  };
}

/** The template a design is drawn, checked and priced with: its blueprint's own, if it has one. */
export function templateForDesign(config: TemplateConfig, spec: { blueprint?: Blueprint }): TemplateConfig {
  return spec.blueprint ? blueprintTemplate(config, spec.blueprint) : config;
}
