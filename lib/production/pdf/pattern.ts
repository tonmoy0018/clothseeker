import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";

import { AUDIENCES } from "@/lib/catalog/garment-types";
import { MEASUREMENT_INFO } from "@/lib/blueprint/limits";
import {
  A4_CM,
  areaPlacements,
  CHECK_SQUARE_CM,
  HEM_ALLOWANCE_CM,
  itemCorners,
  layoutPattern,
  NECKBAND_RATIO,
  onPiece,
  patternTiles,
  polylineLength,
  SEAM_ALLOWANCE_CM,
  TILE_CM,
  TITLE_BLOCK_CM,
  tshirtPattern,
  type AreaPlacement,
  type PatternLayout,
  type PatternPiece,
  type PieceId,
  type SeamId,
  type Tile,
} from "@/lib/blueprint/pattern";
import type { Point } from "@/lib/blueprint/outline";
import { MEASUREMENT_KEYS, type Blueprint } from "@/types/blueprint";
import type { PlacementArea } from "@/types/template";

import { pdfSafe } from "./text";

// A blueprint T-shirt's sewing pattern (lib/blueprint/pattern.ts) as a true-scale PDF: a cover (the
// blueprint, the pieces, how to print and join the pages, a check square), the layout tiled on A4 pages,
// the whole layout on one page, then a placement page per piece and finish with the print files at true
// size. Standard fonts and pdfSafe() only. Like the spec sheet it carries no customer contact data.

export type PatternFinish = "print" | "embroidery" | "sequins";

export type PatternPdfData = {
  orderNumber: string;
  itemId: string;
  productName: string;
  blueprint: Blueprint;
  /** The blueprint's own print areas (lib/blueprint/template.ts), with the template's labels. */
  areas: readonly PlacementArea[];
  /** The design's items, to outline where they go. */
  items: readonly { areaId: string; x: number; y: number; w: number; h: number; rotation: number; label: string; finish: PatternFinish }[];
  /** The order's print files for the print areas, as PNG (downscaled is fine: they're placed at their true size). */
  placementFiles: readonly { areaId: string; finish: PatternFinish; label: string; png: Buffer }[];
};

const PT_PER_CM = 72 / 2.54;
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.45, 0.45, 0.45);
const ACCENT = rgb(0.71, 0.33, 0.2);

const SEAM_LABEL: Record<SeamId, string> = {
  neckline: "Neckline (neckband)",
  "shoulder-left": "Shoulder",
  "shoulder-right": "Shoulder",
  "armhole-left": "Armhole (left sleeve)",
  "armhole-right": "Armhole (right sleeve)",
  "side-left": "Side seam",
  "side-right": "Side seam",
  hem: "Hem (turn up 2.5 cm)",
  "cap-front": "Cap: front armhole",
  "cap-back": "Cap: back armhole",
  "underarm-front": "Underarm seam",
  "underarm-back": "Underarm seam",
  cuff: "Cuff (turn up 2.5 cm)",
  "band-edge-top": "To neckline",
  "band-edge-bottom": "To neckline",
  "band-end-left": "Join ends",
  "band-end-right": "Join ends",
};

type Fonts = { regular: PDFFont; bold: PDFFont };

/** Draws in cm on a page: (x, y) measured from the page's top-left corner, after shifting by (dx, dy). */
class Sheet {
  constructor(
    private readonly page: PDFPage,
    private readonly fonts: Fonts,
    private readonly dx: number,
    private readonly dy: number,
  ) {}

  private get heightPt(): number {
    return this.page.getHeight();
  }

  private d(points: readonly Point[], close: boolean): string {
    const parts = points.map((p, i) => `${i === 0 ? "M" : "L"}${((p.x + this.dx) * PT_PER_CM).toFixed(2)} ${((p.y + this.dy) * PT_PER_CM).toFixed(2)}`);
    return `${parts.join(" ")}${close ? " Z" : ""}`;
  }

  line(points: readonly Point[], options: { close?: boolean; width: number; color?: RGB; dash?: number[] }) {
    if (points.length < 2) return;
    this.page.drawSvgPath(this.d(points, options.close === true), {
      x: 0,
      y: this.heightPt,
      borderColor: options.color ?? INK,
      borderWidth: options.width,
      ...(options.dash ? { borderDashArray: options.dash } : {}),
    });
  }

