// The kinds of garment ClothSeeker makes to order, and the style choices each one offers.
// Pure data, safe for client and server. A customization template names its garment type; its style
// options must cover exactly that type's groups (types/template.ts checks this).

export const STYLE_GROUP_IDS = ["neckline", "collar", "sleeveLength", "dressLength", "length", "fit", "hem"] as const;
export type StyleGroup = (typeof STYLE_GROUP_IDS)[number];

export const STYLE_GROUP_LABEL: Record<StyleGroup, string> = {
  neckline: "Neckline",
  collar: "Collar",
  sleeveLength: "Sleeves",
  dressLength: "Length",
  length: "Length",
  fit: "Fit",
  hem: "Hem",
};

/**
 * How much a group changes a garment's look. When no picture shows a customer's exact choices, the
 * closest one is shown (lib/design/garment-variant.ts): length shows most, then sleeves and fit.
 */
export const STYLE_GROUP_WEIGHT: Record<StyleGroup, number> = { dressLength: 4, length: 4, sleeveLength: 2, fit: 2, neckline: 1, collar: 1, hem: 1 };

export const GARMENT_TYPE_IDS = ["dress", "shirt", "panjabi", "tshirt"] as const;
export type GarmentType = (typeof GARMENT_TYPE_IDS)[number];

export type GarmentTypeInfo = {
  label: string;
  /** Lower-case name used in sentences ("Customize this shirt"). */
  noun: string;
  /** Who it's for, for shop navigation; the first is its main section (breadcrumbs, size chart). */
  audiences: readonly [Audience, ...Audience[]];
  /**
   * Made only from the customer's blueprint (fit, style and measurements; lib/blueprint): never sold
   * ready-made or listed in the shop's grids. The shop sections link to its blueprint form instead.
   */
  blueprint?: true;
  groups: readonly StyleGroup[];
  /** The garment category try-on models expect (OOTDiffusion's names). */
  tryOnCategory: "Dress" | "Upper-body";
  /** How far down it covers the body, for the local try-on's mask (lib/tryon/mask.ts). */
  tryOnReach: "hips" | "knees" | "ankles";
};

export const GARMENT_TYPES: Record<GarmentType, GarmentTypeInfo> = {
  dress: { label: "Dress", noun: "dress", audiences: ["women"], groups: ["neckline", "sleeveLength", "dressLength"], tryOnCategory: "Dress", tryOnReach: "ankles" },
  shirt: { label: "Shirt", noun: "shirt", audiences: ["men"], groups: ["collar", "sleeveLength", "fit"], tryOnCategory: "Upper-body", tryOnReach: "hips" },
  // A panjabi is worn over trousers, so try-on treats it as a (long) top.
  panjabi: { label: "Panjabi", noun: "panjabi", audiences: ["men"], groups: ["collar", "sleeveLength", "length"], tryOnCategory: "Upper-body", tryOnReach: "knees" },
  // Made to measure from a blueprint form (app/(shop)/design/tshirt), in a men's or a women's cut.
  tshirt: { label: "T-shirt", noun: "T-shirt", audiences: ["men", "women"], groups: ["fit", "neckline", "sleeveLength", "hem"], tryOnCategory: "Upper-body", tryOnReach: "hips", blueprint: true },
};

export function styleGroupsOf(type: GarmentType): readonly StyleGroup[] {
  return GARMENT_TYPES[type].groups;
}

export const AUDIENCE_IDS = ["women", "men"] as const;
export type Audience = (typeof AUDIENCE_IDS)[number];

/** Shop sections: a menu label, a heading, and what to call their products. */
export const AUDIENCES: Record<Audience, { label: string; heading: string; plural: string }> = {
  women: { label: "Women", heading: "Women's dresses", plural: "dresses" },
  men: { label: "Men", heading: "Men's shirts & panjabis", plural: "items" },
};

/** A garment type's main shop section. */
export function primaryAudience(type: GarmentType): Audience {
  return GARMENT_TYPES[type].audiences[0];
}

/** Every garment type a shop section offers, blueprint ones included. */
export function garmentTypesFor(audience: Audience): GarmentType[] {
  return GARMENT_TYPE_IDS.filter((type) => GARMENT_TYPES[type].audiences.includes(audience));
}

/** Garment types made only from a blueprint (never listed or sold ready-made). */
export const BLUEPRINT_TYPES: readonly GarmentType[] = GARMENT_TYPE_IDS.filter((type) => GARMENT_TYPES[type].blueprint === true);

export function isBlueprintType(type: GarmentType): boolean {
  return GARMENT_TYPES[type].blueprint === true;
}

/** The garment types a shop section lists in its product grid (blueprint types have their own entry). */
export function listedGarmentTypesFor(audience: Audience): GarmentType[] {
  return garmentTypesFor(audience).filter((type) => !isBlueprintType(type));
}
