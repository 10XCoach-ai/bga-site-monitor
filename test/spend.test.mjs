import assert from "node:assert/strict";
import { test } from "node:test";
import { composeSpendEmail, dailyCosts, judgeSpend, parseKnownKeys } from "../src/spend-rules.mjs";

// The org's real daily costs by key, Costs API read on 2026-12-04 (key ids as the API gives them).
// (12/2 PROD: the API gave a fraction of a cent, shown as 0.0 rounded; 0.0004 stands in for it.)
// key_tPhK… = the 10X production key of the time (…zM0A), key_EA9S… = the leaked 10XKey (…NhAA).
const PROD = "key_tPhKxzpsOaKjFmdu";
const LEAKED = "key_EA9S4euGskgFtI5y";
const real = [
  ["2026-11-06", [[PROD, 1.24]]],
  ["2026-11-11", [[PROD, 0.78]]],
  ["2026-11-13", [[PROD, 1.04]]],
  ["2026-11-17", [[PROD, 1.02]]],
  ["2026-11-20", [[PROD, 0.96]]],
  ["2026-11-26", [[LEAKED, 127.62]]],
  ["2026-12-02", [[LEAKED, 116.24], [PROD, 0.0004]]],
  ["2026-12-03", [[LEAKED, 14.05]]],
];
const buckets = real.map(([day, rows]) => ({
  start_time: Date.parse(`${day}T00:00:00Z`) / 1000,
  results: rows.map(([api_key_id, value]) => ({ api_key_id, amount: { value, currency: "usd" } })),
}));
const days = dailyCosts(buckets);
const known = parseKnownKeys(`${PROD}:10xcoach (old prod)`);

test("2026-11-26: the leaked key's $127.62 day is flagged, both as a spike and as an unknown key", () => {
  const { problems } = judgeSpend({ days, day: "2026-11-26", known });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /spent \$127\.62 on 2026-11-26/);
  assert.match(problems[1], new RegExp(`unexpected key spent \\$127\\.62 .*${LEAKED}`));
});

test("2026-12-03: even the smaller $14.05 day is flagged", () => {
  assert.ok(judgeSpend({ days, day: "2026-12-03", known }).problems.length >= 1);
});

test("a normal day (2026-11-20, $0.96 on the known key) stays silent", () => {
  assert.deepEqual(judgeSpend({ days, day: "2026-11-20", known }).problems, []);
  assert.equal(composeSpendEmail({ day: "2026-11-20", results: [judgeSpend({ days, day: "2026-11-20", known })] }), null);
});

test("a known key below the $5 floor is not a spike, even at 4x a quiet baseline", () => {
  const quiet = dailyCosts([{ start_time: Date.parse("2026-11-21T00:00:00Z") / 1000, results: [{ api_key_id: PROD, amount: { value: 4.5 } }] }]);
  assert.deepEqual(judgeSpend({ days: quiet, day: "2026-11-21", known }).problems, []);
});

test("a key nobody expected is flagged the day it appears, before it spends anything", () => {
  const keys = [{ id: "key_new", name: "mystery", project: "Default project", redacted: "sk-proj-…abcd" }];
  const { problems } = judgeSpend({ days, day: "2026-11-20", known, keys });
  assert.deepEqual(problems, ['A key that is not on the known list exists: "mystery" (sk-proj-…abcd, project Default project).']);
});

test("the email names the day and every problem once", () => {
  const r = judgeSpend({ days, day: "2026-11-26", known });
  const email = composeSpendEmail({ day: "2026-11-26", results: [r, r] });
  assert.equal(email.subject, "OPENAI SPEND ALERT: 2026-11-26");
  assert.equal(email.text.match(/^- /gm).length, 2);
});

test("a fraction of a cent on an unknown key is not reported as \"spent $0.00\" (live run 2026-12-04)", () => {
  const { problems } = judgeSpend({ days, day: "2026-12-02", known: parseKnownKeys(LEAKED) });
  assert.ok(!problems.some((p) => p.includes(PROD)), problems.join("\n"));
});