  text(value: string, at: Point, size: number, options: { bold?: boolean; color?: RGB; centred?: boolean } = {}) {
    const font = options.bold ? this.fonts.bold : this.fonts.regular;
    const text = pdfSafe(value);
    const width = options.centred ? font.widthOfTextAtSize(text, size) : 0;
    this.page.drawText(text, { x: (at.x + this.dx) * PT_PER_CM - width / 2, y: this.heightPt - (at.y + this.dy) * PT_PER_CM - size / 3, size, font, color: options.color ?? INK });
  }

  /** An image whose top-left corner is at `origin`, its top edge turned `angleDeg` clockwise. */
  image(image: PDFImage, placement: Pick<AreaPlacement, "origin" | "angleDeg" | "widthCm" | "heightCm">) {
    const bottomLeft = onPiece(placement, 0, placement.heightCm);
    this.page.drawImage(image, {
      x: (bottomLeft.x + this.dx) * PT_PER_CM,
      y: this.heightPt - (bottomLeft.y + this.dy) * PT_PER_CM,
      width: placement.widthCm * PT_PER_CM,
      height: placement.heightCm * PT_PER_CM,
      rotate: degrees(-placement.angleDeg),
    });
  }
}

const shift = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy });

function arrow(sheet: Sheet, from: Point, to: Point) {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ux = (to.x - from.x) / len;
  const uy = (to.y - from.y) / len;
  const head = (tip: Point, sign: number) => [
    { x: tip.x - sign * (ux * 1.2) + uy * 0.5, y: tip.y - sign * (uy * 1.2) - ux * 0.5 },
    tip,
    { x: tip.x - sign * (ux * 1.2) - uy * 0.5, y: tip.y - sign * (uy * 1.2) + ux * 0.5 },
  ];
  sheet.line([from, to], { width: 0.8 });
  sheet.line(head(to, 1), { width: 0.8 });
  sheet.line(head(from, -1), { width: 0.8 });
}

function describe(blueprint: Blueprint): string {
  return `${AUDIENCES[blueprint.cut].label}'s ${blueprint.fit}, ${blueprint.neckline} neck, ${blueprint.sleeves} sleeves, ${blueprint.hem} hem, size ${blueprint.size}`;
}

/** One piece, placed on the sheet by (dx, dy): cutting and stitching lines, grain, labels, item outlines. */
function drawPiece(sheet: Sheet, piece: PatternPiece, dx: number, dy: number, data: PatternPdfData, placements: readonly AreaPlacement[]) {
  const at = (p: Point) => shift(p, dx, dy);
  sheet.line(piece.cutLine.map(at), { close: true, width: 1 });
  sheet.line(piece.stitch.map(at), { close: true, width: 0.4, color: MUTED, dash: [4, 3] });
  if (piece.centreLine) sheet.line([at(piece.centreLine.from), at(piece.centreLine.to)], { width: 0.4, color: MUTED, dash: [8, 3, 2, 3] });
  arrow(sheet, at(piece.grain.from), at(piece.grain.to));
  for (const notch of piece.notches) sheet.line([at({ x: notch.x, y: notch.y - 1.2 }), at({ x: notch.x, y: notch.y + 0.6 })], { width: 1 });
  // Each seam named just inside its middle.
  const centre = { x: (piece.box.minX + piece.box.maxX) / 2, y: (piece.box.minY + piece.box.maxY) / 2 };
  for (const edge of piece.edges) {
    const k = Math.floor(edge.points.length / 2);
    const a = edge.points[k - 1];
    const b = edge.points[k];
    if (!a || !b || polylineLength(edge.points) < 6) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const toward = { x: centre.x - mid.x, y: centre.y - mid.y };
    const len = Math.hypot(toward.x, toward.y) || 1;
    sheet.text(SEAM_LABEL[edge.seam], at({ x: mid.x + (toward.x / len) * 1.6, y: mid.y + (toward.y / len) * 1.6 }), 7, { color: MUTED, centred: true });
  }
  // Name and cutting instructions beside the grain line.
  const labelAt = piece.id === "neckband" ? { x: centre.x + 4, y: centre.y - 0.4 } : { x: centre.x, y: piece.grain.from.y + (piece.grain.to.y - piece.grain.from.y) * 0.45 };
  const lines: [string, number, boolean][] =
    piece.id === "neckband"
      ? [[`${piece.name.toUpperCase()} - ${piece.cut}`, 8, true]]
      : [
          [piece.name.toUpperCase(), 14, true],
          [piece.cut, 9, false],
          [describe(data.blueprint), 7, false],
          [`Order ${data.orderNumber}`, 7, false],
        ];
  lines.forEach(([text, size, bold], i) => sheet.text(text, at({ x: labelAt.x + (piece.id === "neckband" ? 0 : 1.2), y: labelAt.y + i * 0.7 }), size, { bold, centred: piece.id === "neckband" }));
  // Where the design's items go (their artwork is on the placement pages).
  for (const item of data.items) {
    const placement = placements.find((p) => p.areaId === item.areaId && p.pieceId === piece.id);
    if (!placement) continue;
    const corners = itemCorners(placement, item);
    sheet.line(corners.map(at), { close: true, width: 0.7, color: ACCENT, dash: [3, 2] });
    const top = corners.reduce((a, b) => (b.y < a.y ? b : a));
    sheet.text(`${item.label}${item.finish === "print" ? "" : ` (${item.finish})`}`, at({ x: top.x, y: top.y - 0.5 }), 6, { color: ACCENT, centred: true });
  }
}

