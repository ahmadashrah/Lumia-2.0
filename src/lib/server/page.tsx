import "server-only";
import { notFound } from "next/navigation";
import { isAppError } from "@/lib/errors";
import { isModuleEnabled } from "@/modules/platform/switches/service";
import { MODULE_LABEL, type ModuleName } from "@/modules/platform/switches/catalog";
import { Notice } from "@/components/ui";

/** Run a service call for a page: authorization/scope failures become 404 (no information disclosure). */
export async function pageData<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isAppError(e) && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }
}

/** Service call whose failure should be shown inline (e.g. optional panels). */
export async function tryData<T>(fn: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: isAppError(e) ? e.message : "Unavailable" };
  }
}

export async function ModuleGate({ module, children }: { module: ModuleName; children: React.ReactNode }) {
  if (!(await isModuleEnabled(module))) {
    return (
      <div className="mx-auto mt-10 max-w-xl">
        <Notice tone="warn" title={`${MODULE_LABEL[module]} is switched off`}>
          The CEO has temporarily switched this module off. Other modules are not affected. Existing records are preserved.
        </Notice>
      </div>
    );
  }
  return <>{children}</>;
}
