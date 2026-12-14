"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { TshirtDrawing } from "@/components/shop/tshirt-drawing";
import { Input } from "@/components/ui/input";
import { startingBlueprint, type BlueprintChoices } from "@/lib/blueprint/blueprint";
import { blueprintIssues, MEASUREMENT_INFO, measurementLimits } from "@/lib/blueprint/limits";
import { measurementsFor, roundCm } from "@/lib/blueprint/measurements";
import { tshirtOutline } from "@/lib/blueprint/outline";
import { AUDIENCES, type Audience } from "@/lib/catalog/garment-types";
import { styleIcon } from "@/lib/catalog/style-icons";
import type { Size } from "@/lib/generated/prisma/enums";
import { cn } from "@/lib/utils";
import { MEASUREMENT_KEYS, type Blueprint, type MeasurementKey, type TshirtFit, type TshirtHem, type TshirtNeckline, type TshirtSleeves } from "@/types/blueprint";

import { saveBlueprintAction } from "./actions";

// The made-to-measure T-shirt's blueprint form: fit, style, size and measurements, with the technical
// drawing updating on every change. The checks here are the same pure ones the server runs on save
// (lib/blueprint/limits.ts); only the server's count.

export type BlueprintOption<Id extends string> = { id: Id; label: string };
export type BlueprintFormOptions = {
  fit: BlueprintOption<TshirtFit>[];
  neckline: BlueprintOption<TshirtNeckline>[];
  sleeves: BlueprintOption<TshirtSleeves>[];
  hem: BlueprintOption<TshirtHem>[];
};

type Props = {
  cut: Audience;
  options: BlueprintFormOptions;
  sizes: Size[];
  initial: Blueprint | null;
  designId: string | null;
  /** Signed in as a customer (admins can look, not save). */
  canSave: boolean;
};

