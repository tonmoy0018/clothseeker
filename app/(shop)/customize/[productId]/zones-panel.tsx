"use client";

import { PenLine, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PATTERNS, patternSvg } from "@/lib/catalog/patterns";
import { formatBDT } from "@/lib/money";
import { cn } from "@/lib/utils";
import { MAX_ZONES, type DesignZone } from "@/types/design-spec";
import type { TemplateConfig } from "@/types/template";

import { Swatch, Tile } from "./editor-ui";

// Custom areas (Fabric tab): draw any shape on the garment and give it its own colour or pattern.
// Drawing and reshaping happen on the preview (zone-overlay.tsx); this lists the areas and colours them.

export function ZonesPanel(props: {
  config: TemplateConfig;
  zones: readonly DesignZone[];
  side: "front" | "back";
  noun: string;
  selectedId: string | null;
  drawing: boolean;
  onDraw: (on: boolean) => void;
  onSelect: (id: string | null) => void;
  onChange: (id: string, patch: (zone: DesignZone) => DesignZone) => void;
  onDelete: (id: string) => void;
}) {
  const { config, zones } = props;
  const selected = zones.find((z) => z.id === props.selectedId) ?? null;
  const patterns = PATTERNS.filter((p) => config.allowedPatterns.includes(p.id));
  const price = formatBDT(config.addOns.patternMinor);
  const full = zones.length >= MAX_ZONES;

  return (
    <section className="flex flex-col gap-3 border-t pt-4" aria-labelledby="zones-heading" data-testid="zones-panel">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="zones-heading" className="text-sm font-medium">
          Custom areas
        </h3>
        {config.addOns.patternMinor > 0 && <span className="text-xs text-muted-foreground">+{price} per area</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        Draw around any part of the {props.noun}, in any shape, and make just that part a different colour or pattern. Drag a drawn area to move it, or its corners to
        reshape it.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {props.drawing ? (
          <>
            <span className="text-sm font-medium" role="status">
              Drag around an area on the {props.side} of the {props.noun}…
            </span>
            <Button variant="outline" size="sm" onClick={() => props.onDraw(false)}>
              <X className="size-4" />
              Cancel
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => props.onDraw(true)} disabled={full} data-testid="draw-zone">
            <PenLine className="size-4" />
            Draw an area
          </Button>
        )}
        {full && <span className="text-xs text-muted-foreground">You can draw up to {MAX_ZONES} areas.</span>}
      </div>

      {zones.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Custom areas">
          {zones.map((zone, index) => (
            <button
              key={zone.id}
              type="button"
              aria-pressed={zone.id === props.selectedId}
              onClick={() => props.onSelect(zone.id === props.selectedId ? null : zone.id)}
              className={cn(
                "flex h-8 items-center gap-2 rounded-full border border-input bg-card px-3 text-sm font-medium transition-colors",
                zone.id === props.selectedId ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40",
              )}
            >
              <span className="size-3.5 rounded-full border border-black/20" style={{ backgroundColor: zone.color }} />
              Area {index + 1}
              {zone.side === "back" && <span className="text-xs opacity-75">(back)</span>}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-3" data-testid="zone-controls">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Colour</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Area colour">
              {config.allowedColors.map((c) => (
                <Swatch key={c.name} small label={c.name} color={c.hex} selected={selected.color === c.hex.toLowerCase()} onClick={() => props.onChange(selected.id, (z) => ({ ...z, color: c.hex.toLowerCase() }))} />
              ))}
            </div>
          </div>

          {patterns.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between gap-2 text-sm font-medium">
                Pattern
                {config.addOns.patternMinor > 0 && <span className="text-xs font-normal text-muted-foreground">+{price}</span>}
              </span>
              <div className="grid grid-cols-4 gap-2" role="group" aria-label="Area pattern">
                <Tile
                  label="None"
                  ariaLabel="No pattern"
                  selected={!selected.pattern}
                  onClick={() =>
                    props.onChange(selected.id, (z) => {
                      const { pattern: _old, ...rest } = z;
                      return rest;
                    })
                  }
                >
                  <span className="text-xs text-muted-foreground">—</span>
                </Tile>
                {patterns.map((p) => {
                  const ink = selected.pattern?.color ?? contrasting(config, selected.color);
                  const svg = patternSvg(p.id, ink, selected.color, 80, 80, 12);
                  return (
                    <Tile key={p.id} label={p.label} ariaLabel={`${p.label} pattern`} selected={selected.pattern?.id === p.id} onClick={() => props.onChange(selected.id, (z) => ({ ...z, pattern: { id: p.id, color: ink } }))}>
                      <span className="absolute inset-0" style={{ backgroundImage: `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`, backgroundSize: "cover" }} />
                    </Tile>
                  );
                })}
              </div>
              {selected.pattern && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Area pattern colour">
                  {config.allowedColors.map((c) => (
                    <Swatch
                      key={c.name}
                      small
                      label={`Pattern ${c.name}`}
                      color={c.hex}
                      selected={selected.pattern?.color === c.hex.toLowerCase()}
                      onClick={() => props.onChange(selected.id, (z) => (z.pattern ? { ...z, pattern: { ...z.pattern, color: c.hex.toLowerCase() } } : z))}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <Button variant="outline" size="sm" className="self-start" onClick={() => props.onDelete(selected.id)}>
            <Trash2 className="size-4" />
            Remove this area
          </Button>
        </div>
      )}
    </section>
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** The allowed colour that stands out most against `hex` (a pattern's starting ink). */
export function contrasting(config: TemplateConfig, hex: string): string {
  const colors = config.allowedColors.map((c) => c.hex.toLowerCase());
  return [...colors].sort((a, b) => Math.abs(luminance(b) - luminance(hex)) - Math.abs(luminance(a) - luminance(hex)))[0] ?? "#1b1b1b";
}
