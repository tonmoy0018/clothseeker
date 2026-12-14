import sharp from "sharp";

import { blueprintTemplate } from "@/lib/blueprint/template";
import { DECORATIONS } from "@/lib/catalog/decorations";
import { DEFAULT_TSHIRT_TEMPLATE_CONFIG } from "@/lib/catalog/default-template";
import type { PrismaClient } from "@/lib/db/client";
import type { StorageAdapter } from "@/lib/storage/adapter";
import { BUCKETS } from "@/lib/storage/buckets";
import { isSafeObjectKey } from "@/lib/storage/object-key";
import { designSpecSchema } from "@/types/design-spec";
import { parseTemplateConfig } from "@/types/template";

import type { PatternFinish, PatternPdfData } from "./pdf/pattern";
import type { AdminOrder } from "./queries";

/** Placement pages are guides for laying the artwork on a piece: 100 dpi is plenty (the print files are the source). */
const PLACEMENT_DPI = 100;
const FINISHES: readonly PatternFinish[] = ["print", "embroidery", "sequins"];

/**
 * Everything a blueprint T-shirt's sewing pattern needs, from the order item's frozen design and print
 * files; null when the item wasn't made from a blueprint. The template only gives the print areas' names.
 */
export async function patternData(db: PrismaClient, storage: StorageAdapter, order: AdminOrder, item: AdminOrder["items"][number]): Promise<PatternPdfData | null> {
  const spec = designSpecSchema.safeParse(item.designSpec);
  if (!spec.success || !spec.data.blueprint) return null;
  const blueprint = spec.data.blueprint;
  const row = await db.customizationTemplate.findUnique({ where: { productId: item.design?.productId ?? spec.data.productId }, select: { config: true } });
  // The stored template only names the areas; without a readable one the default names do.
  let config = DEFAULT_TSHIRT_TEMPLATE_CONFIG;
  try {
    if (row) config = parseTemplateConfig(row.config);
  } catch {
    config = DEFAULT_TSHIRT_TEMPLATE_CONFIG;
  }
  const areas = blueprintTemplate(config, blueprint).placementAreas;

  const label = (layer: (typeof spec.data.layers)[number]) =>
    layer.kind === "text" ? `"${layer.text.content}"` : layer.kind === "decoration" ? (DECORATIONS.find((d) => d.id === layer.decoration.id)?.label ?? "Decoration") : "Image";

  // Each area's print file, one per finish: "<area>" for print, "<area>-<finish>" otherwise (lib/renderer/render.ts).
  const placementFiles: PatternPdfData["placementFiles"][number][] = [];
  for (const file of item.printFiles) {
    const match = areas.flatMap((area) => FINISHES.filter((finish) => file.areaId === (finish === "print" ? area.id : `${area.id}-${finish}`)).map((finish) => ({ area, finish })))[0];
    if (!match || !isSafeObjectKey(file.key)) continue;
    const png = await storage.get(BUCKETS.designAssets, file.key);
    if (!png) continue;
    const width = Math.max(1, Math.round((file.widthCm / 2.54) * PLACEMENT_DPI));
    const height = Math.max(1, Math.round((file.heightCm / 2.54) * PLACEMENT_DPI));
    placementFiles.push({ areaId: match.area.id, finish: match.finish, label: file.label, png: await sharp(png).resize(width, height, { fit: "fill" }).png().toBuffer() });
  }

  return {
    orderNumber: order.number,
    itemId: item.id,
    productName: item.productName,
    blueprint,
    areas,
    items: spec.data.layers.map((layer) => ({ areaId: layer.areaId, x: layer.x, y: layer.y, w: layer.w, h: layer.h, rotation: layer.rotation, label: label(layer), finish: layer.finish ?? "print" })),
    placementFiles,
  };
}