function drawCheckSquare(sheet: Sheet, at: Point) {
  const s = CHECK_SQUARE_CM;
  sheet.line([at, { x: at.x + s, y: at.y }, { x: at.x + s, y: at.y + s }, { x: at.x, y: at.y + s }], { close: true, width: 1 });
  sheet.text(`${s} x ${s} cm`, { x: at.x + s / 2, y: at.y + s / 2 }, 9, { bold: true, centred: true });
  sheet.text("Measure: if this isn't 5 cm, print at 100%", { x: at.x, y: at.y + s + 0.6 }, 6, { color: MUTED });
}

/** The whole layout: title block with the check square, then every piece. */
function drawLayout(sheet: Sheet, layout: PatternLayout, data: PatternPdfData, placements: readonly AreaPlacement[]) {
  const t = layout.titleAt;
  sheet.text("ClothSeeker sewing pattern", { x: t.x, y: t.y + 0.6 }, 14, { bold: true });
  sheet.text(`${data.productName} - order ${data.orderNumber}`, { x: t.x, y: t.y + 1.4 }, 8);
  sheet.text(describe(data.blueprint), { x: t.x, y: t.y + 2 }, 8);
  sheet.text(`Seam allowance ${SEAM_ALLOWANCE_CM} cm included (hems and cuffs ${HEM_ALLOWANCE_CM} cm). Solid line: cut. Dashed: stitch.`, { x: t.x, y: t.y + 2.6 }, 6, { color: MUTED });
  drawCheckSquare(sheet, { x: t.x, y: t.y + 3.0 });
  sheet.line(
    [t, { x: t.x + TITLE_BLOCK_CM.width, y: t.y }, { x: t.x + TITLE_BLOCK_CM.width, y: t.y + TITLE_BLOCK_CM.height }, { x: t.x, y: t.y + TITLE_BLOCK_CM.height }],
    { close: true, width: 0.3, color: MUTED },
  );
  for (const placed of layout.pieces) drawPiece(sheet, placed.piece, placed.dx, placed.dy, data, placements);
}

