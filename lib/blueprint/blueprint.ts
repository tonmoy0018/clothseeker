import type { Audience, StyleGroup } from "@/lib/catalog/garment-types";
import type { Size } from "@/lib/generated/prisma/enums";
import type { Blueprint, TshirtFit, TshirtHem, TshirtNeckline, TshirtSleeves } from "@/types/blueprint";

import { measurementsFor } from "./measurements";

// A blueprint's place in a design: its style choices are the design's style options (the T-shirt
// template's fit, neckline, sleeves and hem groups), and its size is the design's size.

export type BlueprintChoices = { fit: TshirtFit; neckline: TshirtNeckline; sleeves: TshirtSleeves; hem: TshirtHem };

/** The design's style options for a blueprint, by the T-shirt's style groups. */
export function blueprintStyleOptions(blueprint: BlueprintChoices): Partial<Record<StyleGroup, string>> {
  return { fit: blueprint.fit, neckline: blueprint.neckline, sleeveLength: blueprint.sleeves, hem: blueprint.hem };
}

/** A new blueprint with the size chart's measurements for these choices. */
export function startingBlueprint(cut: Audience, choices: BlueprintChoices, size: Size = "M"): Blueprint {
  return { garment: "tshirt", cut, ...choices, size, measurements: measurementsFor(size, choices.fit, cut, choices.sleeves) };
}
