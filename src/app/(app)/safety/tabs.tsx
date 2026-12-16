import { Tabs } from "@/components/ui";

export const SAFETY_TABS = [
  { key: "overview", label: "Overview", href: "/safety" },
  { key: "manuals", label: "Safety Manuals", href: "/safety/manuals" },
  { key: "forms", label: "Safety Forms", href: "/safety/forms" },
  { key: "training", label: "Training Centre", href: "/safety/training" },
  { key: "tests", label: "Safety Tests", href: "/safety/tests" },
  { key: "certifications", label: "Certifications", href: "/safety/certifications" },
  { key: "hazards", label: "Hazard Register", href: "/safety/hazards" },
  { key: "projects", label: "Project Safety", href: "/safety/projects" },
  { key: "submissions", label: "Document Submissions", href: "/safety/submissions" },
  { key: "assistant", label: "AI Assistant", href: "/safety/assistant" },
  { key: "settings", label: "Settings", href: "/safety/settings" },
];

/** Anyone who may open the staff Safety Hub. */
export const SAFETY_STAFF = ["safety.read", "safety.library.manage", "safety.forms.manage", "safety.training.manage", "safety.certifications.manage", "safety.hazards.manage", "safety.projects.manage", "safety.external.send", "safety.ai.use", "safety.confidential.read"];

export function SafetyTabs({ active }: { active: string }) {
  return <Tabs tabs={SAFETY_TABS} active={active} />;
}

export const EYEBROW = "Safety Hub";
