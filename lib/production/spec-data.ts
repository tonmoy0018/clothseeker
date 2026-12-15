import sharp from "sharp";

import { MEASUREMENT_INFO } from "@/lib/blueprint/limits";
import { AREA_PIECE, type PieceId } from "@/lib/blueprint/pattern";
import { templateForDesign } from "@/lib/blueprint/template";
import { AUDIENCES, STYLE_GROUP_IDS, STYLE_GROUP_LABEL } from "@/lib/catalog/garment-types";
import { borderMotifSize, DECORATIONS, type DecorationId, type DecorationRepeat } from "@/lib/catalog/decorations";
import { FINISH_LABEL } from "@/lib/catalog/finishes";
import { printDpi, PRINTABLE_DPI } from "@/lib/cutouts/rules";
import { cutoutsByKey } from "@/lib/cutouts/service";
import { FONTS } from "@/lib/catalog/fonts";
import { MATERIALS } from "@/lib/catalog/materials";
import { PATTERNS } from "@/lib/catalog/patterns";
import type { PrismaClient } from "@/lib/db/client";
import type { StorageAdapter } from "@/lib/storage/adapter";
import { BUCKETS } from "@/lib/storage/buckets";
import { isSafeObjectKey } from "@/lib/storage/object-key";
import { MEASUREMENT_KEYS, type Blueprint } from "@/types/blueprint";
import { designSpecSchema, type PartPrint } from "@/types/design-spec";
import { parseTemplateConfig, styleOptionsFor, templateStyleGroups, type TemplateConfig } from "@/types/template";

import type { SpecSheetData } from "./pdf/spec-sheet";
import type { AdminOrder } from "./queries";

/** Readable "Emerald (#1f6f50)" for a hex, using the template's colour names when available. */
function colourName(hex: string, template: TemplateConfig | null): string {
  const named = template?.allowedColors.find((c) => c.hex.toLowerCase() === hex.toLowerCase());
  return named ? `${named.name} (${hex})` : hex;
}

/**
 * Everything printed on one item's spec sheet. Uses the frozen DesignSpec and print files;
 * the template is only consulted for human-readable labels.
 */
/** "All-over print of Star in Navy, repeating every 8 cm". */
function printDescription(print: PartPrint, template: TemplateConfig | null): string {
  const motif = print.kind === "image" ? "the customer's image (see print file)" : `${DECORATIONS.find((d) => d.id === print.id)?.label ?? print.id} in ${colourName(print.color, template)}`;
  return `All-over print of ${motif}, repeating every ${print.tileCm} cm`;
}

export async function specSheetData(
  db: PrismaClient,
  storage: StorageAdapter,
  order: AdminOrder,
  item: AdminOrder["items"][number],
  adminUrl: string,
): Promise<SpecSheetData> {
  const base: SpecSheetData = {
    orderNumber: order.number,
    itemId: item.id,
    paidAt: order.paidAt,
    kind: item.kind,
    productName: item.productName,
    size: item.size,
    quantity: item.quantity,
    colorName: item.colorName,
    parts: [],
    styleOptions: [],
    layers: [],
    blueprint: null,
    printFiles: item.printFiles,
    previewPng: item.previewKey ? await storage.get(BUCKETS.designAssets, item.previewKey) : null,
    referencePng: null,
    customerNote: order.customerNote,
    tailoringNotes: null,
    adminUrl,
  };

  const spec = designSpecSchema.safeParse(item.designSpec);
  if (!spec.success) {
    return base;
  }
  // Photo-started designs and quotes: the customer's dress photo, and for quotes what was agreed.
  const quote = item.quoteRequestId
    ? await db.quoteRequest.findUnique({ where: { id: item.quoteRequestId }, select: { notes: true, responseNote: true } })
    : null;
  base.tailoringNotes = quote ? `Customer: ${quote.notes}${quote.responseNote ? `\nQuoted by ClothSeeker: ${quote.responseNote}` : ""}` : null;
  const referenceKey = spec.data.referencePhotoKey;
  const reference = referenceKey && isSafeObjectKey(referenceKey) ? await storage.get(BUCKETS.designAssets, referenceKey) : null;
  base.referencePng = reference ? await sharp(reference).resize(400, 400, { fit: "inside" }).png().toBuffer() : null;
  const productId = item.design?.productId ?? spec.data.productId;
  const row = await db.customizationTemplate.findUnique({ where: { productId }, select: { config: true } });
  let template: TemplateConfig | null = null;
  try {
    template = row ? parseTemplateConfig(row.config) : null;
  } catch {
    template = null;
  }
  // A blueprint T-shirt's areas are drawn from its blueprint (the stored template only names them).
  const blueprint = spec.data.blueprint;
  if (template && blueprint) template = templateForDesign(template, { blueprint });

  const fabric = spec.data.material ?? template?.materials.default;
  const regionLabel = (id: string) => template?.regions.find((r) => r.id === id)?.label ?? id;
  const areaLabel = (id: string) => template?.placementAreas.find((a) => a.id === id)?.label ?? id;
  const cutouts = await cutoutsByKey(db, spec.data.layers.flatMap((l) => (l.kind === "image" ? [l.image.assetKey] : [])));

  return {
    ...base,
    blueprint: blueprint ? blueprintRows(blueprint) : null,
    // A blueprint T-shirt's print files say which pattern piece they go on.
    printFiles: blueprint ? item.printFiles.map((f) => ({ ...f, label: `${pieceOfFile(f.areaId)}${f.label}` })) : item.printFiles,
    parts: Object.entries(spec.data.parts).map(([regionId, part]) => ({
      region: regionLabel(regionId),
      color: colourName(part.color, template),
      pattern: part.pattern
        ? `${PATTERNS.find((p) => p.id === part.pattern?.id)?.label ?? part.pattern.id} in ${colourName(part.pattern.color, template)}`
        : part.print
          ? printDescription(part.print, template)
          : null,
    })).concat(
      // Custom areas the customer drew: their shape is on the design preview.
      (spec.data.zones ?? []).map((zone, i) => ({
        region: `Custom area ${i + 1} (${zone.side}, shape on the preview)`,
        color: colourName(zone.color, template),
        pattern: zone.pattern ? `${PATTERNS.find((p) => p.id === zone.pattern?.id)?.label ?? zone.pattern.id} in ${colourName(zone.pattern.color, template)}` : null,
      })),
    ),
    // The fabric first (the garment's own when the design didn't choose one), then the template's style
    // groups when it's still readable, else whatever the design recorded.
    styleOptions: [
      ...(fabric ? [{ group: "Fabric", option: MATERIALS[fabric].label }] : []),
      ...(template ? templateStyleGroups(template) : STYLE_GROUP_IDS.filter((g) => spec.data.styleOptions[g] !== undefined)).map((group) => ({
        group: STYLE_GROUP_LABEL[group],
        option: (template ? styleOptionsFor(template, group) : []).find((o) => o.id === spec.data.styleOptions[group])?.label ?? spec.data.styleOptions[group] ?? "",
      })),
    ],
    layers: spec.data.layers.map((layer) => ({
      area: areaLabel(layer.areaId),
      // Embroidered and sequinned items say so first; their artwork is in the area's placement file.
      description:
        (layer.finish ? `${FINISH_LABEL[layer.finish]} (see placement file): ` : "") +
        (layer.kind === "text"
          ? `Text "${layer.text.content}" - ${FONTS.find((f) => f.id === layer.text.fontId)?.label ?? layer.text.fontId}, ${colourName(layer.text.color, template)}`
          : layer.kind === "decoration"
            ? decorationDescription(layer.decoration, (hex) => colourName(hex, template))
            : imageDescription(layer, cutouts.get(layer.image.assetKey) ?? null, template?.placementAreas.find((a) => a.id === layer.areaId) ?? null)),
    })),
  };
}