function drawCover(page: PDFPage, fonts: Fonts, data: PatternPdfData, layout: PatternLayout, tiles: readonly Tile[]) {
  const sheet = new Sheet(page, fonts, 0, 0);
  let y = 2.2;
  const line = (text: string, size = 9, options: { bold?: boolean; color?: RGB; x?: number } = {}) => {
    sheet.text(text, { x: options.x ?? 2, y }, size, options);
    y += size / 18 + 0.25;
  };
  line("ClothSeeker - Sewing pattern", 16, { bold: true });
  line(`${data.productName}   Order ${data.orderNumber}   Item ${data.itemId.slice(0, 8)}`, 9, { color: MUTED });
  y += 0.3;
  line("Blueprint", 11, { bold: true });
  line(describe(data.blueprint));
  for (const key of MEASUREMENT_KEYS) line(`${MEASUREMENT_INFO[key].label}: ${data.blueprint.measurements[key]} cm`, 9, { x: 2.4 });
  y += 0.3;
  line("Pieces", 11, { bold: true });
  for (const placed of layout.pieces) line(`${placed.piece.name}: ${placed.piece.cut}`, 9, { x: 2.4 });
  y += 0.3;
  line("Sewing", 11, { bold: true });
  for (const step of [
    `Seam allowance ${SEAM_ALLOWANCE_CM} cm on every edge, ${HEM_ALLOWANCE_CM} cm on the hem and cuffs (included).`,
    "1. Join front and back at the shoulders.",
    `2. Join the neckband's ends, fold it lengthwise and stretch it onto the neckline (it's ${Math.round(NECKBAND_RATIO * 100)}% of its length).`,
    "3. Set each sleeve: its notch to the shoulder seam, its front cap to the front armhole, its back cap to the back armhole.",
    "4. Sew each side seam and underarm seam in one.",
    "5. Turn up and topstitch the hem and cuffs 2 cm from the edge.",
  ])
    line(step, 8, { x: 2.4 });
  y += 0.3;
  line("Printing", 11, { bold: true });
  line("Print at 100% (actual size, no scaling) and check the square above and on the first page measures 5 cm.", 8, { x: 2.4 });
  line("Trim each page along its frame, lay them out as in the map, and tape them edge to edge.", 8, { x: 2.4 });
  line("The placement pages (after the full-size page) show each piece's artwork at true size.", 8, { x: 2.4 });
  // The check square top right, the page map under it beside the measurements and pieces.
  drawCheckSquare(sheet, { x: A4_CM.width - 2 - CHECK_SQUARE_CM, y: 1.6 });
  const box = { x: 11, y: 8.6, w: A4_CM.width - 13, h: 7 };
  const scale = Math.min(box.w / layout.widthCm, box.h / layout.heightCm);
  const map = (p: Point) => ({ x: box.x + p.x * scale, y: box.y + p.y * scale });
  for (const placed of layout.pieces) sheet.line(placed.piece.cutLine.map((p) => map(shift(p, placed.dx, placed.dy))), { close: true, width: 0.5 });
  for (const tile of tiles) {
    const a = map({ x: tile.x, y: tile.y });
    const b = map({ x: tile.x + TILE_CM.width, y: tile.y + TILE_CM.height });
    sheet.line([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], { close: true, width: 0.3, color: ACCENT });
    sheet.text(tile.label, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 5, { color: ACCENT, centred: true });
  }
  sheet.text(`Page map: ${tiles.length} A4 pages`, { x: box.x, y: box.y - 0.4 }, 8, { bold: true });
  sheet.text("This pattern carries no customer contact details.", { x: 2, y: A4_CM.height - 1 }, 6, { color: MUTED });
}

function drawTile(page: PDFPage, fonts: Fonts, tile: Tile, tiles: readonly Tile[], layout: PatternLayout, data: PatternPdfData, placements: readonly AreaPlacement[]) {
  const margin = (A4_CM.width - TILE_CM.width) / 2;
  drawLayout(new Sheet(page, fonts, margin - tile.x, margin - tile.y), layout, data, placements);
  // White margins over anything past the frame, then the frame and labels.
  const white = rgb(1, 1, 1);
  const w = page.getWidth();
  const h = page.getHeight();
  const m = margin * PT_PER_CM;
  page.drawRectangle({ x: 0, y: 0, width: w, height: m, color: white });
  page.drawRectangle({ x: 0, y: h - m, width: w, height: m, color: white });
  page.drawRectangle({ x: 0, y: 0, width: m, height: h, color: white });
  page.drawRectangle({ x: w - m, y: 0, width: m, height: h, color: white });
  const frame = new Sheet(page, fonts, 0, 0);
  frame.line(
    [
      { x: margin, y: margin },
      { x: margin + TILE_CM.width, y: margin },
      { x: margin + TILE_CM.width, y: margin + TILE_CM.height },
      { x: margin, y: margin + TILE_CM.height },
    ],
    { close: true, width: 0.4, color: ACCENT },
  );
  const label = (row: number, column: number) => tiles.find((t) => t.row === row && t.column === column)?.label;
  frame.text(`Page ${tile.label} - order ${data.orderNumber}`, { x: margin, y: margin / 2 }, 8, { bold: true });
  const above = label(tile.row - 1, tile.column);
  const below = label(tile.row + 1, tile.column);
  const left = label(tile.row, tile.column - 1);
  const right = label(tile.row, tile.column + 1);
  if (above) frame.text(`above: ${above}`, { x: A4_CM.width / 2, y: margin / 2 }, 7, { color: MUTED, centred: true });
  if (below) frame.text(`below: ${below}`, { x: A4_CM.width / 2, y: A4_CM.height - margin / 2 }, 7, { color: MUTED, centred: true });
  if (left) frame.text(`left: ${left}`, { x: 0.15, y: A4_CM.height / 2 }, 6, { color: MUTED });
  if (right) frame.text(`right: ${right}`, { x: A4_CM.width - 1.4, y: A4_CM.height / 2 }, 6, { color: MUTED });
}

