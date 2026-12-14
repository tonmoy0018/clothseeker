import { dimensionLine, type Dimension, type OutlineView, type TshirtOutline } from "@/lib/blueprint/outline";
import { pathToSvg } from "@/lib/blueprint/svg";
import { cn } from "@/lib/utils";
import type { MeasurementKey } from "@/types/blueprint";

// The blueprint's technical drawing, front and back, from tshirtOutline (cm units in the SVG). Plain for
// the live preview and the fit tiles; `labelled` adds the measurement lines for the check step.

const SHORT_LABEL: Record<MeasurementKey, string> = {
  chestCm: "Chest",
  lengthCm: "Length",
  shoulderCm: "Shoulder",
  sleeveCm: "Sleeve",
  neckCm: "Neck",
  hemCm: "Hem",
};

/** Chest and hem are measured all the way round; the drawing shows their flat width. */
const AROUND: ReadonlySet<MeasurementKey> = new Set(["chestCm", "hemCm"]);

const PAD_CM = 4;

function DimensionLabel({ dimension, flagged }: { dimension: Dimension; flagged: boolean }) {
  const line = dimensionLine(dimension);
  const dx = line.to.x - line.from.x;
  const dy = line.to.y - line.from.y;
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  // Keep the words upright.
  if (angle > 90) angle -= 180;
  if (angle < -90) angle += 180;
  const mid = { x: (line.from.x + line.to.x) / 2, y: (line.from.y + line.to.y) / 2 };
  const text = `${SHORT_LABEL[dimension.key]} ${dimension.valueCm} cm${AROUND.has(dimension.key) ? " around" : ""}`;
  const tone = flagged ? "stroke-destructive fill-destructive" : "stroke-primary fill-primary";
  return (
    <g className={tone} data-dimension={dimension.key}>
      <line x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} strokeWidth={0.18} />
      <circle cx={line.from.x} cy={line.from.y} r={0.45} strokeWidth={0} />
      <circle cx={line.to.x} cy={line.to.y} r={0.45} strokeWidth={0} />
      <text x={mid.x} y={mid.y} transform={`rotate(${angle} ${mid.x} ${mid.y}) translate(0 -1)`} textAnchor="middle" fontSize={2.3} strokeWidth={0} className="font-sans">
        {text}
      </text>
    </g>
  );
}

function View({ view, outline, side, dimensions, flagged, captioned }: { view: OutlineView; outline: TshirtOutline; side: "front" | "back"; dimensions: readonly Dimension[]; flagged: ReadonlySet<MeasurementKey>; captioned: boolean }) {
  const { minX, minY, maxX, maxY } = outline.bounds;
  const viewBox = `${minX - PAD_CM} ${minY - PAD_CM} ${maxX - minX + 2 * PAD_CM} ${maxY - minY + 2 * PAD_CM}`;
  return (
    <figure className="flex min-w-0 flex-1 flex-col items-center gap-1">
      <svg viewBox={viewBox} className="h-auto w-full" role="img" aria-label={`T-shirt ${side}`}>
        <g className="fill-card stroke-foreground" strokeWidth={0.28} strokeLinejoin="round">
          {view.sleeves.map((sleeve, i) => (
            <path key={i} d={pathToSvg(sleeve)} />
          ))}
          <path d={pathToSvg(view.body)} />
        </g>
        <g className="fill-none stroke-foreground" strokeWidth={0.16}>
          <path d={pathToSvg(view.neckband)} />
          {view.stitches.map((stitch, i) => (
            <path key={i} d={pathToSvg(stitch)} strokeDasharray="0.7 0.5" />
          ))}
        </g>
        {dimensions.map((d) => (
          <DimensionLabel key={d.key} dimension={d} flagged={flagged.has(d.key)} />
        ))}
      </svg>
      {captioned && <figcaption className="text-xs text-muted-foreground">{side === "front" ? "Front" : "Back"}</figcaption>}
    </figure>
  );
}

export function TshirtDrawing({
  outline,
  labelled = false,
  flagged = new Set<MeasurementKey>(),
  views = ["front", "back"],
  className,
}: {
  outline: TshirtOutline;
  labelled?: boolean;
  flagged?: ReadonlySet<MeasurementKey>;
  views?: readonly ("front" | "back")[];
  className?: string;
}) {
  return (
    <div className={cn("flex gap-3", className)}>
      {views.map((side) => (
        <View key={side} side={side} view={outline[side]} outline={outline} dimensions={labelled ? outline.dimensions.filter((d) => d.view === side) : []} flagged={flagged} captioned={views.length > 1} />
      ))}
    </div>
  );
}
