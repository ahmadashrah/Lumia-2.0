import type { Actor } from "@/modules/platform/context";
import { canAccessLibraryFile } from "./library";
import { canAccessFormFile } from "./forms";
import { canAccessCourseFile } from "./training";
import { canAccessCertFile, runSafetyReminders } from "./certifications";
import { canAccessHazardFile } from "./hazards";
import { canAccessProjectSafetyFile, recordPackageDelivery } from "./projects";

/** Public interface of the Safety Hub. Other modules and the platform call only these. */
export { runSafetyReminders, recordPackageDelivery };

/** File access for files attached to Safety Hub records. null = "not a Safety Hub file". */
export async function canAccessSafetyFile(actor: Actor, fileId: string): Promise<boolean | null> {
  let seen = false;
  for (const r of [canAccessLibraryFile, canAccessFormFile, canAccessCourseFile, canAccessCertFile, canAccessHazardFile, canAccessProjectSafetyFile]) {
    const v = await r(actor, fileId);
    if (v === true) return true;
    if (v === false) seen = true;
  }
  return seen ? false : null;
}

/**
 * Future automated handovers (Safety Hub amendment §10). These are documented interfaces only: automatic extraction of
 * tender safety requirements, automatic package generation, automatic project safety setup and award-triggered
 * distribution are NOT implemented. Each needs a separate CEO specification. Switching the related switch ON does
 * nothing: the function below always refuses.
 */
export const AUTOMATED_HANDOVERS = [
  { key: "automation.safety.award_handover", description: "Award-triggered project safety setup and package distribution", status: "NOT_IMPLEMENTED" as const },
  { key: null, description: "Automatic extraction of tender safety requirements", status: "NOT_IMPLEMENTED" as const },
  { key: null, description: "Automatic project safety package generation", status: "NOT_IMPLEMENTED" as const },
];

export async function runAwardSafetyHandover(_input: { companyProjectId: string }): Promise<{ executed: false; reason: string }> {
  void _input;
  return { executed: false, reason: "Not implemented: award-triggered safety handovers require a separate CEO specification." };
}
