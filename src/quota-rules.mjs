// Pure rules for metered accounts that report "used of limit" (ElevenLabs characters, Resend emails).
// No network, no clock: the runner (quota.mjs) passes in what the APIs returned and the time.
//
// Why: Alan asked on 2026-12-03 to be told "when something unusual happens" on any paid account, after a
// leaked OpenAI key ran up charges for a week unseen. OpenAI is covered by spend-rules.mjs; these accounts
// have no dollar API, only a quota, so the warning is about the quota:
//   1. NEAR LIMIT — WARN_SHARE of the period's limit or more is used,
//   2. BURNING FAST — at today's pace the limit runs out before the period resets
//      (only judged once PACE_MIN_SHARE is used, so the first quiet days of a period stay silent).

export const WARN_SHARE = 0.8;
export const PACE_MIN_SHARE = 0.3;
export const DAY_MS = 86_400_000;

const pct = (x) => `${Math.round(x * 100)}%`;
const fmt = (n) => Math.round(n).toLocaleString("en-US");

/**
 * name      — "ElevenLabs characters", "Resend emails this month", …
 * used      — units used so far this period
 * limit     — units allowed this period (null / 0 = no cap: nothing to judge)
 * resetsAt  — Date the period resets
 * periodMs  — length of the period (default 30 days)
 * now       — Date of the check
 * Returns a list of problem sentences (empty when fine).
 */
export function judgeQuota({ name, used, limit, resetsAt, periodMs = 30 * DAY_MS, now }) {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return [];
  const share = used / limit;
  const problems = [];
  const resetText = resetsAt instanceof Date && Number.isFinite(resetsAt.getTime()) ? ` (resets ${resetsAt.toISOString().slice(0, 10)})` : "";

  if (share >= 1) {
    problems.push(`${name}: ${fmt(used)} of ${fmt(limit)} used, ${pct(share)}: OVER the limit${resetText}.`);
    return problems;
  }
  if (share >= WARN_SHARE) {
    problems.push(`${name}: ${fmt(used)} of ${fmt(limit)} used, ${pct(share)}${resetText}.`);
    return problems;
  }

  // Pace: how much of the period has gone, and where the current rate ends up by the reset.
  if (share >= PACE_MIN_SHARE && resetText) {
    const left = resetsAt.getTime() - now.getTime();
    const elapsed = Math.min(Math.max(1 - left / periodMs, 0), 1);
    if (elapsed > 0 && share / elapsed > 1) {
      const runsOutInDays = ((1 - share) / (share / elapsed)) * (periodMs / DAY_MS);
      problems.push(
        `${name}: ${pct(share)} used with ${pct(1 - elapsed)} of the period left; at this pace the limit runs out in about ${Math.max(1, Math.round(runsOutInDays))} day(s)${resetText}.`,
      );
    }
  }
  return problems;
}

/** ElevenLabs GET /v1/user/subscription → judgeQuota input. */
export function fromElevenLabs(body) {
  return {
    name: "ElevenLabs characters",
    used: Number(body?.character_count),
    limit: Number(body?.character_limit),
    resetsAt: body?.next_character_count_reset_unix ? new Date(body.next_character_count_reset_unix * 1000) : undefined,
  };
}

/** Resend GET /usage → judgeQuota inputs (the monthly email quota; the daily one only exists on the free plan). */
export function fromResend(body) {
  const out = [];
  const m = body?.emails?.monthly;
  if (m) out.push({ name: "Resend emails this month", used: Number(m.used), limit: Number(m.limit), resetsAt: m.resets_at ? new Date(m.resets_at) : undefined });
  const d = body?.emails?.daily;
  if (d && d.limit) out.push({ name: "Resend emails today", used: Number(d.used), limit: Number(d.limit), resetsAt: d.resets_at ? new Date(d.resets_at) : undefined, periodMs: DAY_MS });
  return out;
}

/** The alert email, or null when there is nothing to say. `unread` lists accounts that could not be read. */
export function composeQuotaEmail({ problems, unread = [], runUrl }) {
  if (!problems.length && !unread.length) return null;
  const lines = [];
  if (problems.length) {
    lines.push("The daily usage check found:", "");
    for (const p of problems) lines.push(`- ${p}`);
  }
  if (unread.length) {
    lines.push("", "Could not be read this time (check the key):");
    for (const u of unread) lines.push(`- ${u}`);
  }
  if (runUrl) lines.push("", `Run: ${runUrl}`);
  const subject = problems.length ? "USAGE ALERT: a metered account is near or over its limit" : "USAGE CHECK: an account could not be read";
  return { subject, text: lines.join("\n") };
}