/** What each measurement's box shows. */
function texts({ measurements: m }: Blueprint): Record<MeasurementKey, string> {
  return { chestCm: String(m.chestCm), lengthCm: String(m.lengthCm), shoulderCm: String(m.shoulderCm), sleeveCm: String(m.sleeveCm), neckCm: String(m.neckCm), hemCm: String(m.hemCm) };
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-5" aria-labelledby={`step-${number}`}>
      <h2 id={`step-${number}`} className="flex items-center gap-3 text-xl font-semibold">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-medium text-primary-foreground">{number}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

type GlyphGroup = "neckline" | "sleeveLength" | "hem";

function Pills<Id extends string>({ label, group, options, value, onChange }: { label: string; group: GlyphGroup; options: readonly BlueprintOption<Id>[]; value: Id; onChange: (id: Id) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={cn(
              "flex items-center gap-2 rounded-full border border-input bg-card py-1.5 pr-4 pl-2 text-sm font-medium transition-colors",
              value === option.id ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40",
            )}
          >
            <StyleGlyph group={group} id={option.id} />
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The design screen's line drawing for a style option, small. */
function StyleGlyph({ group, id }: { group: GlyphGroup; id: string }) {
  const icon = styleIcon(group, id);
  return (
    <svg viewBox="0 0 48 48" className="size-6 shrink-0" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round">
        {icon.paths.map((d, i) => (
          <path key={i} d={d} />
        ))}
        {icon.dashed?.map((d, i) => (
          <path key={`d${i}`} d={d} strokeDasharray="3 2.5" />
        ))}
      </g>
    </svg>
  );
}

export function BlueprintForm({ cut: initialCut, options, sizes, initial, designId: initialDesignId, canSave }: Props) {
  const router = useRouter();
  const first: BlueprintChoices = {
    fit: options.fit[0]?.id ?? "regular",
    neckline: options.neckline[0]?.id ?? "crew",
    sleeves: options.sleeves[0]?.id ?? "short",
    hem: options.hem[0]?.id ?? "straight",
  };
  const start = initial ?? startingBlueprint(initialCut, first, sizes.includes("M") ? "M" : (sizes[0] ?? "M"));
  const [blueprint, setBlueprint] = useState<Blueprint>(start);
  const [inputs, setInputs] = useState<Record<MeasurementKey, string>>(() => texts(start));
  const [note, setNote] = useState<string | null>(null);
  const [designId, setDesignId] = useState<string | null>(initialDesignId);
  const [saved, setSaved] = useState(initialDesignId !== null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const outline = useMemo(() => tshirtOutline(blueprint), [blueprint]);
  const issues = useMemo(() => blueprintIssues(blueprint), [blueprint]);
  const limits = measurementLimits(blueprint);
  const flagged = new Set(issues.map((issue) => issue.field));
  const issueFor = (key: MeasurementKey) => issues.find((issue) => issue.field === key)?.message;

  /** Replaces the blueprint (and the typed values when measurements were refilled). */
  function update(next: Blueprint, refilled: string | null) {
    setBlueprint(next);
    setSaved(false);
    setServerError(null);
    if (refilled !== null) {
      setInputs(texts(next));
      setNote(refilled);
    }
  }

  /** Fit, size or cut: every measurement starts again from the size chart. */
  function refill(change: Partial<Pick<Blueprint, "fit" | "size" | "cut">>) {
    const next = { ...blueprint, ...change };
    const measurements = measurementsFor(next.size, next.fit, next.cut, next.sleeves);
    update({ ...next, measurements }, `Measurements set from the size chart for ${AUDIENCES[next.cut].label.toLowerCase()}'s ${next.size}, ${options.fit.find((f) => f.id === next.fit)?.label.toLowerCase() ?? next.fit} fit.`);
  }

  function chooseSleeves(sleeves: TshirtSleeves) {
    // Only the sleeve length depends on the sleeve style.
    const sleeveCm = measurementsFor(blueprint.size, blueprint.fit, blueprint.cut, sleeves).sleeveCm;
    update({ ...blueprint, sleeves, measurements: { ...blueprint.measurements, sleeveCm } }, `Sleeve length set to ${sleeveCm} cm for ${sleeves.replace("-", " ")} sleeves.`);
  }

  function setMeasurement(key: MeasurementKey, text: string) {
    setInputs((current) => ({ ...current, [key]: text }));
    const value = Number.parseFloat(text);
    update({ ...blueprint, measurements: { ...blueprint.measurements, [key]: Number.isFinite(value) ? roundCm(value) : Number.NaN } }, null);
  }

  function save(thenDesign: boolean) {
    startTransition(async () => {
      const result = await saveBlueprintAction(designId, blueprint);
      if (result.status === "signin") {
        router.push(`/login?next=${encodeURIComponent("/design/tshirt")}`);
        return;
      }
      if (result.status === "error") {
        setServerError(result.issues[0]?.message ?? result.message);
        return;
      }
      setDesignId(result.designId);
      setSaved(true);
      if (thenDesign) {
        router.push(`/customize/${result.productId}?design=${result.designId}`);
      } else {
        router.replace(`/design/tshirt?design=${result.designId}`, { scroll: false });
      }
    });
  }

  const fitTiles = options.fit.map((fit) => ({ ...fit, outline: tshirtOutline({ ...blueprint, fit: fit.id, measurements: measurementsFor(blueprint.size, fit.id, blueprint.cut, blueprint.sleeves) }) }));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start">
      {/* The live drawing: first on a phone, beside the form (and following it) on a wide screen. */}
      <div className="flex flex-col gap-2 rounded-2xl border bg-card p-4 lg:sticky lg:top-20 lg:order-2" data-testid="live-drawing">
        <TshirtDrawing outline={outline} flagged={flagged} />
        <p className="text-center text-xs text-muted-foreground">
          {AUDIENCES[blueprint.cut].label}&apos;s cut · size {blueprint.size} · drawn to scale
        </p>
      </div>

      <div className="flex flex-col gap-5 lg:order-1">
        <Step number={1} title="Fit">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Cut">
            {(["men", "women"] as const).map((cut) => (
              <button
                key={cut}
                type="button"
                aria-pressed={blueprint.cut === cut}
                onClick={() => blueprint.cut !== cut && refill({ cut })}
                className={cn("rounded-full border border-input bg-card px-4 py-1.5 text-sm font-medium transition-colors", blueprint.cut === cut ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40")}
              >
                {AUDIENCES[cut].label}&apos;s cut
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label="Fit">
            {fitTiles.map((fit) => (
              <button
                key={fit.id}
                type="button"
                aria-pressed={blueprint.fit === fit.id}
                onClick={() => blueprint.fit !== fit.id && refill({ fit: fit.id })}
                className={cn("flex flex-col items-center gap-1 rounded-xl border bg-card p-2 text-sm font-medium transition-colors", blueprint.fit === fit.id ? "border-primary ring-1 ring-primary" : "hover:border-foreground/40")}
              >
                <TshirtDrawing outline={fit.outline} views={["front"]} className="pointer-events-none w-full" />
                {fit.label}
              </button>
            ))}
          </div>
        </Step>

        <Step number={2} title="Style">
          <Pills label="Neckline" group="neckline" options={options.neckline} value={blueprint.neckline} onChange={(neckline) => update({ ...blueprint, neckline }, null)} />
          <Pills label="Sleeves" group="sleeveLength" options={options.sleeves} value={blueprint.sleeves} onChange={chooseSleeves} />
          <Pills label="Hem" group="hem" options={options.hem} value={blueprint.hem} onChange={(hem) => update({ ...blueprint, hem }, null)} />
        </Step>

        <Step number={3} title="Size and measurements">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Size</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Size">
              {sizes.map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={blueprint.size === size}
                  onClick={() => blueprint.size !== size && refill({ size })}
                  className={cn("h-9 min-w-11 rounded-full border border-input bg-card px-3 text-sm font-medium transition-colors", blueprint.size === size ? "border-primary bg-primary text-primary-foreground" : "hover:border-foreground/40")}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
          {note && (
            <p className="text-sm text-muted-foreground" role="status">
              {note}
            </p>
          )}
          <div className="flex flex-col gap-5">
            {MEASUREMENT_KEYS.map((key) => {
              const limit = limits[key];
              const value = blueprint.measurements[key];
              const message = issueFor(key);
              const id = `measure-${key}`;
              return (
                <div key={key} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <label htmlFor={id} className="text-sm font-medium">
                      {MEASUREMENT_INFO[key].label}
                    </label>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {limit.min}–{limit.max} cm
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground" id={`${id}-help`}>
                    {MEASUREMENT_INFO[key].help}
                  </p>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={limit.min}
                      max={limit.max}
                      step={0.5}
                      value={Number.isFinite(value) ? Math.min(limit.max, Math.max(limit.min, value)) : limit.min}
                      onChange={(event) => setMeasurement(key, event.target.value)}
                      aria-label={`${MEASUREMENT_INFO[key].label} slider`}
                      className="h-2 min-w-0 flex-1 cursor-pointer accent-primary"
                    />
                    <div className="flex items-center gap-1.5">
                      <Input
                        id={id}
                        type="number"
                        inputMode="decimal"
                        step={0.1}
                        min={limit.min}
                        max={limit.max}
                        value={inputs[key]}
                        onChange={(event) => setMeasurement(key, event.target.value)}
                        onBlur={() => Number.isFinite(value) && setInputs((current) => ({ ...current, [key]: String(value) }))}
                        aria-invalid={message ? true : undefined}
                        aria-describedby={message ? `${id}-error` : `${id}-help`}
                        className="w-20 text-right tabular-nums"
                      />
                      <span className="text-sm text-muted-foreground">cm</span>
                    </div>
                  </div>
                  {message && (
                    <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
                      {message}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <Button type="button" variant="outline" className="self-start" onClick={() => refill({})}>
            Reset to the size chart
          </Button>
        </Step>

        <Step number={4} title="Check">
          <TshirtDrawing outline={outline} labelled flagged={flagged} className="flex-col sm:flex-row" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            {[
              ["Cut", `${AUDIENCES[blueprint.cut].label}'s`],
              ["Fit", options.fit.find((o) => o.id === blueprint.fit)?.label],
              ["Neckline", options.neckline.find((o) => o.id === blueprint.neckline)?.label],
              ["Sleeves", options.sleeves.find((o) => o.id === blueprint.sleeves)?.label],
              ["Hem", options.hem.find((o) => o.id === blueprint.hem)?.label],
              ["Size", blueprint.size],
            ].map(([term, detail]) => (
              <div key={term} className="flex gap-2">
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="font-medium">{detail}</dd>
              </div>
            ))}
          </dl>
          {issues.length > 0 && (
            <p className="text-sm text-destructive" role="alert">
              Fix {issues.length === 1 ? "the measurement" : `the ${issues.length} measurements`} marked above before you continue.
            </p>
          )}
          {serverError && (
            <p className="text-sm text-destructive" role="alert">
              {serverError}
            </p>
          )}
          {!canSave && <p className="text-sm text-muted-foreground">Sign in as a customer to save a design.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => save(true)} disabled={!canSave || pending || issues.length > 0}>
              {pending ? "Saving…" : "Continue to design"}
            </Button>
            <Button type="button" variant="outline" onClick={() => save(false)} disabled={!canSave || pending || issues.length > 0 || saved}>
              {saved ? "Saved" : "Save blueprint"}
            </Button>
          </div>
        </Step>
      </div>
    </div>
  );
}
