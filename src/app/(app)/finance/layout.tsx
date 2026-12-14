import { ModuleGate } from "@/lib/server/page";
export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="finance">{children}</ModuleGate>;
}