const PIECE_NAME: Record<PieceId, string> = { front: "Front", back: "Back", "left-sleeve": "Left sleeve", "right-sleeve": "Right sleeve", neckband: "Neckband" };

export async function buildPatternPdf(data: PatternPdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Sewing pattern ${data.orderNumber}`);
  doc.setProducer("ClothSeeker");
  doc.setCreator("ClothSeeker");
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const pattern = tshirtPattern(data.blueprint);
  const layout = layoutPattern(pattern);
  const tiles = patternTiles(layout);
  const placements = areaPlacements(data.blueprint, data.areas);
  const a4: [number, number] = [A4_CM.width * PT_PER_CM, A4_CM.height * PT_PER_CM];

  drawCover(doc.addPage(a4), fonts, data, layout, tiles);
  for (const tile of tiles) drawTile(doc.addPage(a4), fonts, tile, tiles, layout, data, placements);
  const full = doc.addPage([layout.widthCm * PT_PER_CM, layout.heightCm * PT_PER_CM]);
  drawLayout(new Sheet(full, fonts, 0, 0), layout, data, placements);

  // Placement pages: each piece with artwork, once per finish, the print files at true size.
  for (const piece of pattern.pieces) {
    for (const finish of ["print", "embroidery", "sequins"] as const) {
      const files = data.placementFiles.filter((f) => f.finish === finish && placements.some((p) => p.areaId === f.areaId && p.pieceId === piece.id));
      if (files.length === 0) continue;
      const margin = 3;
      const header = 2.5;
      const width = piece.box.maxX - piece.box.minX + 2 * margin;
      const height = piece.box.maxY - piece.box.minY + 2 * margin + header;
      const page = doc.addPage([width * PT_PER_CM, height * PT_PER_CM]);
      const dx = margin - piece.box.minX;
      const dy = margin + header - piece.box.minY;
      const sheet = new Sheet(page, fonts, 0, 0);
      sheet.text(`${PIECE_NAME[piece.id]} - ${finish} placement, true size - order ${data.orderNumber}`, { x: margin, y: 1.4 }, 12, { bold: true });
      sheet.text(`Lay over the cut ${PIECE_NAME[piece.id].toLowerCase()} matching the outline. Files: ${files.map((f) => f.label).join(", ")}`, { x: margin, y: 2.2 }, 7, { color: MUTED });
      const placed = new Sheet(page, fonts, dx, dy);
      for (const file of files) {
        const placement = placements.find((p) => p.areaId === file.areaId && p.pieceId === piece.id);
        if (!placement) continue;
        placed.image(await doc.embedPng(file.png), placement);
        const corners = [onPiece(placement, 0, 0), onPiece(placement, placement.widthCm, 0), onPiece(placement, placement.widthCm, placement.heightCm), onPiece(placement, 0, placement.heightCm)];
        placed.line(corners, { close: true, width: 0.4, color: ACCENT, dash: [2, 2] });
      }
      placed.line(piece.cutLine, { close: true, width: 1 });
      placed.line(piece.stitch, { close: true, width: 0.4, color: MUTED, dash: [4, 3] });
    }
  }
  return doc.save();
}
