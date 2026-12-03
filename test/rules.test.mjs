import assert from "node:assert/strict";
import { test } from "node:test";
import { composeEmail } from "../src/notify.mjs";
import {
  ERROR_PAGE_TEXT,
  articleSlug,
  blogWalkStep,
  judgeCoverage,
  judgePage,
  judgeSite,
  loopPlan,
  nextArticles,
  parseSitemap,
  transition,
} from "../src/rules.mjs";

const body = "Business Growth Alliance ".repeat(40);
const healthy = { url: "https://x.test/", status: 200, text: body, hasH1: true };

test("parseSitemap reads every loc once, including entity-escaped ones", () => {
  const xml = `<urlset><url><loc>https://x.test/</loc></url><url><loc> https://x.test/blog/a </loc></url>
    <url><loc>https://x.test/blog/a</loc></url><url><loc>https://x.test/q?a=1&amp;b=2</loc></url></urlset>`;
  assert.deepEqual(parseSitemap(xml), ["https://x.test/", "https://x.test/blog/a", "https://x.test/q?a=1&b=2"]);
  assert.deepEqual(parseSitemap("not xml"), []);
});

test("articleSlug only matches a single segment under /blog", () => {
  assert.equal(articleSlug("https://x.test/blog/the-owner-bottleneck"), "the-owner-bottleneck");
  assert.equal(articleSlug("https://x.test/blog/the-owner-bottleneck/"), "the-owner-bottleneck");
  assert.equal(articleSlug("https://x.test/blog"), null);
  assert.equal(articleSlug("https://x.test/blog/a/b"), null);
  assert.equal(articleSlug("https://x.test/members/a"), null);
});

test("a healthy page has no problems", () => {
  assert.deepEqual(judgePage(healthy), []);
});

