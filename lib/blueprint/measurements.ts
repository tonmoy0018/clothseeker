import { chestMidCm, TSHIRT_SIZE_CHART } from "@/lib/catalog/size-chart";
import type { Audience } from "@/lib/catalog/garment-types";
import type { Size } from "@/lib/generated/prisma/enums";
import type { TshirtFit, TshirtMeasurements, TshirtSleeves } from "@/types/blueprint";

// The six measurements a blueprint starts from: the size chart's (lib/catalog/size-chart.ts) for the
// customer's cut and size, shaped by the fit. Pure; shared by the form and the server.

/** How each fit changes a regular T-shirt, in cm. */
const FIT_SHAPE: Record<TshirtFit, { ease: number; shoulder: number; length: number; hemFromChest: number }> = {
  /** Chest ease: the finished chest is the body's chest plus this. */
  regular: { ease: 10, shoulder: 0, length: 0, hemFromChest: 0 },
  slim: { ease: 4, shoulder: -1, length: 0, hemFromChest: -2 },
  // Dropped shoulders and a longer body; its sleeves start further down the arm.
  oversized: { ease: 26, shoulder: 8, length: 4, hemFromChest: 0 },
  cropped: { ease: 14, shoulder: 1, length: -16, hemFromChest: 0 },
};

/** Oversized sleeves start lower (dropped shoulder), so long ones are shorter and short ones a bit longer. */
function sleeveShift(fit: TshirtFit, sleeves: TshirtSleeves): number {
  if (fit !== "oversized") return 0;
  return sleeves === "short" ? 2 : -4;
}

/** Rounds to whole millimetres (one decimal in cm). */
export function roundCm(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The starting measurements for a size, fit, cut and sleeve style. */
export function measurementsFor(size: Size, fit: TshirtFit, cut: Audience, sleeves: TshirtSleeves): TshirtMeasurements {
  const row = TSHIRT_SIZE_CHART[cut][size];
  const shape = FIT_SHAPE[fit];
  const chest = chestMidCm(cut, size) + shape.ease;
  return {
    chestCm: roundCm(chest),
    lengthCm: roundCm(row.lengthCm + shape.length),
    shoulderCm: roundCm(row.shoulderCm + shape.shoulder),
    sleeveCm: roundCm(row.sleeveCm[sleeves] + sleeveShift(fit, sleeves)),
    neckCm: roundCm(row.neckCm),
    hemCm: roundCm(chest + shape.hemFromChest),
  };
}
