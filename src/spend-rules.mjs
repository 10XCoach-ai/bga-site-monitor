// Pure rules for the OpenAI spend check: no network, no clock, so they can be tested on real days.
//
// Why: a leaked OpenAI key (10XKey) spent $127.62 on 2026-11-26 and $116.24 on 2026-12-02 against a
// normal ~$1 a day, and nobody saw it for a week because OpenAI's own budget emails went only to the
// org's billing addresses. This check reads the org's Costs API once a day and flags:
//   1. a day that costs far more than usual (above FLOOR_USD and FACTOR × the median of the days before),
//   2. any money spent on a key that is not on the known list,
//   3. any key that exists in a project but is not on the known list (a key nobody expected).

export const FLOOR_USD = 5;
export const FACTOR = 3;
export const BASELINE_DAYS = 28;

/** "key_abc:10xcoach-prod,key_def:BHM" → Map(id → name). Names are optional. */
export function parseKnownKeys(text) {
  const known = new Map();
  for (const part of (text ?? "").split(",")) {
    const [id, ...rest] = part.trim().split(":");
    if (id) known.set(id.trim(), rest.join(":").trim() || id.trim());
  }
  return known;
}

/** Costs API buckets (group_by api_key_id) → [{ day: "YYYY-MM-DD", total, byKey: Map(id → usd) }], oldest first. */
export function dailyCosts(buckets) {
  const days = [];
  for (const b of buckets ?? []) {
    const byKey = new Map();
    let total = 0;
    for (const r of b.results ?? []) {
      const usd = Number(r.amount?.value ?? 0);
      if (!Number.isFinite(usd)) continue;
      total += usd;
      const id = r.api_key_id ?? "(no key)";
      byKey.set(id, (byKey.get(id) ?? 0) + usd);
    }
    days.push({ day: new Date(b.start_time * 1000).toISOString().slice(0, 10), total, byKey });
  }
  return days.sort((a, b) => a.day.localeCompare(b.day));
}

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const usd = (n) => `$${n.toFixed(2)}`;

/**
 * Judge one day.
 *   days   — output of dailyCosts, covering at least `day` (missing earlier days count as $0)
 *   day    — "YYYY-MM-DD" (UTC) to judge
 *   known  — Map of expected key ids → names
 *   keys   — [{ id, name, project, redacted }] from the projects' api_keys lists
 * Returns { problems: string[], total, limit, baseline }.
 */
export function judgeSpend({ days, day, known, keys = [], floor = FLOOR_USD, factor = FACTOR, baselineDays = BASELINE_DAYS }) {
  const problems = [];
  const today = days.find((d) => d.day === day) ?? { day, total: 0, byKey: new Map() };

  // Baseline = the median of the `baselineDays` days before `day`; a day with no spend is a $0 day.
  const before = new Map(days.filter((d) => d.day < day).map((d) => [d.day, d.total]));
  const history = [];
  const start = Date.parse(`${day}T00:00:00Z`);
  for (let i = 1; i <= baselineDays; i++) {
    history.push(before.get(new Date(start - i * 86_400_000).toISOString().slice(0, 10)) ?? 0);
  }
  const baseline = median(history);
  const limit = Math.max(floor, factor * baseline);

  if (today.total > limit) {
    problems.push(
      `OpenAI spent ${usd(today.total)} on ${day} (UTC); a normal day is about ${usd(baseline)}, alert above ${usd(limit)}.`,
    );
  }
  for (const [id, amount] of [...today.byKey].sort((a, b) => b[1] - a[1])) {
    // Under half a cent rounds to $0.00 in the email; that is noise, not spend.
    if (amount >= 0.005 && !known.has(id)) {
      const k = keys.find((x) => x.id === id);
      const label = k ? `"${k.name}" (${k.redacted ?? id}, project ${k.project})` : id;
      problems.push(`An unexpected key spent ${usd(amount)} on ${day}: ${label}.`);
    }
  }
  for (const k of keys) {
    if (!known.has(k.id)) {
      problems.push(`A key that is not on the known list exists: "${k.name}" (${k.redacted ?? k.id}, project ${k.project}).`);
    }
  }
  return { problems, total: today.total, limit, baseline };
}

/** The alert email, or null when there is nothing to say. */
export function composeSpendEmail({ day, results, runUrl }) {
  const problems = results.flatMap((r) => r.problems);
  if (!problems.length) return null;
  const lines = [`The daily OpenAI spend check found ${problems.length} problem(s):`, ""];
  for (const p of [...new Set(problems)]) lines.push(`- ${p}`);
  lines.push(
    "",
    "If this was not expected: revoke the key at https://platform.openai.com/api-keys and check",
    "https://platform.openai.com/usage (group by API key).",
    "If a new key is expected, add its id to the KNOWN_OPENAI_KEYS list so this stops flagging it.",
  );
  if (runUrl) lines.push("", `Run: ${runUrl}`);
  return { subject: `OPENAI SPEND ALERT: ${day}`, text: lines.join("\n") };
}