test("the 2026-09-16 crash: the site's own error page is a failure even with HTTP 200", () => {
  const problems = judgePage({ ...healthy, text: `${ERROR_PAGE_TEXT}\nSomething went wrong on our end.`, headings: [ERROR_PAGE_TEXT, "BGA"], hasH1: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /didn't load/);
});

test("the static error page is caught by its <title> alone", () => {
  assert.match(judgePage({ ...healthy, headings: [ERROR_PAGE_TEXT] }).join(), /didn't load/);
});

test("2026-11-09 /knuckies/locations: Google's own map error box is not the site's error page", () => {
  // Text as headless Chrome read it on 2026-11-18: the page rendered, only the map failed (RefererNotAllowedMapError).
  const text = `Find your Knuckies.\n${body}\nOops! Something went wrong.\nThis page didn't load Google Maps correctly. See the JavaScript console for technical details.\n\nGoogle Maps is not authorized on this website address. Store addresses and directions remain available below.`;
  assert.deepEqual(judgePage({ ...healthy, text, headings: ["Find your Knuckies.", "Find your Knuckies | Knuckies Sandwiches & SIPS"] }), []);
});

test("a blank page, a 404, a not-found page and a navigation error all fail", () => {
  assert.match(judgePage({ ...healthy, text: "   " }).join(), /nearly blank/);
  assert.match(judgePage({ ...healthy, status: 404 }).join(), /HTTP 404/);
  assert.match(judgePage({ ...healthy, text: `404 Page not found ${body}` }).join(), /Page not found/);
  assert.match(judgePage({ url: "u", error: "net::ERR_NAME_NOT_RESOLVED" }).join(), /did not load/);
});

test("script errors alone, or a page without an <h1> (/benchmarks), do not fail a page", () => {
  assert.deepEqual(judgePage({ ...healthy, scriptErrors: ["gtag is not defined"] }), []);
  assert.deepEqual(judgePage({ ...healthy, hasH1: false }), []);
});

const nine = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];

test("the 2026-09-16 blog: articles that vanish from the sitemap and 404 are caught", () => {
  const problems = judgeSite({
    previous: { articles: nine },
    sitemapArticles: ["z"],
    blogListCount: 1,
    brokenArticles: nine,
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /9 article\(s\) seen on the last good check are no longer in the sitemap/);
  assert.match(problems[1], /9 article page\(s\) fail to load/);
});

test("/blog listing fewer articles than the sitemap is a failure; more is fine", () => {
  assert.match(
    judgeSite({ previous: null, sitemapArticles: nine, blogListCount: 1, brokenArticles: [] }).join(),
    /lists 1 article\(s\) but the sitemap has 9/,
  );
  assert.deepEqual(judgeSite({ previous: null, sitemapArticles: nine, blogListCount: 12, brokenArticles: [] }), []);
  // /blog itself failed: its page problem is reported elsewhere, not as a count mismatch
  assert.deepEqual(judgeSite({ previous: null, sitemapArticles: nine, blogListCount: null, brokenArticles: [] }), []);
});

test("a new article is not a problem; an empty sitemap is", () => {
  assert.deepEqual(
    judgeSite({ previous: { articles: nine }, sitemapArticles: [...nine, "new"], blogListCount: 10, brokenArticles: [] }),
    [],
  );
  assert.match(judgeSite({ previous: null, sitemapArticles: [], blogListCount: 0, brokenArticles: [] }).join(), /no articles/);
});

test("only a healthy run moves the article baseline", () => {
  assert.deepEqual(nextArticles({ previous: { articles: nine }, sitemapArticles: ["z"], healthy: false }), nine);
  assert.deepEqual(nextArticles({ previous: { articles: nine }, sitemapArticles: ["b", "a"], healthy: true }), ["a", "b"]);
  assert.deepEqual(nextArticles({ previous: null, sitemapArticles: ["z"], healthy: false }), []);
});

test("alerts fire on the change only", () => {
  assert.equal(transition(false, true), "down");
  assert.equal(transition(true, true), null);
  assert.equal(transition(true, false), "recovered");
  assert.equal(transition(false, false), null);
});

test("emails: one for down with the problems, one for recovery, none otherwise", () => {
  const base = { site: "https://x.test", checkedAt: "2026-09-17T10:00:00Z", pages: [{}, {}], problems: ["p1", "p2"] };
  const down = composeEmail({ ...base, change: "down" }, "https://run");
  assert.equal(down.subject, "DOWN: x.test");
  assert.match(down.text, /- p1\n- p2/);
  assert.match(down.text, /Run: https:\/\/run/);
  const up = composeEmail({ ...base, change: "recovered", downSince: "2026-09-17T09:00:00Z", problems: [] }, "");
  assert.equal(up.subject, "RECOVERED: x.test");
  assert.match(up.text, /failing since 2026-09-17T09:00:00Z/);
  assert.equal(composeEmail({ ...base, change: null }), null);
});

const expectedEveryMinutes = 10;


test("judgeCoverage: says nothing on the first run, when there is no previous check", () => {
  const c = judgeCoverage({ previousCheckedAt: null, checkedAt: "2026-09-17T17:45:00Z", expectedEveryMinutes });
  assert.equal(c.minutes, null);
  assert.equal(c.blind, false);
  assert.equal(c.note, null);
});


test("judgeCoverage: says nothing when the schedule is being kept", () => {
  const c = judgeCoverage({
    previousCheckedAt: "2026-09-17T17:35:00Z",
    checkedAt: "2026-09-17T17:45:00Z",
    expectedEveryMinutes,
  });
  assert.equal(c.minutes, 10);
  assert.equal(c.blind, false);
});


test("judgeCoverage: tolerates GitHub being a few intervals late without crying wolf", () => {
  const c = judgeCoverage({
    previousCheckedAt: "2026-09-17T17:35:00Z",
    checkedAt: "2026-09-17T18:05:00Z", // 30 min = 3 intervals, the limit
    expectedEveryMinutes,
  });
  assert.equal(c.minutes, 30);
  assert.equal(c.blind, false);
});


test("judgeCoverage: reports the real 2026-09-17 gap: 12:44Z to 17:35Z with nothing in between", () => {
  const c = judgeCoverage({
    previousCheckedAt: "2026-09-17T12:44:00Z",
    checkedAt: "2026-09-17T17:35:00Z",
    expectedEveryMinutes,
  });
  assert.equal(c.minutes, 291);
  assert.equal(c.blind, true);
  assert.match(c.note, /4\.8 hours/);
  // It must blame the scheduler, not the site: this is the distinction the whole field exists for.
  assert.match(c.note, /not the site/);
});


test("judgeCoverage: does not treat a re-run against older state as a gap", () => {
  const c = judgeCoverage({
    previousCheckedAt: "2026-09-17T18:00:00Z",
    checkedAt: "2026-09-17T17:00:00Z",
    expectedEveryMinutes,
  });
  assert.equal(c.minutes, null);
  assert.equal(c.blind, false);
});


test("judgeCoverage: survives a corrupt or missing timestamp instead of throwing", () => {
  for (const bad of ["", "not a date", undefined]) {
    const c = judgeCoverage({ previousCheckedAt: bad, checkedAt: "2026-09-17T17:45:00Z", expectedEveryMinutes });
    assert.equal(c.minutes, null);
    assert.equal(c.blind, false);
  }
});

const MIN = 60_000;

test("loopPlan: MAX_RUN_MINUTES 0 means one check then stop (a manual single-shot run)", () => {
  const p = loopPlan({ startedAtMs: 0, nowMs: 1000, maxRunMinutes: 0, intervalMinutes: 10 });
  assert.deepEqual(p, { stop: true, sleepMs: 0 });
});

test("loopPlan: at the start of a 5.5 h job it keeps going and waits one interval", () => {
  const started = Date.parse("2026-09-18T00:00:00Z");
  const p = loopPlan({ startedAtMs: started, nowMs: started + 2 * MIN, maxRunMinutes: 330, intervalMinutes: 10 });
  assert.equal(p.stop, false);
  assert.equal(p.sleepMs, 10 * MIN);
});

test("loopPlan: stops before a sleep-plus-check would overrun the budget (job saves state)", () => {
  const started = Date.parse("2026-09-18T00:00:00Z");
  // 325 min elapsed, 10-min interval, 330 budget: 325 + 10 >= 330 -> stop now, do not sleep.
  const stop = loopPlan({ startedAtMs: started, nowMs: started + 325 * MIN, maxRunMinutes: 330, intervalMinutes: 10 });
  assert.deepEqual(stop, { stop: true, sleepMs: 0 });
  // 319 min elapsed: 319 + 10 < 330 -> one more check fits.
  const go = loopPlan({ startedAtMs: started, nowMs: started + 319 * MIN, maxRunMinutes: 330, intervalMinutes: 10 });
  assert.equal(go.stop, false);
});

test("loopPlan: counts the next check's own length, so a run cannot reach the 350-min hard limit", () => {
  // 2026-11-18 run 44217689255: checks took ~11 min and the job ran 339.3 min. At 310 min, 310 + 10 sleep
  // + 11 check = 331 >= 330 -> stop now.
  const stop = loopPlan({ startedAtMs: 0, nowMs: 310 * MIN, maxRunMinutes: 330, intervalMinutes: 10, lastCheckMs: 11 * MIN });
  assert.deepEqual(stop, { stop: true, sleepMs: 0 });
  const go = loopPlan({ startedAtMs: 0, nowMs: 305 * MIN, maxRunMinutes: 330, intervalMinutes: 10, lastCheckMs: 11 * MIN });
  assert.equal(go.stop, false);
});

test("loopPlan: the boundary is exclusive so the job never runs past its budget", () => {
  const started = 0;
  // elapsed + interval exactly equals the budget -> stop, so the next check can't push us over.
  const p = loopPlan({ startedAtMs: started, nowMs: started + 320 * MIN, maxRunMinutes: 330, intervalMinutes: 10 });
  assert.equal(p.stop, true);
});

// The blog on 2026-10-29: 7 articles on page 1, then 6 per page, 62 in all, so page 11 holds the last one.
function walk(perPage, maxPages) {
  let seen = perPage[0];
  for (let page = 2; ; page++) {
    const added = perPage[page - 1] ?? 0;
    seen += added;
    const step = blogWalkStep({ page, added, maxPages });
    if (step !== "continue") return { seen, step };
  }
}
const blog62 = [7, 6, 6, 6, 6, 6, 6, 6, 6, 6, 1];

test("blogWalkStep: a 10-page cap on an 11-page blog is cut short, not a 61-article blog", () => {
  assert.deepEqual(walk(blog62, 10), { seen: 61, step: "cut-short" });
});

test("blogWalkStep: with room to spare the walk reads all 62 and stops on the empty page", () => {
  assert.deepEqual(walk(blog62, 30), { seen: 62, step: "done" });
});

test("blogWalkStep: a page that adds nothing ends the walk even on the last allowed page", () => {
  assert.equal(blogWalkStep({ page: 10, added: 0, maxPages: 10 }), "done");
  assert.equal(blogWalkStep({ page: 10, added: 1, maxPages: 10 }), "cut-short");
  assert.equal(blogWalkStep({ page: 9, added: 6, maxPages: 10 }), "continue");
});

test("the coverage rule expects the watcher's own interval (30 min after 2026-12-04), not a fixed 10", async () => {
  const { expectedEveryMinutes, judgeCoverage } = await import("../src/rules.mjs");
  assert.equal(expectedEveryMinutes({ CHECK_EVERY_MINUTES: "30" }), 30);
  assert.equal(expectedEveryMinutes({ CHECK_EVERY_MINUTES: "30", EXPECTED_EVERY_MINUTES: "15" }), 15);
  assert.equal(expectedEveryMinutes({}), 10);
  assert.equal(expectedEveryMinutes({ CHECK_EVERY_MINUTES: "" }), 10);
  // A normal 30-minute gap plus a ~5-minute crawl is not a blind spot.
  const gap = { previousCheckedAt: "2026-12-04T00:00:00Z", checkedAt: "2026-12-04T00:35:00Z" };
  assert.equal(judgeCoverage({ ...gap, expectedEveryMinutes: expectedEveryMinutes({ CHECK_EVERY_MINUTES: "30" }) }).blind, false);
});
