import type { TdrStatus } from "@prisma/client";
export { STATUS_LABEL } from "@/modules/tender/tenders";
export const STATUS_HELP: Partial<Record<TdrStatus, string>> = {
  INVITED: "Invitation received; estimate not started.",
  IN_PROGRESS: "Estimate being prepared.",
  SUBMITTED: "Price submitted to the client.",
  WON: "Awarded — recorded through the award workflow.",
};
