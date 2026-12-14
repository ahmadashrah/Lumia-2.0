import { ModuleGate } from "@/lib/server/page";
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="ops">{children}</ModuleGate>;
}
