import { randomUUID } from "node:crypto";

import { GARMENT_TYPES, type GarmentType } from "@/lib/catalog/garment-types";
import { garmentPicture } from "@/lib/design/garment-variant";
import { lengthAtSizeMCm } from "@/lib/blueprint/measurements";
import { garmentLengthCm, gradedLength, hemPlace, widthFactor } from "@/lib/fit/fit";
import { cutOutGarment } from "@/lib/garment-photo/align";
import { SegmentationError } from "@/lib/garment-photo/segment";
import { normalizeForRender } from "@/lib/design/normalize";
import { checkDesign, DesignError } from "@/lib/design/service";
import { ImageValidationError, processImage } from "@/lib/media/process-image";
import { renderFlatGarment, storageAssets } from "@/lib/renderer/render";
import { BUCKETS } from "@/lib/storage/buckets";
import { buildObjectKey } from "@/lib/storage/object-key";
import { productTryOnImageKey } from "@/lib/tryon/garment";
import { tryOnPayloadSchema, type TryOnPayload } from "@/lib/tryon/payload";
import { garmentDescription, stylePhrase } from "@/lib/tryon/describe";
import { designSignature, productSignature } from "@/lib/tryon/rules";
import { styleOptionsFor, templateStyleGroups } from "@/types/template";

import { isUsable, photoProblem } from "@/lib/vision/photo/photo-check";

import { AiJobRejected, AiProviderError } from "../errors";
import { prepareGarment } from "../image-utils";

import { leaseWhere, LostLease, type ClaimedJob } from "./claim";
import type { AiWorkerDeps } from "./run";

// One virtual try-on, run by the worker:
//   photo check (once per photo) → flat garment (cut out of its picture) on a white 3:4 canvas → TryOnProvider
//   → re-encode → one transaction: TryOnResult + job SUCCEEDED (only while holding the lease).

const GARMENT_RENDER_WIDTH = 900;

/**
 * The garment image for the try-on model (on a white 3:4 canvas), the garment alone on a transparent
 * backdrop (`cutout`, for the 3D view), what kind of garment it is, and its length (cm, size M) if known.
 */
export async function garmentImage(
  deps: Pick<AiWorkerDeps, "db" | "storage">,
  job: Pick<ClaimedJob, "customerId">,
  source: TryOnPayload["source"],
  expectedHash: string,
): Promise<{ image: Buffer; cutout: Buffer; type: GarmentType; description: string; lengthCm: number | null }> {
  const { db, storage } = deps;
  if (source.kind === "design") {
    let checked;
    try {
      checked = await checkDesign(db, storage, job.customerId, source.spec);
    } catch (error) {
      if (error instanceof DesignError) {
        throw new AiJobRejected("NOT_AVAILABLE");
      }
      throw error;
    }
    if (designSignature(checked.spec) !== expectedHash) {
      throw new AiJobRejected("INTERNAL");
    }
    const config = checked.context.template.config;
    const picture = garmentPicture(config, "front", checked.spec.styleOptions);
    const maskKeys = config.regions.flatMap((r) => picture.maskFor(r.id) ?? []);
    const flat = await renderFlatGarment(normalizeForRender(checked.spec, config), storageAssets(storage), maskKeys, GARMENT_RENDER_WIDTH);
    // The main colour: the first recoloured part's, by its catalogue name.
    const firstPart = config.regions.map((r) => checked.spec.parts[r.id]).find((p) => p !== undefined);
    const colour = firstPart ? (config.allowedColors.find((c) => c.hex.toLowerCase() === firstPart.color.toLowerCase())?.name ?? null) : null;
    const styles = templateStyleGroups(config).flatMap((group) => {
      const option = styleOptionsFor(config, group).find((o) => o.id === checked.spec.styleOptions[group]);
      return option ? [stylePhrase(group, option.label)] : [];
    });
    const description = garmentDescription({ name: checked.context.template.productName, noun: GARMENT_TYPES[config.garmentType].noun, colour, styles });
    // A blueprint T-shirt is as long as the customer made it.
    const lengthCm = garmentLengthCm(config.garmentType, checked.spec.styleOptions, checked.spec.blueprint ? lengthAtSizeMCm(checked.spec.blueprint) : null);
    return { image: await prepareGarment(flat), cutout: flat, type: config.garmentType, description, lengthCm };
  }
  const imageKey = await productTryOnImageKey(db, source.productId);
  if (!imageKey || productSignature(source.productId, imageKey) !== expectedHash) {
    throw new AiJobRejected("NOT_AVAILABLE");
  }
  const [image, product] = await Promise.all([
    storage.get(BUCKETS.productMedia, imageKey),
    db.product.findUnique({ where: { id: source.productId }, select: { garmentType: true, name: true, description: true, lengthCm: true } }),
  ]);
  if (!image || !product) {
    throw new AiJobRejected("NOT_AVAILABLE");
  }
  const type = product.garmentType;
  const description = garmentDescription({ name: product.name, noun: GARMENT_TYPES[type].noun, details: product.description });
  const lengthCm = garmentLengthCm(type, null, product.lengthCm);
  // Try-on models want the garment alone: cut the dress out of the catalogue photo (mannequin and
  // backdrop removed). If it can't be found, the whole photo is still better than nothing.
  try {
    const cutout = await cutOutGarment(image);
    return { image: await prepareGarment(cutout), cutout, type, description, lengthCm };
  } catch (error) {
    if (!(error instanceof SegmentationError)) throw error;
    return { image: await prepareGarment(image), cutout: image, type, description, lengthCm };
  }
}

