import assert from "node:assert/strict";
import { test } from "node:test";
import { composeEmail } from "../src/notify.mjs";
import { DEPLOY_GRACE_MINUTES, judgeDeploy } from "../src/rules.mjs";
import { firstParentCommits, readLiveSha } from "../src/deploy.mjs";

const NOW = new Date("2026-12-15T19:10:00Z");
const c = (sha, date, parents) => ({ sha, date, parents });
// Main is a chain a ← b ← c; the site runs "a".
const behind = (dates) => ({
  status: "ahead",
  aheadBy: 2,
  totalCommits: 2,
  headSha: "c".repeat(40),
  commits: [c("b".repeat(40), dates[0], ["a".repeat(40)]), c("c".repeat(40), dates[1], ["b".repeat(40)])],
});
const live = { sha: "a".repeat(40) };

test("live = main is fine", () => {
  assert.equal(judgeDeploy({ live, compare: { status: "identical", aheadBy: 0, commits: [] }, now: NOW }), null);
});

test("a build still in progress (main ahead for less than the grace) is fine", () => {
  assert.equal(judgeDeploy({ live, compare: behind(["2026-12-15T18:55:00Z", "2026-12-15T19:05:00Z"]), now: NOW }), null);
});

test("main ahead for longer than the grace is a problem, timed from the OLDEST missing commit", () => {
  // 12/15: 0d148a08 (18:28Z) and 80ffa4b8 (18:33Z) failed to deploy. A later push must not restart the clock.
  const problem = judgeDeploy({ live, compare: behind(["2026-12-15T18:28:00Z", "2026-12-15T19:05:00Z"]), now: NOW });
  assert.match(problem, /^deploy: /);
  assert.match(problem, /aaaaaaa/);
  assert.match(problem, /2 commit\(s\) behind/);
  assert.match(problem, /42 min/);
  assert.equal(DEPLOY_GRACE_MINUTES, 30);
});

test("old commits brought in by a merge do not count: only main's own (first-parent) history is timed", () => {
  // A branch commit from yesterday, merged into main 2 minutes ago: the build has had 2 minutes, not a day.
  const compare = {
    status: "ahead",
    aheadBy: 2,
    totalCommits: 2,
    headSha: "m".repeat(40),
    commits: [
      c("x".repeat(40), "2026-12-14T10:00:00Z", ["a".repeat(40)]),
      c("m".repeat(40), "2026-12-15T19:08:00Z", ["a".repeat(40), "x".repeat(40)]),
    ],
  };
  assert.deepEqual(firstParentCommits(compare).map((k) => k.sha[0]), ["m"]);
  assert.equal(judgeDeploy({ live, compare, now: NOW }), null);
});

test("live not on main at all is a problem straight away", () => {
  const problem = judgeDeploy({ live, compare: { status: "diverged", aheadBy: 1, behindBy: 3, commits: [] }, now: NOW });
  assert.match(problem, /^deploy: .*not on GitHub main/);
});

test("a version or GitHub read that fails is reported, and says the site may be fine", () => {
  assert.match(judgeDeploy({ live: { error: "HTTP 404" }, compare: null, now: NOW }), /^deploy: could not read the live version \(HTTP 404\)/);
  assert.match(judgeDeploy({ live, compare: { error: "GitHub answered 401" }, now: NOW }), /^deploy: .*401.*site itself may be fine/);
});

test("readLiveSha takes only a 40-hex sha", () => {
  assert.deepEqual(readLiveSha({ sha: "A".repeat(40) }), { sha: "a".repeat(40) });
  assert.match(readLiveSha({ sha: "unknown" }).error, /no commit sha/);
  assert.match(readLiveSha(null).error, /no commit sha/);
});

test("email subject: deploy-only says the website is up; a page problem still says DOWN", () => {
  const base = { site: "https://businessgrowth-alliance.com", checkedAt: "2026-12-15T19:10:00Z", change: "down", pages: [] };
  const lag = judgeDeploy({ live, compare: behind(["2026-12-15T18:28:00Z", "2026-12-15T18:33:00Z"]), now: NOW });
  const only = composeEmail({ ...base, problems: [lag] });
  assert.match(only.subject, /^NOT LIVE: businessgrowth-alliance\.com .*\(website up\)$/);
  assert.match(only.text, /behind/);
  const mixed = composeEmail({ ...base, problems: [lag, "mail server mail.x:993: certificate EXPIRED"] });
  assert.match(mixed.subject, /\(website up\)$/);
  assert.equal(composeEmail({ ...base, problems: [lag, "https://x.test/: HTTP 503"] }).subject, "DOWN: businessgrowth-alliance.com");
});
