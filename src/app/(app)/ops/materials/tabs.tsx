import { Tabs } from "@/components/ui";

export const MS_TABS = [
  { key: "library", label: "Material Library", href: "/ops/materials" },
  { key: "schedules", label: "Project Paint Schedules", href: "/ops/materials/schedules" },
  { key: "extraction", label: "AI Colour Extraction", href: "/ops/materials/extraction" },
  { key: "drawdowns", label: "Drawdown Requests", href: "/ops/materials/drawdowns" },
  { key: "templates", label: "PDF Templates", href: "/ops/materials/templates" },
  { key: "suppliers", label: "Supplier Contacts", href: "/ops/materials/suppliers" },
];

export function MsTabs({ active }: { active: string }) {
  return <Tabs tabs={MS_TABS} active={active} />;
}
