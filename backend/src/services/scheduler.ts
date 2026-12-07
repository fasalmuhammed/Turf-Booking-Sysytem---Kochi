import { purgeExpiredSessions } from './auth.service.js';
import { sendReminder } from './whatsapp/bot/messages.js';
import { runWithTenant } from '../tenant.js';
import { retryFailedSends } from './whatsapp/client.js';
import { dailyBackup } from './backup.js';
import { claimReminder, completeFinished, dueReminders, expireLapsedHolds } from './booking/bookings.js';
import * as effects from './effects.js';
import { listTenants } from './tenants.js';

let timer: NodeJS.Timeout | null = null;
let running = false;

/** One pass of every periodic job, for every business. Exported for tests. */
export async function runJobs(nowMs = Date.now()) {
  if (running) return;
  running = true;
  try {
    for (const t of listTenants()) {
      await runWithTenant(t.id, async () => {
        try {
          for (const b of expireLapsedHolds(nowMs)) await effects.onHoldExpired(b);
          completeFinished(nowMs);
          for (const b of dueReminders(nowMs)) {
            // claim first: a crash or a second instance can never send the same reminder twice
            if (claimReminder(b.id, nowMs)) await sendReminder(b);
          }
          await retryFailedSends(nowMs);
        } catch (err) {
          console.error(`[scheduler] tenant ${t.id} failed`, err);
        }
      });
    }
    purgeExpiredSessions(nowMs);
    dailyBackup(nowMs);
  } catch (err) {
    console.error('[scheduler] job failed', err);
  } finally {
    running = false;
  }
}

export function startScheduler(intervalMs = 30_000) {
  if (timer) return;
  void runJobs();
  timer = setInterval(() => void runJobs(), intervalMs);
  timer.unref();
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
