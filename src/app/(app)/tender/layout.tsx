import { ModuleGate } from "@/lib/server/page";
export default function TenderLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="tender">{children}</ModuleGate>;
}
