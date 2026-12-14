import { ConfirmAction } from "@/components/client/action-form";
import * as A from "./actions";

export function PoActions({ po, canEdit, canApprove, path }: { po: { id: string; status: string; number: string }; canEdit: boolean; canApprove: boolean; path: string }) {
  const f = (to: string) => ({ poId: po.id, to, path });
  return (
    <span className="inline-flex flex-wrap justify-end gap-1">
      {canEdit && po.status === "DRAFT" && <ConfirmAction action={A.poStatusAction} label="Submit" confirmText={`Submit ${po.number} for approval?`} fields={f("PENDING_APPROVAL")} />}
      {canApprove && po.status === "PENDING_APPROVAL" && <ConfirmAction action={A.poStatusAction} variant="success" label="Approve" confirmText={`Approve ${po.number}? Your approval limit applies (CEO-only until limits are configured).`} fields={f("APPROVED")} />}
      {canApprove && po.status === "PENDING_APPROVAL" && <ConfirmAction action={A.poStatusAction} label="Reject" confirmText={`Reject ${po.number}?`} requireReason fields={f("REJECTED")} />}
      {canEdit && po.status === "REJECTED" && <ConfirmAction action={A.poStatusAction} label="Back to draft" confirmText="Return to draft for changes?" fields={f("DRAFT")} />}
      {canEdit && po.status === "APPROVED" && <ConfirmAction action={A.poStatusAction} label="Close" confirmText={`Close ${po.number}? Its remaining commitment is released.`} fields={f("CLOSED")} />}
      {canEdit && ["DRAFT", "APPROVED"].includes(po.status) && <ConfirmAction action={A.poStatusAction} variant="danger" label="Cancel" confirmText={`Cancel ${po.number}?`} requireReason fields={f("CANCELLED")} />}
    </span>
  );
}
