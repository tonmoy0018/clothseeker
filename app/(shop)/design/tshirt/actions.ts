"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { getPrisma } from "@/lib/db";
import { DesignError, saveBlueprintDesign } from "@/lib/design/service";
import type { DesignIssue } from "@/lib/design/validate";
import { getStorage } from "@/lib/storage/supabase";

// Arguments come from our blueprint form but are untrusted: the design service re-parses and re-checks
// the blueprint, builds the design from it, and revalidates and prices that against the live template.

export type BlueprintActionResult =
  | { status: "ok"; designId: string; productId: string }
  | { status: "signin" }
  | { status: "error"; message: string; issues: DesignIssue[] };

export async function saveBlueprintAction(designId: unknown, blueprint: unknown): Promise<BlueprintActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { status: "signin" };
  }
  if (user.role !== "CUSTOMER") {
    return { status: "error", message: "Admin accounts can't save designs. Sign in as a customer.", issues: [] };
  }
  try {
    const saved = await saveBlueprintDesign(getPrisma(), getStorage(), user, { designId, blueprint });
    revalidatePath("/account/designs");
    return { status: "ok", designId: saved.designId, productId: saved.productId };
  } catch (error) {
    if (error instanceof DesignError) {
      return { status: "error", message: error.message, issues: [...error.issues] };
    }
    throw error;
  }
}
