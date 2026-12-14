-- Finance expense ledger is append-only: corrections are made by reversal entries, never by editing or deleting.
CREATE OR REPLACE FUNCTION lumia_block_fin_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fin_expense_entry is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fin_expense_entry_no_update BEFORE UPDATE OR DELETE ON "fin_expense_entry"
  FOR EACH ROW EXECUTE FUNCTION lumia_block_fin_ledger_mutation();
CREATE TRIGGER fin_expense_entry_no_truncate BEFORE TRUNCATE ON "fin_expense_entry"
  FOR EACH STATEMENT EXECUTE FUNCTION lumia_block_fin_ledger_mutation();
