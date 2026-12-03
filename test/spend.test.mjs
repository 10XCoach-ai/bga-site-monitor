import assert from "node:assert/strict";
import { test } from "node:test";
import { composeSpendEmail, dailyCosts, judgeSpend, parseKnownKeys } from "../src/spend-rules.mjs";

// Made-up daily costs with the same shape as a real leak: a known key at about $1 a day, then an
// unknown key spending far more on a few days. This repository is public: no real amounts or key ids here.
const PROD = "key_test_prod";
const LEAKED = "key_test_unknown";
const real = [
  ["2026-11-06", [[PROD, 1.20]]],
  ["2026-11-11", [[PROD, 0.80]]],
  ["2026-11-13", [[PROD, 1.00]]],
  ["2026-11-17", [[PROD, 1.10]]],
  ["2026-11-20", [[PROD, 0.90]]],
  ["2026-11-26", [[LEAKED, 130.00]]],
  ["2026-12-02", [[LEAKED, 110.00], [PROD, 0.0004]]],
  ["2026-12-03", [[LEAKED, 15.00]]],
];
const buckets = real.map(([day, rows]) => ({
  start_time: Date.parse(`${day}T00:00:00Z`) / 1000,
  results: rows.map(([api_key_id, value]) => ({ api_key_id, amount: { value, currency: "usd" } })),
}));
const days = dailyCosts(buckets);
const known = parseKnownKeys(`${PROD}:prod`);

test("2026-11-26: the leaked key's $130.00 day is flagged, both as a spike and as an unknown key", () => {
  const { problems } = judgeSpend({ days, day: "2026-11-26", known });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /spent \$130\.00 on 2026-11-26/);
  assert.match(problems[1], new RegExp(`unexpected key spent \\$130\\.00 .*${LEAKED}`));
});

test("2026-12-03: even the smaller $15.00 day is flagged", () => {
  assert.ok(judgeSpend({ days, day: "2026-12-03", known }).problems.length >= 1);
});

test("a normal day (2026-11-20, $0.90 on the known key) stays silent", () => {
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

test("a fraction of a cent on an unknown key is not reported as \"spent $0.00\"", () => {
  const { problems } = judgeSpend({ days, day: "2026-12-02", known: parseKnownKeys(LEAKED) });
  assert.ok(!problems.some((p) => p.includes(PROD)), problems.join("\n"));
});
