import { ModuleGate } from "@/lib/server/page";
export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="crm">{children}</ModuleGate>;
}
