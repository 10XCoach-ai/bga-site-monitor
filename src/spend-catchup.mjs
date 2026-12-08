// Starts the OpenAI spend check when GitHub skipped it.
//
// spend.yml is scheduled twice a day, but GitHub drops scheduled runs under load (2026-12-08: the
// 12:17Z run never fired), so the spend alarm could go a whole day without looking. The site
// watcher already runs around the clock and restarts itself every ~5.5 h (monitor.yml); at each
// handover it calls this with the newest spend run's start time and starts one if it is overdue.
//
// Usage: LAST_SPEND_RUN=<ISO time or empty> node src/spend-catchup.mjs  → prints "due" or "not due"
// Prints nothing else: this repository's logs are public.

/** Twice a day = every 12 h; 13 h leaves an hour for GitHub's usual delay before it counts as skipped. */
export const SPEND_OVERDUE_HOURS = 13;

export function spendCheckDue(lastRunIso, nowMs = Date.now(), overdueHours = SPEND_OVERDUE_HOURS) {
  const last = Date.parse(lastRunIso ?? "");
  if (!Number.isFinite(last)) return true; // no run on record (or unreadable): run one
  return nowMs - last >= overdueHours * 3_600_000;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(spendCheckDue(process.env.LAST_SPEND_RUN) ? "due" : "not due");
}
