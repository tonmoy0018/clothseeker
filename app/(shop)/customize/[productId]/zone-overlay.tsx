"use client";

import { useRef, useState } from "react";

import { MIN_ZONE_AREA, moveZone, polygonArea, zonePathData } from "@/lib/design/zones";
import type { DesignZone, ZonePoint } from "@/types/design-spec";

// Custom areas over the design canvas: drag around a part of the garment to draw one; drag a drawn
// area to move it, or its corner handles to reshape it. Points are fractions of the garment picture,
// the same as the canvas below, so the overlay just has to sit exactly over it.
// Only the shapes take the pointer (outside them, the canvas's items still can be picked), except
// while drawing, when the whole picture does.

type Drag =
  | { kind: "move"; id: string; start: ZonePoint; original: ZonePoint[]; points: ZonePoint[] }
  | { kind: "corner"; id: string; index: number; original: ZonePoint[]; points: ZonePoint[] };

const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function ZoneOverlay(props: {
  width: number;
  height: number;
  zones: readonly DesignZone[];
  selectedId: string | null;
  drawing: boolean;
  onDrawn: (stroke: ZonePoint[]) => void;
  onSelect: (id: string | null) => void;
  onReshape: (id: string, points: ZonePoint[]) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [stroke, setStroke] = useState<ZonePoint[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { width, height } = props;

  const pointAt = (e: React.PointerEvent): ZonePoint => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return [0, 0];
    return [clamp01((e.clientX - box.left) / box.width), clamp01((e.clientY - box.top) / box.height)];
  };

  function startDrag(e: React.PointerEvent<SVGElement>, next: Drag) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    props.onSelect(next.id);
    setDrag(next);
  }

  function moveDrag(e: React.PointerEvent) {
    if (!drag) return;
    const at = pointAt(e);
    if (drag.kind === "move") {
      setDrag({ ...drag, points: moveZone(drag.original, at[0] - drag.start[0], at[1] - drag.start[1]) });
    } else {
      setDrag({ ...drag, points: drag.original.map((p, i): ZonePoint => (i === drag.index ? [r4(at[0]), r4(at[1])] : p)) });
    }
  }

  function endDrag() {
    if (!drag) return;
    const changed = drag.points.some((p, i) => p[0] !== drag.original[i]?.[0] || p[1] !== drag.original[i]?.[1]);
    // A corner pulled until the shape is a sliver snaps back.
    if (changed && polygonArea(drag.points) >= MIN_ZONE_AREA) props.onReshape(drag.id, drag.points);
    setDrag(null);
  }

  const shown = props.zones.map((zone) => (drag?.id === zone.id ? { ...zone, points: drag.points } : zone));
  const selected = shown.find((z) => z.id === props.selectedId) ?? null;
  const handle = Math.max(7, Math.round(width / 60));

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="absolute top-0 left-0 touch-none"
      style={{ pointerEvents: "none" }}
      data-testid="zone-overlay"
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={() => setDrag(null)}
    >
      {shown.map((zone, index) => {
        const d = zonePathData(zone.points, width, height);
        const isSelected = zone.id === props.selectedId;
        return (
          <g key={zone.id}>
            <path
              d={d}
              role="button"
              aria-label={`Custom area ${index + 1}${isSelected ? " (selected): drag to move" : ""}`}
              fill={isSelected ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.06)"}
              stroke="rgba(0,0,0,0.55)"
              strokeWidth={isSelected ? 3 : 2}
              style={{ pointerEvents: props.drawing ? "none" : "auto", cursor: isSelected ? "move" : "pointer" }}
              onPointerDown={(e) => startDrag(e, { kind: "move", id: zone.id, start: pointAt(e), original: zone.points, points: zone.points })}
            />
            <path d={d} fill="none" stroke="#ffffff" strokeWidth={isSelected ? 1.5 : 1} strokeDasharray="6 4" style={{ pointerEvents: "none" }} />
          </g>
        );
      })}

      {selected &&
        !props.drawing &&
        selected.points.map(([x, y], index) => (
          <rect
            key={index}
            x={x * width - handle / 2}
            y={y * height - handle / 2}
            width={handle}
            height={handle}
            rx={2}
            fill="#ffffff"
            stroke="#1b1b1b"
            strokeWidth={1.5}
            style={{ pointerEvents: "auto", cursor: "grab" }}
            aria-label={`Corner ${index + 1}: drag to reshape`}
            onPointerDown={(e) => startDrag(e, { kind: "corner", id: selected.id, index, original: selected.points, points: selected.points })}
          />
        ))}

      {props.drawing && (
        <>
          <rect
            width={width}
            height={height}
            fill="rgba(0,0,0,0.04)"
            style={{ pointerEvents: "auto", cursor: "crosshair" }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setStroke([pointAt(e)]);
            }}
            onPointerMove={(e) => {
              if (!stroke) return;
              const at = pointAt(e);
              const last = stroke.at(-1);
              if (!last || Math.hypot(at[0] - last[0], at[1] - last[1]) > 0.003) setStroke([...stroke, at]);
            }}
            onPointerUp={() => {
              if (stroke) props.onDrawn(stroke);
              setStroke(null);
            }}
            onPointerCancel={() => setStroke(null)}
          />
          {stroke && stroke.length > 1 && (
            <>
              <path d={zonePathData(stroke, width, height)} fill="rgba(255,255,255,0.2)" stroke="rgba(0,0,0,0.6)" strokeWidth={3} style={{ pointerEvents: "none" }} />
              <path d={zonePathData(stroke, width, height)} fill="none" stroke="#ffffff" strokeWidth={1.5} strokeDasharray="6 4" style={{ pointerEvents: "none" }} />
            </>
          )}
        </>
      )}
    </svg>
  );
}
