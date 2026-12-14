# Financial formulas & policies (System D)

Implementation: `src/lib/money.ts` (decimal.js, 2-dp half-even rounding at storage boundaries) and `src/modules/finance/calculations.ts`.
All amounts are `Decimal(18,2)` with an ISO currency code. **Amounts in different currencies are never added together**; every total is computed per currency. No conversion policy is configured (DECISIONS D-24).

## Definitions
| Term | Definition |
|---|---|
| Original contract value | Awarded value confirmed at handover (from System C). |
| Approved additions / deductions | Sum of change orders with status APPROVED, by sign. |
| Revised contract value | Original + Approved additions − Approved deductions |
| Approved budget | Sum of line amounts of the latest APPROVED budget revision (original revision preserved). |
| Actual expenses | Sum of posted ledger entries for the project (POST entries plus their negating REVERSAL entries), pre-tax. Tax is recorded separately and never counted as cost (D-34). |
| Outstanding commitments | For each APPROVED internal PO: max(0, PO subtotal − actual expenses allocated against that PO). Expenses therefore consume commitments and are never double counted. |
| Overrun on PO | max(0, expenses against PO − PO subtotal), shown separately; never makes the remaining commitment negative. |
| Budget variance | Approved budget − Actual expenses (negative = over budget) |
| Remaining uncommitted budget | Budget − Actual expenses − Outstanding commitments |
| Budget utilization % | Actual expenses ÷ Budget × 100; **undefined (shown "n/a") when Budget = 0** |
| Budgeted gross profit | Revised contract value − Budgeted direct costs. Direct costs = every cost category except *Overhead allocation*; contingency counts as direct (D-34). n/a without an approved budget. |
| Projected gross profit (to date) | Revised contract value − Actual direct expenses − Outstanding direct commitments — labelled *projected*, never "realized" |
| Gross margin % | Gross profit ÷ Applicable revenue × 100; n/a when revenue = 0 |

## Separation of measures
Booked sales (awarded + approved change orders), invoiced amounts, accounting revenue and payments received are separate measures and are never substituted for each other. Accounting revenue lives in the company's accounting system and is shown as unavailable in LUMIA.

The same functions compute every screen (`projectFinancials`), so the project page, list and dashboard always agree.

## Invoices & payments
- Invoice balance = Invoice total − Payments applied − Credits applied. Holdback is tracked as `holdbackAmount` on the invoice and is receivable but not yet due until released.
- Partial payments allowed; over-application of a payment beyond the open balance is rejected. A bounced payment is reversed (kept, marked reversed) rather than deleted.
- Holdback held = min(holdback, balance) until released; Due now = balance − holdback held.
- An invoice can be voided (with reason) only while no payments or credits are applied. LUMIA records invoices issued from the accounting system; it never issues or sends them (D-35).
- Credits are separate records (credit notes) and reduce the balance; they never delete the invoice.

## Supplier invoices & allocations
- One supplier invoice can be allocated across multiple projects, cost categories, internal POs and company overhead categories.
- Σ allocation amounts must equal the invoice subtotal (pre-tax) exactly, and Σ tax allocations must equal the invoice tax. Otherwise the invoice cannot be posted.
- Duplicate detection: same supplier (normalized) + same supplier invoice number (case, punctuation and leading zeros ignored) → blocked unless the earlier document was reversed (the new one is then linked as its correction); same supplier + same total + same date → requires a written reason.
- Project allocations must be in the project's currency, name a cost category, and may reference only an APPROVED/CLOSED internal PO of that project. Closed-out projects accept no new allocations.
- Corrections: posted documents are never edited; they are **reversed** (negating entries, by default in the current month or a later open period chosen by the user; never in an earlier period than the original) and re-entered. The ledger table `fin_expense_entry` is append-only at database level (trigger).

## Periods
- Monthly periods `YYYY-MM`. Posting into a CLOSED period is rejected.
- Periods are open until closed. Closing/reopening requires `finance.period.close`; reopening requires a reason. Every change is kept in the period history.
- Postings into a period that was reopened are audited with the note "Historical adjustment in a reopened period".

## Approvals
- Internal PO approval requires an approval limit ≥ PO total in the PO currency (CEO-only until limits are configured). The creator cannot approve their own PO.

## Budgets, change orders, closeout
- Budget revisions: the first approved revision is the original; later revisions copy the latest and, once approved, supersede the previous approved one (kept as history). One draft at a time.
- Change orders are signed amounts; only APPROVED ones change the revised contract value. Rejecting or voiding requires a reason.
- Approvers (`finance.budget.approve`) cannot approve their own budget revisions or change orders unless they are the CEO.
- Contract value and currency are locked once the project is activated.
- Financial closeout (`finance.closeout`) requires no draft/pending POs, no open approved POs, no draft change orders and no draft expense documents, plus closeout notes; the project then becomes read-only.

## Not allowed
No automatic invoicing, purchasing, payments, bank/QuickBooks/payroll connections. No AI. LUMIA is not the statutory accounting system.