export async function runTryOn(deps: AiWorkerDeps, job: ClaimedJob, signal: AbortSignal): Promise<void> {
  const { db, storage, providers } = deps;
  const parsed = tryOnPayloadSchema.safeParse(job.payload);
  if (!parsed.success) {
    throw new AiJobRejected("INTERNAL");
  }
  const input = parsed.data;

  const photo = await db.tryOnPhoto.findFirst({
    where: { id: input.photoId, customerId: job.customerId, deletedAt: null },
    select: { id: true, storageKey: true, checkedAt: true },
  });
  const photoBytes = photo ? await storage.get(BUCKETS.tryonPrivate, photo.storageKey) : null;
  if (!photo || !photoBytes) {
    // Deleted (by the customer or the 24-hour cleanup) while the job waited.
    throw new AiJobRejected("NOT_AVAILABLE");
  }
  const person = { data: photoBytes, mimeType: "image/webp" as const };

  // 1. Photo check, once per photo: one person, facing forward, good light, body visible.
  if (!photo.checkedAt) {
    const check = await providers.photoCheck.checkTryOnPhoto(person, signal);
    if (!isUsable(check)) {
      deps.log?.("ai.tryon_photo_rejected", {
        jobId: job.id,
        onePerson: check.onePerson,
        facingForward: check.facingForward,
        goodLight: check.goodLight,
        bodyVisible: check.bodyVisible,
      });
      throw new AiJobRejected(photoProblem(check));
    }
    await db.tryOnPhoto.update({ where: { id: photo.id }, data: { checkedAt: (deps.now ?? (() => new Date()))() } });
  }

  // 2. The garment as try-on models expect it.
  const garment = await garmentImage(deps, job, input.source, input.garmentHash);
  const { tryOnCategory: category, tryOnReach: reach } = GARMENT_TYPES[garment.type];
  // The chosen size on this person: how much wider or narrower it sits, and where its hem lands.
  const fit = input.fit
    ? {
        width: widthFactor(garment.type, input.fit),
        hemLevel: garment.lengthCm ? hemPlace(input.fit.heightCm, gradedLength(garment.lengthCm, input.fit.size)).level : null,
      }
    : undefined;
  if (signal.aborted) {
    throw new AiProviderError("job aborted", true, "TIMEOUT");
  }

  // 3. Try-on, then treat the returned bytes like any upload.
  const raw = await providers.tryOn.tryOn({ person, garment: { data: garment.image, mimeType: "image/png" }, category, reach, fit, description: garment.description }, signal);
  let image;
  try {
    image = await processImage(raw, "tryOnResult");
  } catch (error) {
    if (error instanceof ImageValidationError) {
      throw new AiProviderError("try-on provider returned an unusable image", true);
    }
    throw error;
  }
  if (signal.aborted) {
    throw new AiProviderError("job aborted", true, "TIMEOUT");
  }

  const resultKey = buildObjectKey(BUCKETS.tryonPrivate, { ownerId: job.customerId, category: "results", extension: image.extension });
  await storage.put(BUCKETS.tryonPrivate, resultKey, image.data, image.contentType);
  try {
    const resultId = randomUUID();
    const now = (deps.now ?? (() => new Date()))();
    await db.$transaction(async (tx) => {
      await tx.tryOnResult.create({
        data: {
          id: resultId,
          customerId: job.customerId,
          photoId: photo.id,
          designId: input.source.kind === "design" ? input.source.designId : null,
          productId: input.source.kind === "product" ? input.source.productId : null,
          garmentHash: input.garmentHash,
          ...(input.fit ? { fit: input.fit } : {}),
          inputHash: job.inputHash,
          resultKey,
          jobId: job.id,
        },
      });
      const finished = await tx.aIJob.updateMany({
        where: leaseWhere(job, deps.workerId),
        data: { status: "SUCCEEDED", result: { resultId }, finishedAt: now, lockedAt: null, lockedBy: null, error: null, errorCode: null },
      });
      if (finished.count !== 1) {
        throw new LostLease();
      }
    });
    deps.log?.("ai.tryon_saved", { jobId: job.id, resultId, provider: providers.tryOn.name });
  } catch (error) {
    await storage.remove(BUCKETS.tryonPrivate, [resultKey]).catch(() => undefined);
    throw error;
  }
}
