import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SPEND_OVERDUE_HOURS, spendCheckDue } from "../src/spend-catchup.mjs";

const NOW = Date.parse("2026-12-08T17:32:00Z");

test("2026-12-08: the 12:17Z run never fired, so at 17:32Z the last run (02:08Z) is 15 h old: due", () => {
  assert.equal(spendCheckDue("2026-12-08T02:08:03Z", NOW), true);
});

test("a run in the last 13 h is not due (no double checks)", () => {
  assert.equal(spendCheckDue("2026-12-08T12:20:00Z", NOW), false);
  assert.equal(SPEND_OVERDUE_HOURS, 13);
});

test("no run on record, or an unreadable time, is due", () => {
  assert.equal(spendCheckDue("", NOW), true);
  assert.equal(spendCheckDue(undefined, NOW), true);
  assert.equal(spendCheckDue("not a date", NOW), true);
});

test("the script prints only 'due' or 'not due' (public logs)", () => {
  const out = (last) => execFileSync(process.execPath, ["src/spend-catchup.mjs"], { env: { ...process.env, LAST_SPEND_RUN: last } }).toString().trim();
  assert.equal(out(""), "due");
  assert.equal(out(new Date().toISOString()), "not due");
});

test("the watcher starts the spend check at each handover when it is due", () => {
  const wf = readFileSync(".github/workflows/monitor.yml", "utf8");
  assert.match(wf, /gh run list --repo "\$\{\{ github\.repository \}\}" --workflow spend\.yml/);
  assert.match(wf, /node src\/spend-catchup\.mjs/);
  assert.match(wf, /gh workflow run spend\.yml/);
  const spend = readFileSync(".github/workflows/spend.yml", "utf8");
  assert.match(spend, /group: spend-check/); // a dispatched run never overlaps a scheduled one
});
