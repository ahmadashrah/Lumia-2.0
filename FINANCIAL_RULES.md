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
| Actual expenses | Sum of non-reversed expense allocations to the project (pre-tax, unless the project is configured to include non-recoverable tax). |
| Outstanding commitments | For each APPROVED internal PO: max(0, PO subtotal − actual expenses allocated against that PO). Expenses therefore consume commitments and are never double counted. |
| Overrun on PO | max(0, expenses against PO − PO subtotal), shown separately; never makes the remaining commitment negative. |
| Budget variance | Approved budget − Actual expenses (negative = over budget) |
| Remaining uncommitted budget | Budget − Actual expenses − Outstanding commitments |
| Budget utilization % | Actual expenses ÷ Budget × 100; **undefined (shown "n/a") when Budget = 0** |
| Budgeted gross profit | Revised contract value − Budgeted direct costs (direct = all categories except approved overhead allocation and contingency are included as configured; overhead allocations excluded) |
| Current gross profit (to date) | Revised contract value − Actual direct expenses − Outstanding commitments — labelled *projected*, never "realized" |
| Gross margin % | Gross profit ÷ Applicable revenue × 100; n/a when revenue = 0 |

## Separation of measures
Booked sales (awarded + approved change orders), invoiced amounts, accounting revenue and payments received are separate measures and are never substituted for each other.

## Invoices & payments
- Invoice balance = Invoice total − Payments applied − Credits applied. Holdback is tracked as `holdbackAmount` on the invoice and is receivable but not yet due until released.
- Partial payments allowed; over-application of a payment beyond the open balance is rejected.
- Credits are separate records (credit notes) and reduce the balance; they never delete the invoice.

## Supplier invoices & allocations
- One supplier invoice can be allocated across multiple projects, cost categories, internal POs and company overhead categories.
- Σ allocation amounts must equal the invoice subtotal (pre-tax) exactly, and Σ tax allocations must equal the invoice tax. Otherwise the invoice cannot be posted.
- Duplicate detection: same supplier (normalized) + same supplier invoice number → blocked; same supplier + same total + same date → warning requiring confirmation.
- Corrections: posted invoices are never edited; they are **reversed** (negating entries) and re-entered.

## Periods
- Monthly periods `YYYY-MM`. Posting into a CLOSED period is rejected.
- Reopening requires `finance.period.close` + reason; adjustments in reopened periods are audited.

## Approvals
- Internal PO approval requires an approval limit ≥ PO total in the PO currency (CEO-only until limits are configured). The creator cannot approve their own PO.

## Not allowed
No automatic invoicing, purchasing, payments, bank/QuickBooks/payroll connections. No AI. LUMIA is not the statutory accounting system.
