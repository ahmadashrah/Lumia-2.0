import { PrismaClient, Prisma } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __lumiaPrisma?: PrismaClient };

export const db: PrismaClient =
  globalForPrisma.__lumiaPrisma ??
  new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });

if (process.env.NODE_ENV !== "production") globalForPrisma.__lumiaPrisma = db;

export type Tx = Prisma.TransactionClient;
export type DbOrTx = PrismaClient | Tx;

/** Run work in a serializable-safe transaction with sane timeouts. */
export function transaction<T>(fn: (tx: Tx) => Promise<T>, opts?: { isolationLevel?: Prisma.TransactionIsolationLevel }) {
  return db.$transaction(fn, { maxWait: 10_000, timeout: 30_000, isolationLevel: opts?.isolationLevel });
}

export { Prisma };
