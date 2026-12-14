import type { TshirtFit, TshirtHem, TshirtNeckline } from "@/types/blueprint";

// Proportions the T-shirt's drawing (outline.ts) and its limits (limits.ts) share, in cm. They aren't
// customer measurements: they follow from the measurements and style choices.

/** How far the shoulder seam drops from the neck to the shoulder point. Dropped (oversized) shoulders slope less. */
export function shoulderSlopeCm(fit: TshirtFit): number {
  return fit === "oversized" ? 2.5 : 4;
}

/** Armhole depth, from the shoulder's highest point down to the underarm. */
export function armholeDepthCm(chestCm: number, fit: TshirtFit): number {
  return chestCm / 8 + (fit === "oversized" ? 12 : 10);
}

/** How deep the neckline dips below the shoulders at the centre, front and back. */
export const NECKLINE_DEPTH_CM: Record<TshirtNeckline, { front: number; back: number }> = {
  crew: { front: 8, back: 2 },
  scoop: { front: 11, back: 2.5 },
  "v-neck": { front: 14, back: 2 },
};

/** Width of the knitted band around the neck. */
export const NECKBAND_CM = 2;

/** Each shoulder seam must keep at least this much fabric beside the neck opening. */
export const MIN_SHOULDER_SEAM_CM = 6;

/** A curved hem rises this much at the sides (it's `length` at the centre). */
export function hemRiseCm(hem: TshirtHem, fit: TshirtFit): number {
  if (hem === "straight") return 0;
  return fit === "cropped" ? 3 : 5;
}

/** Hem and cuff stitching sit this far from the edge. */
export const STITCH_IN_CM = 2;
