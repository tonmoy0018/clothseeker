import { MEASUREMENT_KEYS, type Blueprint, type MeasurementKey, type TshirtFit, type TshirtMeasurements, type TshirtSleeves } from "@/types/blueprint";

import { armholeDepthCm, hemRiseCm, MIN_SHOULDER_SEAM_CM } from "./geometry";

// What a T-shirt can be sewn from: a range per measurement (by fit and sleeve style) and the checks
// between measurements, each with a message for the customer. Pure; the form shows these as you type,
// and every save runs them again on the server (lib/design/validate.ts).

export const MEASUREMENT_INFO: Record<MeasurementKey, { label: string; help: string }> = {
  chestCm: { label: "Chest", help: "Around the chest of the T-shirt, just under the arms." },
  lengthCm: { label: "Body length", help: "From the top of the shoulder beside the neck down to the hem." },
  shoulderCm: { label: "Shoulder width", help: "Across the back, from one shoulder seam to the other." },
  sleeveCm: { label: "Sleeve length", help: "From the shoulder seam to the end of the sleeve." },
  neckCm: { label: "Neck width", help: "Across the neck opening, from seam to seam." },
  hemCm: { label: "Hem width", help: "Around the bottom edge of the T-shirt." },
};

export type MeasurementLimit = { min: number; max: number };
export type BlueprintIssue = { field: MeasurementKey; message: string };

const SLEEVE_LIMITS: Record<TshirtSleeves, MeasurementLimit> = {
  short: { min: 10, max: 30 },
  "three-quarter": { min: 30, max: 52 },
  long: { min: 50, max: 75 },
};

const SLEEVE_WORD: Record<TshirtSleeves, string> = { short: "Short", "three-quarter": "Three-quarter", long: "Long" };

/** The range each measurement may take for this fit and sleeve style, in cm. */
export function measurementLimits({ fit, sleeves }: { fit: TshirtFit; sleeves: TshirtSleeves }): Record<MeasurementKey, MeasurementLimit> {
  return {
    chestCm: { min: 70, max: 170 },
    lengthCm: fit === "cropped" ? { min: 35, max: 62 } : { min: 50, max: 100 },
    shoulderCm: { min: 30, max: 66 },
    sleeveCm: SLEEVE_LIMITS[sleeves],
    neckCm: { min: 13, max: 26 },
    hemCm: { min: 70, max: 180 },
  };
}

function rangeMessage(key: MeasurementKey, limit: MeasurementLimit, blueprint: Pick<Blueprint, "fit" | "sleeves">): string {
  const range = `${limit.min}–${limit.max} cm`;
  if (key === "sleeveCm") {
    return `${SLEEVE_WORD[blueprint.sleeves]} sleeves are ${range} long. For another length, choose different sleeves.`;
  }
  if (key === "lengthCm" && blueprint.fit === "cropped") {
    return `A cropped T-shirt is ${range} long. For a longer one, choose another fit.`;
  }
  if (key === "lengthCm") {
    return `The body length must be ${range}. For a shorter T-shirt, choose the cropped fit.`;
  }
  return `The ${MEASUREMENT_INFO[key].label.toLowerCase()} must be ${range}.`;
}

/**
 * Everything that stops this blueprint being sewn, in plain words, at most one message per measurement
 * (ranges first, then the checks between measurements). Empty when it can be made.
 */
export function blueprintIssues(blueprint: Pick<Blueprint, "fit" | "sleeves" | "hem" | "measurements">): BlueprintIssue[] {
  const m: TshirtMeasurements = blueprint.measurements;
  const limits = measurementLimits(blueprint);
  const issues: BlueprintIssue[] = [];
  const flagged = new Set<MeasurementKey>();
  const add = (field: MeasurementKey, message: string) => {
    if (flagged.has(field)) return;
    flagged.add(field);
    issues.push({ field, message });
  };

  for (const key of MEASUREMENT_KEYS) {
    const value = m[key];
    const limit = limits[key];
    if (!Number.isFinite(value) || value < limit.min || value > limit.max) add(key, rangeMessage(key, limit, blueprint));
  }
  // The checks between measurements only make sense once each is in range.
  if (issues.length > 0) return issues;

  if (m.neckCm > m.shoulderCm - 2 * MIN_SHOULDER_SEAM_CM) {
    add("neckCm", "The neck is wider than the shoulders allow. Make the neck narrower or the shoulders wider.");
  }
  if (m.shoulderCm > m.chestCm / 2 + 2) {
    add("shoulderCm", "The shoulders are wider than the chest allows: the sides would slope inwards. Make the shoulders narrower or the chest wider.");
  } else if (m.shoulderCm < m.chestCm / 2 - 20) {
    add("shoulderCm", "The shoulders are too narrow for the chest: the armholes would sag. Make the shoulders wider or the chest narrower.");
  }
  if (blueprint.fit === "oversized" && m.hemCm < m.chestCm) {
    add("hemCm", "An oversized T-shirt is at least as wide at the hem as at the chest. Make the hem wider.");
  } else if (m.hemCm < m.chestCm - 20) {
    add("hemCm", "The hem is much narrower than the chest: it would pull across the hips. Make the hem wider.");
  } else if (m.hemCm > m.chestCm + 20) {
    add("hemCm", "The hem is much wider than the chest: it would flare out. Make the hem narrower.");
  }
  const sideLength = m.lengthCm - hemRiseCm(blueprint.hem, blueprint.fit);
  if (armholeDepthCm(m.chestCm, blueprint.fit) + 8 > sideLength) {
    add("lengthCm", "The T-shirt is too short for armholes this deep. Make it longer or the chest narrower.");
  }
  return issues;
}
