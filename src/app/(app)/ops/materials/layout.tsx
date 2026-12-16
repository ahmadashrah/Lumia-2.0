import { isSwitchOn } from "@/modules/platform/switches/service";
import { Notice } from "@/components/ui";

/** Materials & Submittals has its own CEO switch, independent of the rest of Operations. */
export default async function MaterialsLayout({ children }: { children: React.ReactNode }) {
  if (!(await isSwitchOn("module.ops.materials"))) {
    return (
      <div className="mx-auto mt-10 max-w-xl">
        <Notice tone="warn" title="Materials & Submittals is switched off">
          The CEO has switched this area off. The rest of Operations is not affected and all records are preserved.
        </Notice>
      </div>
    );
  }
  return <>{children}</>;
}
