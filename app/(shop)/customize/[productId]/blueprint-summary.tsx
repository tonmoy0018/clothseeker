import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { blueprintStyleOptions } from "@/lib/blueprint/blueprint";
import { MEASUREMENT_INFO } from "@/lib/blueprint/limits";
import { AUDIENCES, STYLE_GROUP_LABEL } from "@/lib/catalog/garment-types";
import { MEASUREMENT_KEYS, type Blueprint } from "@/types/blueprint";
import { styleOptionsFor, templateStyleGroups, type TemplateConfig } from "@/types/template";

/** Where a blueprint design's fit, style, size and measurements are changed. */
export function blueprintFormHref(blueprint: Blueprint, designId: string | null): string {
  return designId ? `/design/tshirt?design=${designId}` : `/design/tshirt?for=${blueprint.cut}`;
}

/**
 * The style tab of a made-to-measure garment: its blueprint's choices and measurements, read-only here
 * (the blueprint form changes them, so the drawing and the pattern stay in step).
 */
export function BlueprintSummary({ blueprint, config, designId }: { blueprint: Blueprint; config: TemplateConfig; designId: string | null }) {
  const style = blueprintStyleOptions(blueprint);
  return (
    <div className="flex flex-col gap-4" data-testid="blueprint-summary">
      <p className="text-sm text-muted-foreground">
        Made to your measurements ({AUDIENCES[blueprint.cut].label.toLowerCase()}&apos;s cut, size {blueprint.size}). Change the fit, style or
        measurements in your blueprint{designId ? "" : " (save your design first to keep your colours and items)"}.
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {templateStyleGroups(config).map((group) => (
          <div key={group} className="flex flex-col">
            <dt className="text-muted-foreground">{STYLE_GROUP_LABEL[group]}</dt>
            <dd className="font-medium">{styleOptionsFor(config, group).find((o) => o.id === style[group])?.label ?? style[group]}</dd>
          </div>
        ))}
        {MEASUREMENT_KEYS.map((key) => (
          <div key={key} className="flex flex-col">
            <dt className="text-muted-foreground">{MEASUREMENT_INFO[key].label}</dt>
            <dd className="font-medium tabular-nums">{blueprint.measurements[key]} cm</dd>
          </div>
        ))}
      </dl>
      <Link href={blueprintFormHref(blueprint, designId)} className={buttonVariants({ variant: "outline", className: "self-start" })}>
        Edit blueprint
      </Link>
    </div>
  );
}
