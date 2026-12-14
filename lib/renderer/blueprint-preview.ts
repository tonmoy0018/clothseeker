import sharp from "sharp";

import { tshirtOutline } from "@/lib/blueprint/outline";
import { outlineSvg } from "@/lib/blueprint/svg";
import type { Blueprint } from "@/types/blueprint";
import type { DesignSpec } from "@/types/design-spec";

import { PREVIEW_WIDTH } from "./render";

// The front preview of a made-to-measure garment drawn straight from its blueprint, filled with the
// design's part colours: used while its template has no garment pictures. Deterministic (the same
// blueprint and colours give the same PNG), and separate from the template renderer, whose output for
// other garments doesn't change.

const NO_COLOUR = "#f7f7f4";

export async function renderBlueprintPreview(blueprint: Blueprint, parts: DesignSpec["parts"], width = PREVIEW_WIDTH): Promise<Buffer> {
  const body = parts.body?.color ?? NO_COLOUR;
  const svg = outlineSvg(tshirtOutline(blueprint), "front", { body, sleeves: parts.sleeves?.color ?? body, neckband: parts.neckband?.color ?? body }, width);
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}
