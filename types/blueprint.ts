import { z } from "zod";

import { AUDIENCE_IDS } from "@/lib/catalog/garment-types";
import { Size } from "@/lib/generated/prisma/enums";

// A made-to-measure T-shirt's blueprint: the customer's fit, style, size and six garment measurements.
// Stored on the design (DesignSpec.blueprint). The drawing (lib/blueprint/outline.ts) knows exactly these
// options, so a T-shirt template may only offer these ids (types/template.ts checks this); its labels and
// prices are the team's.
//
// This schema checks the shape and a wide outer range only. Whether a T-shirt can be sewn from it (per-fit
// limits and the cross-checks such as "the neck is narrower than the shoulders") is
// lib/blueprint/limits.ts, which every save runs on the server.

export const TSHIRT_FITS = ["regular", "slim", "oversized", "cropped"] as const;
export const TSHIRT_NECKLINES = ["crew", "v-neck", "scoop"] as const;
export const TSHIRT_SLEEVES = ["short", "three-quarter", "long"] as const;
export const TSHIRT_HEMS = ["straight", "curved"] as const;

export type TshirtFit = (typeof TSHIRT_FITS)[number];
export type TshirtNeckline = (typeof TSHIRT_NECKLINES)[number];
export type TshirtSleeves = (typeof TSHIRT_SLEEVES)[number];
export type TshirtHem = (typeof TSHIRT_HEMS)[number];

/** The option ids a T-shirt template may offer for each of its style groups. */
export const TSHIRT_STYLE_IDS = {
  fit: TSHIRT_FITS,
  neckline: TSHIRT_NECKLINES,
  sleeveLength: TSHIRT_SLEEVES,
  hem: TSHIRT_HEMS,
} as const;

export const MEASUREMENT_KEYS = ["chestCm", "lengthCm", "shoulderCm", "sleeveCm", "neckCm", "hemCm"] as const;
export type MeasurementKey = (typeof MEASUREMENT_KEYS)[number];

/** The widest values the schema accepts, in cm; the real limits are tighter (lib/blueprint/limits.ts). */
export const MEASUREMENT_RANGE: Record<MeasurementKey, { min: number; max: number }> = {
  chestCm: { min: 60, max: 200 },
  lengthCm: { min: 30, max: 110 },
  shoulderCm: { min: 25, max: 70 },
  sleeveCm: { min: 8, max: 80 },
  neckCm: { min: 12, max: 30 },
  hemCm: { min: 60, max: 200 },
};

/** Whole millimetres: at most one decimal place in centimetres. */
const isOneDecimal = (value: number) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-6;

const centimetres = (key: MeasurementKey) =>
  z
    .number()
    .finite()
    .min(MEASUREMENT_RANGE[key].min)
    .max(MEASUREMENT_RANGE[key].max)
    .refine(isOneDecimal, "Use at most one decimal place");

export const tshirtMeasurementsSchema = z.object({
  /** Around the chest of the finished T-shirt (twice the flat width under the arms). */
  chestCm: centimetres("chestCm"),
  /** From the highest point of the shoulder, beside the neck, down to the hem. */
  lengthCm: centimetres("lengthCm"),
  /** Across the back from one shoulder seam to the other. */
  shoulderCm: centimetres("shoulderCm"),
  /** From the shoulder seam to the end of the sleeve. */
  sleeveCm: centimetres("sleeveCm"),
  /** Across the neck opening, seam to seam. */
  neckCm: centimetres("neckCm"),
  /** Around the hem (twice its flat width). */
  hemCm: centimetres("hemCm"),
});

export const blueprintSchema = z.object({
  garment: z.literal("tshirt"),
  /** Men's or women's cut: which size chart its measurements start from. */
  cut: z.enum(AUDIENCE_IDS),
  fit: z.enum(TSHIRT_FITS),
  neckline: z.enum(TSHIRT_NECKLINES),
  sleeves: z.enum(TSHIRT_SLEEVES),
  hem: z.enum(TSHIRT_HEMS),
  size: z.enum(Size),
  measurements: tshirtMeasurementsSchema,
});

export type Blueprint = z.infer<typeof blueprintSchema>;
export type TshirtMeasurements = z.infer<typeof tshirtMeasurementsSchema>;
