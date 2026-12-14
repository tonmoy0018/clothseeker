import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";

import { buttonVariants } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { AUDIENCE_IDS } from "@/lib/catalog/garment-types";
import { getPrisma } from "@/lib/db";
import { getDesignForEdit, loadDesignContext } from "@/lib/design/service";
import { findBlueprintProduct } from "@/lib/shop/catalog";
import { getStorage } from "@/lib/storage/supabase";
import { TSHIRT_FITS, TSHIRT_HEMS, TSHIRT_NECKLINES, TSHIRT_SLEEVES } from "@/types/blueprint";
import { styleOptionsFor, type StyleGroup, type TemplateConfig } from "@/types/template";

import { BlueprintForm, type BlueprintOption } from "./blueprint-form";

export const metadata: Metadata = { title: "Design your own T-shirt — ClothSeeker" };

const searchSchema = z.object({
  for: z.enum(AUDIENCE_IDS).optional().catch(undefined),
  design: z.uuid().optional().catch(undefined),
});

/** The template's options for a group, in its order, limited to the ids the blueprint drawing knows. */
function known<Id extends string>(config: TemplateConfig, group: StyleGroup, ids: readonly Id[]): BlueprintOption<Id>[] {
  return styleOptionsFor(config, group).flatMap((option) => {
    const id = ids.find((known) => known === option.id);
    return id ? [{ id, label: option.label }] : [];
  });
}

export default async function TshirtBlueprintPage({ searchParams }: PageProps<"/design/tshirt">) {
  const search = searchSchema.parse(await searchParams);
  // Signed-out visitors can only browse products; designing needs an account.
  const user = await requireUser(`/design/tshirt${search.for ? `?for=${search.for}` : ""}`);
  const customer = user.role === "CUSTOMER" ? user : null;
  const db = getPrisma();
  const storage = getStorage();
  const productId = await findBlueprintProduct(db);
  const context = productId ? await loadDesignContext(db, storage, productId, { signImages: false, viewerId: customer?.id ?? null }) : null;

  if (!productId || !context) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-8" data-testid="not-customizable">
        <h1 className="text-xl font-semibold">Made-to-measure T-shirts aren&apos;t available right now</h1>
        <p className="text-muted-foreground">Please try again later, or design one of our other garments.</p>
        <Link href="/products" className={buttonVariants({ variant: "outline" })}>
          Browse the shop
        </Link>
      </div>
    );
  }

  // Only the signed-in customer's own blueprint design is ever loaded; anything else starts afresh.
  const saved = customer && search.design ? await getDesignForEdit(db, storage, customer, search.design, productId) : null;
  const initial = saved?.spec.blueprint ?? null;
  const config = context.template.config;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold sm:text-4xl">Design your own T-shirt</h1>
        <p className="max-w-2xl text-muted-foreground">
          Choose the fit and style, then your size: every measurement can be adjusted. The drawing shows your T-shirt to scale, and we sew it
          to these measurements.
        </p>
      </div>
      <BlueprintForm
        cut={initial?.cut ?? search.for ?? "men"}
        options={{
          fit: known(config, "fit", TSHIRT_FITS),
          neckline: known(config, "neckline", TSHIRT_NECKLINES),
          sleeves: known(config, "sleeveLength", TSHIRT_SLEEVES),
          hem: known(config, "hem", TSHIRT_HEMS),
        }}
        sizes={context.availableSizes}
        initial={initial}
        designId={initial && saved ? saved.designId : null}
        canSave={customer !== null}
      />
    </div>
  );
}
