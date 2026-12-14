import { db, type DbOrTx } from "@/lib/db";
/** Gives route handlers a root client without importing the DB layer in src/app. */
export function withRootClient<T>(fn: (client: DbOrTx) => Promise<T>) {
  return fn(db);
}
