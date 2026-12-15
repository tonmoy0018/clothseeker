import type { Size } from "@/lib/generated/prisma/enums";

import { primaryAudience, type Audience, type GarmentType } from "./garment-types";

/** Brand-wide body measurements in centimetres, one chart for women's and one for men's clothing. */
export type SizeChart = {
  /** Measurement names, e.g. Bust, Waist, Hip. */
  columns: readonly string[];
  rows: readonly { size: Size; cm: readonly (readonly [number, number])[] }[];
};

export const SIZE_ORDER: readonly Size[] = ["XS", "S", "M", "L", "XL", "XXL"];

const SIZE_CHARTS: Record<Audience, SizeChart> = {
  women: {
    columns: ["Bust", "Waist", "Hip"],
    rows: [
      { size: "XS", cm: [[78, 82], [60, 64], [84, 88]] },
      { size: "S", cm: [[82, 86], [64, 68], [88, 92]] },
      { size: "M", cm: [[86, 92], [68, 74], [92, 98]] },
      { size: "L", cm: [[92, 98], [74, 80], [98, 104]] },
      { size: "XL", cm: [[98, 106], [80, 88], [104, 112]] },
      { size: "XXL", cm: [[106, 114], [88, 96], [112, 120]] },
    ],
  },
  men: {
    columns: ["Chest", "Waist", "Neck"],
    rows: [
      { size: "XS", cm: [[84, 88], [70, 74], [36, 37]] },
      { size: "S", cm: [[88, 94], [74, 80], [37, 38]] },
      { size: "M", cm: [[94, 100], [80, 86], [39, 40]] },
      { size: "L", cm: [[100, 106], [86, 92], [41, 42]] },
      { size: "XL", cm: [[106, 112], [92, 98], [43, 44]] },
      { size: "XXL", cm: [[112, 120], [98, 106], [45, 46]] },
    ],
  },
};

/**
 * The body size chart for a kind of garment. A garment made for both sections (a T-shirt) has one per
 * cut: pass the section, or get its main one.
 */
export function sizeChartFor(type: GarmentType, audience: Audience = primaryAudience(type)): SizeChart {
  return SIZE_CHARTS[audience];
}

/** The middle of the chart's first column (bust or chest) for a size, in cm. */
export function chestMidCm(audience: Audience, size: Size): number {
  const range = SIZE_CHARTS[audience].rows.find((row) => row.size === size)?.cm[0];
  if (!range) throw new Error(`No ${audience} size chart row for ${size}`);
  return (range[0] + range[1]) / 2;
}

/**
 * Finished measurements of a regular-fit T-shirt per size, in cm (besides the chest, which is the body's
 * chest plus ease: lib/blueprint/measurements.ts). Length from the shoulder beside the neck; shoulder seam
 * to seam; neck opening seam to seam; sleeve from the shoulder seam, per sleeve style.
 */
export type TshirtChartRow = {
  lengthCm: number;
  shoulderCm: number;
  neckCm: number;
  sleeveCm: { short: number; "three-quarter": number; long: number };
};

export const TSHIRT_SIZE_CHART: Record<Audience, Record<Size, TshirtChartRow>> = {
  women: {
    XS: { lengthCm: 60, shoulderCm: 36, neckCm: 16, sleeveCm: { short: 14, "three-quarter": 38, long: 56 } },
    S: { lengthCm: 62, shoulderCm: 37.5, neckCm: 16.5, sleeveCm: { short: 14.5, "three-quarter": 39, long: 57 } },
    M: { lengthCm: 64, shoulderCm: 39, neckCm: 17, sleeveCm: { short: 15, "three-quarter": 40, long: 58 } },
    L: { lengthCm: 66, shoulderCm: 40.5, neckCm: 17.5, sleeveCm: { short: 15.5, "three-quarter": 41, long: 59 } },
    XL: { lengthCm: 68, shoulderCm: 42, neckCm: 18, sleeveCm: { short: 16, "three-quarter": 42, long: 60 } },
    XXL: { lengthCm: 70, shoulderCm: 43.5, neckCm: 18.5, sleeveCm: { short: 16.5, "three-quarter": 43, long: 61 } },
  },
  men: {
    XS: { lengthCm: 68, shoulderCm: 42, neckCm: 17, sleeveCm: { short: 19, "three-quarter": 41, long: 60 } },
    S: { lengthCm: 70, shoulderCm: 44, neckCm: 17.5, sleeveCm: { short: 20, "three-quarter": 42, long: 61 } },
    M: { lengthCm: 72, shoulderCm: 46, neckCm: 18, sleeveCm: { short: 21, "three-quarter": 43, long: 62 } },
    L: { lengthCm: 74, shoulderCm: 48, neckCm: 18.5, sleeveCm: { short: 22, "three-quarter": 44, long: 63 } },
    XL: { lengthCm: 76, shoulderCm: 50, neckCm: 19, sleeveCm: { short: 23, "three-quarter": 45, long: 64 } },
    XXL: { lengthCm: 78, shoulderCm: 52, neckCm: 19.5, sleeveCm: { short: 24, "three-quarter": 46, long: 65 } },
  },
};

export function compareSizes(a: Size, b: Size): number {
  return SIZE_ORDER.indexOf(a) - SIZE_ORDER.indexOf(b);
}
