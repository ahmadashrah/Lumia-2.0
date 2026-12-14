import { requirePagePermission } from "@/lib/server/guards";
import { allocationOptions } from "@/modules/finance/expenses";
import { periodKeyOf } from "@/modules/finance/periods";
import { CURRENCIES } from "@/lib/money";
import { toDateOnlyString, todayDateOnly } from "@/lib/dates";
import { Card, Notice, PageHeader } from "@/components/ui";
import { ExpenseEditor } from "@/components/client/finance-editors";
import { createExpenseAction } from "../../actions";
import { CATEGORY_OPTIONS } from "../../shared";

export default async function NewExpensePage() {
  const actor = await requirePagePermission("finance.edit", "finance");
  const options = await allocationOptions(actor);
  const today = todayDateOnly();
  return (
    <>
      <PageHeader tone="finance" back={{ href: "/finance/expenses", label: "Expenses" }} title="Record expense" subtitle="Saved as a draft. Allocations must reconcile exactly with the document before it can be posted." />
      {options.projects.length === 0 && options.overheadCategories.length === 0 && <Notice tone="warn" title="Nothing to allocate to">Create a financial project or an overhead category (Finance settings) first.</Notice>}
      <Card>
        <ExpenseEditor
          initial={{ type: "SUPPLIER_INVOICE", supplier: "", documentNumber: "", documentDate: toDateOnlyString(today)!, periodKey: periodKeyOf(today), currency: options.projects[0]?.currency ?? "CAD", subtotal: "", tax: "", description: "", duplicateOverrideReason: "", allocations: [{ target: "", category: "", internalPoId: "", amount: "", tax: "", memo: "" }] }}
          options={options}
          categories={CATEGORY_OPTIONS}
          currencies={CURRENCIES}
          action={createExpenseAction}
          submitLabel="Save draft"
          withFile
        />
      </Card>
    </>
  );
}
