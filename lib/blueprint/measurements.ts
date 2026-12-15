import { chestMidCm, SIZE_ORDER, TSHIRT_SIZE_CHART } from "@/lib/catalog/size-chart";
import type { Audience } from "@/lib/catalog/garment-types";
import type { Size } from "@/lib/generated/prisma/enums";
import { MEASUREMENT_KEYS, type Blueprint, type MeasurementKey, type TshirtFit, type TshirtMeasurements, type TshirtSleeves } from "@/types/blueprint";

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

/** A measurement this close to the size chart's (cm) is never "changed", however small the size steps. */
const MIN_CHANGE_CM = 1;

/**
 * The measurements a customer moved further from their size's than one size step (the gap to the
 * neighbouring sizes on the chart, at least 1 cm): those are cut to measure and priced as extras.
 */
export function changedMeasurements(blueprint: Blueprint): MeasurementKey[] {
  const { size, fit, cut, sleeves, measurements } = blueprint;
  const chart = measurementsFor(size, fit, cut, sleeves);
  const index = SIZE_ORDER.indexOf(size);
  const neighbours = [SIZE_ORDER[index - 1], SIZE_ORDER[index + 1]].flatMap((s) => (s ? [measurementsFor(s, fit, cut, sleeves)] : []));
  return MEASUREMENT_KEYS.filter((key) => {
    const step = Math.max(MIN_CHANGE_CM, ...neighbours.map((n) => Math.abs(n[key] - chart[key])));
    return Math.abs(measurements[key] - chart[key]) > step + 1e-9;
  });
}

/**
 * The body length this T-shirt would have in size M, for the try-on fit, which grades a garment's
 * size-M length to the chosen size: the customer's own length less the chart's step from M.
 */
export function lengthAtSizeMCm(blueprint: Blueprint): number {
  const { size, fit, cut, sleeves } = blueprint;
  return roundCm(blueprint.measurements.lengthCm - (measurementsFor(size, fit, cut, sleeves).lengthCm - measurementsFor("M", fit, cut, sleeves).lengthCm));
}
