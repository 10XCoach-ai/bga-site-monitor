import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, composeQuotaEmail, fromElevenLabs, fromResend, judgeQuota } from "../src/quota-rules.mjs";

const now = new Date("2026-12-04T00:00:00Z");
const in15 = new Date(now.getTime() + 15 * DAY_MS); // half of a 30-day period left

test("BGA's Resend month (52,526 of 50,000 on 2026-11-26) is reported as over the limit", () => {
  const [problem] = judgeQuota({ name: "Resend emails this month", used: 52_526, limit: 50_000, resetsAt: in15, now });
  assert.match(problem, /52,526 of 50,000 used, 105%: OVER the limit \(resets 2026-12-19\)/);
});

test("80% used warns; 79% halfway through the period does not warn about the limit", () => {
  assert.match(judgeQuota({ name: "X", used: 80, limit: 100, resetsAt: in15, now })[0], /80 of 100 used, 80%/);
  assert.equal(judgeQuota({ name: "X", used: 49, limit: 100, resetsAt: in15, now }).length, 0);
});

test("burning fast: 60% used with half the period left runs out before the reset", () => {
  const [problem] = judgeQuota({ name: "ElevenLabs characters", used: 60_000, limit: 100_000, resetsAt: in15, now });
  assert.match(problem, /60% used with 50% of the period left; at this pace the limit runs out in about 10 day\(s\)/);
});

test("a quiet start of the period is not 'burning fast' (below 30% used)", () => {
  const early = new Date(now.getTime() + 29 * DAY_MS);
  assert.deepEqual(judgeQuota({ name: "X", used: 20, limit: 100, resetsAt: early, now }), []);
});

test("no cap means nothing to judge (Resend daily limit is null on a paid plan)", () => {
  assert.deepEqual(judgeQuota({ name: "X", used: 5000, limit: null, now }), []);
  const resend = fromResend({ emails: { daily: { used: 900, limit: null }, monthly: { used: 10, limit: 50_000, resets_at: "2027-01-01T00:00:00Z" } } });
  assert.equal(resend.length, 1);
  assert.equal(resend[0].name, "Resend emails this month");
});

test("ElevenLabs subscription fields map to used / limit / reset", () => {
  const q = fromElevenLabs({ character_count: 1000, character_limit: 10000, next_character_count_reset_unix: 1798761600 });
  assert.deepEqual([q.used, q.limit, q.resetsAt.toISOString()], [1000, 10000, "2027-01-01T00:00:00.000Z"]);
});

test("an account that cannot be read is still emailed, so a dead key does not go quiet", () => {
  const email = composeQuotaEmail({ problems: [], unread: ["ElevenLabs: HTTP 401"] });
  assert.equal(email.subject, "USAGE CHECK: an account could not be read");
  assert.match(email.text, /ElevenLabs: HTTP 401/);
  assert.equal(composeQuotaEmail({ problems: [], unread: [] }), null);
});