/** The blueprint as spec-sheet rows: style, then each measurement. */
export function blueprintRows(blueprint: Blueprint): { label: string; value: string }[] {
  return [
    { label: "Cut and fit", value: `${AUDIENCES[blueprint.cut].label}'s, ${blueprint.fit}` },
    { label: "Style", value: `${blueprint.neckline} neck, ${blueprint.sleeves} sleeves, ${blueprint.hem} hem` },
    ...MEASUREMENT_KEYS.map((key) => ({ label: MEASUREMENT_INFO[key].label, value: `${blueprint.measurements[key]} cm` })),
  ];
}

/** "Left sleeve piece: " for a print file of a blueprint T-shirt's area (its finish files too), else "". */
function pieceOfFile(areaId: string): string {
  const piece = Object.entries(AREA_PIECE).find(([area]) => areaId === area || areaId === `${area}-embroidery` || areaId === `${area}-sequins`)?.[1];
  return piece ? `${PIECE_LABEL[piece]} piece: ` : "";
}

const PIECE_LABEL: Record<PieceId, string> = { front: "Front", back: "Back", "left-sleeve": "Left sleeve", "right-sleeve": "Right sleeve", neckband: "Neckband" };

/**
 * An image layer for production: the customer's image, or a decoration cut out of one of our dresses
 * (named, so the team can look at the original). A cut-out too coarse for its printed size is a
 * reference to recreate (e.g. embroider), not a file to print.
 */
export function imageDescription(
  layer: { w: number; h: number; image: { mirror?: boolean; repeat?: DecorationRepeat } },
  cutout: { productName: string; width: number; height: number } | null,
  area: { widthCm: number; heightCm: number } | null,
): string {
  const { mirror, repeat } = layer.image;
  const parts = [cutout ? `Decoration taken from "${cutout.productName}"` : "Customer image"];
  if (repeat) parts.push(`× ${repeat.count} border${Math.abs(repeat.curve) >= 0.05 ? (repeat.curve > 0 ? ", curved down" : ", curved up") : ""}`);
  if (mirror) parts.push("mirrored");
  if (cutout && area) {
    const motifCm = repeat ? borderMotifSize(layer.h * area.heightCm, repeat.curve) : null;
    const dpi = printDpi(cutout, motifCm ? { width: motifCm, height: motifCm } : { width: layer.w * area.widthCm, height: layer.h * area.heightCm });
    parts.push(dpi < PRINTABLE_DPI ? `reference only (${dpi} dpi): recreate it from the original dress, don't print` : "see print file");
  } else {
    parts.push("see print file");
  }
  return parts.join(", ");
}

/** e.g. "Flower × 12 border, curved down, Gold with Ivory centre detail, outline, mirrored". */
export function decorationDescription(
  decoration: { id: DecorationId; color: string; detail?: string; style?: "filled" | "outline"; repeat?: { count: number; curve: number }; mirror?: boolean },
  colour: (hex: string) => string,
): string {
  const label = DECORATIONS.find((d) => d.id === decoration.id)?.label ?? decoration.id;
  const parts = [decoration.repeat ? `${label} × ${decoration.repeat.count} border` : `${label} decoration`];
  if (decoration.repeat && Math.abs(decoration.repeat.curve) >= 0.05) parts.push(decoration.repeat.curve > 0 ? "curved down" : "curved up");
  parts.push(decoration.detail ? `${colour(decoration.color)} with ${colour(decoration.detail)} detail` : colour(decoration.color));
  if (decoration.style === "outline") parts.push("outline");
  if (decoration.mirror) parts.push("mirrored");
  return parts.join(", ");
}
