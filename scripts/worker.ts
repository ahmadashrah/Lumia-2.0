/**
 * LUMIA background worker: tender reminders, integration jobs and outbound messages.
 * Usage: npm run worker            (loop every LUMIA_WORKER_INTERVAL_SECONDS, default 30)
 *        npm run worker -- --once  (single cycle, e.g. for cron or tests)
 * Every automated item re-checks its automation switch and the global emergency shutdown before executing.
 */
import { runWorkerCycle } from "../src/modules/integration/worker";
import { db } from "../src/lib/db";
import { assertEnvironment } from "../src/lib/env";

assertEnvironment("worker");

const once = process.argv.includes("--once");
const interval = Math.max(5, Number(process.env.LUMIA_WORKER_INTERVAL_SECONDS ?? 30)) * 1000;
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopping = true; });

async function cycle() {
  const started = Date.now();
  try {
    const r = await runWorkerCycle();
    const busy = r.reminders.queued + r.reminders.skipped + r.reminders.failed + Object.values(r.jobs).reduce((a, b) => a + b, 0) + Object.values(r.messages).reduce((a, b) => a + b, 0);
    if (busy || once) console.log(`[worker] ${new Date().toISOString()} ${JSON.stringify(r)} (${Date.now() - started} ms)`);
  } catch (e) {
    console.error(`[worker] cycle failed: ${(e as Error).message}`);
    if (once) process.exitCode = 1;
  }
}

(async () => {
  await cycle();
  while (!once && !stopping) {
    await new Promise((r) => setTimeout(r, interval));
    if (!stopping) await cycle();
  }
  await db.$disconnect();
})();
