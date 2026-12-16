// Pure decisions, kept apart from the browser so they can be tested without one.

/**
 * The heading the site shows when React has given up on the page (src/routes/__root.tsx, src/lib/error-page.ts).
 * Matched against the page's <h1>s and <title>, never against the body text: Google's own map error box says
 * "This page didn't load Google Maps correctly", and from 2026-11-09 that sentence on /knuckies/locations (the
 * Maps key is not authorised for the domain) read as a crashed page on every check, a false DOWN for 9 days.
 */
export const ERROR_PAGE_TEXT = "This page didn't load";
export const NOT_FOUND_TEXT = "Page not found";

/** A page with less visible text than this is treated as blank. The smallest real page carries several thousand. */
export const MIN_TEXT_CHARS = 400;

/** Every <loc> in a sitemap, in order, de-duplicated. */
export function parseSitemap(xml) {
  const urls = [];
  for (const match of String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const url = match[1].replace(/&amp;/g, "&");
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

/** "/blog/<slug>" → "<slug>", anything else → null. */
export function articleSlug(url) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    path = String(url);
  }
  const match = path.match(/^\/blog\/([^/?#]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * What is wrong with one rendered page, as short sentences. Empty = healthy.
 *
 * `observation` is what the browser saw:
 *   { url, status, text, headings, hasHeader, articleLinks, error }
 * `headings` is the text of every <h1> plus the document <title>.
 * Uncaught script errors are reported by the caller but are NOT a failure on their own: third-party
 * scripts throw on healthy pages, and a crash that matters shows up as the error page or a blank page.
 */
export function judgePage(observation) {
  const problems = [];
  const { status, text = "", headings = [], error } = observation;
  if (error) {
    problems.push(`did not load (${error})`);
    return problems;
  }
  if (typeof status === "number" && status >= 400) problems.push(`HTTP ${status}`);
  if (headings.some((h) => String(h).trim() === ERROR_PAGE_TEXT)) problems.push(`shows "${ERROR_PAGE_TEXT}"`);
  else if (text.includes(NOT_FOUND_TEXT)) problems.push(`shows "${NOT_FOUND_TEXT}"`);
  else if (text.trim().length < MIN_TEXT_CHARS) problems.push(`nearly blank (${text.trim().length} characters of text)`);
  // A missing <h1> is not checked: /benchmarks has none by design, and the text checks above already
  // catch a page that failed to render.
  return problems;
}

/**
 * Whole-site problems that no single page shows.
 *
 * On 2026-09-16 every page "worked": the blog listed one article and the other eight simply 404'd,
 * and the sitemap shrank with it. The only way to see that is to remember what was there before.
 *
 *   previous  — the last run's state ({ articles: string[] }) or null on the first run
 *   sitemapArticles — slugs in today's sitemap
 *   blogListCount — distinct articles linked from /blog and its later pages (null when /blog itself failed)
 *   brokenArticles — slugs whose page failed today (from the sitemap or from `previous`)
 */
export function judgeSite({ previous, sitemapArticles, blogListCount, brokenArticles }) {
  const problems = [];
  const known = previous?.articles ?? [];
  const missing = known.filter((slug) => !sitemapArticles.includes(slug));
  if (missing.length) {
    problems.push(
      `${missing.length} article(s) seen on the last good check are no longer in the sitemap: ${missing.join(", ")}`,
    );
  }
  if (brokenArticles.length) {
    problems.push(`${brokenArticles.length} article page(s) fail to load: ${brokenArticles.join(", ")}`);
  }
  if (blogListCount !== null && sitemapArticles.length > 0 && blogListCount < sitemapArticles.length) {
    problems.push(`/blog lists ${blogListCount} article(s) but the sitemap has ${sitemapArticles.length}`);
  }
  if (sitemapArticles.length === 0) problems.push("the sitemap lists no articles");
  return problems;
}

/**
 * Which articles to remember for next time.
 *
 * Only a healthy run moves the baseline — otherwise a broken site would teach the monitor that the
 * broken state is normal and it would go quiet after one alert. A deliberately deleted article
 * therefore alerts once; see the README for how to accept it.
 */
export function nextArticles({ previous, sitemapArticles, healthy }) {
  if (!healthy) return previous?.articles ?? [];
  return [...sitemapArticles].sort();
}

/**
 * Whether to send anything. Alerts go out on the change only, never on every failing run.
 *   previousDown — was the site down at the last run (false on the first run)
 *   down — is it down now
 */
export function transition(previousDown, down) {
  if (down && !previousDown) return "down";
  if (!down && previousDown) return "recovered";
  return null;
}

/**
 * How long the site went unwatched, and whether that is worth saying out loud.
 *
 * ⚠️ This is NOT a judgement about the site. It is a judgement about the MONITOR. GitHub runs
 * scheduled workflows on a best-effort basis and drops them freely under load: on 2026-09-17 this
 * repository was measured at **1 scheduled run out of 14 due** over its first seven hours. A check
 * that silently does not run looks exactly like a check that keeps passing, which is the one failure
 * a monitor must never have. So every run reports the gap since the last one, and a DOWN email
 * carries it too — an alert is only as fresh as the check behind it.
 *
 *   previousCheckedAt — ISO string from the last run's state, or null/undefined on the first run
 *   checkedAt — ISO string for this run
 *   expectedEveryMinutes — the schedule's interval
 *   toleranceFactor — how many intervals may pass before it is worth reporting
 *
 * Returns { minutes, blind, note } — `minutes` is null on the first run; `note` is null when the
 * gap is unremarkable.
 */
/**
 * The interval the coverage rule should expect. It follows the watcher's own CHECK_EVERY_MINUTES unless
 * EXPECTED_EVERY_MINUTES says otherwise; with a fixed 10 here, a 30-minute watcher would have reported
 * every normal gap as "nobody checked this site".
 */
export function expectedEveryMinutes(env) {
  for (const value of [env.EXPECTED_EVERY_MINUTES, env.CHECK_EVERY_MINUTES]) {
    const n = Number(value);
    if (value !== undefined && value !== "" && Number.isFinite(n) && n > 0) return n;
  }
  return 10;
}

export function judgeCoverage({ previousCheckedAt, checkedAt, expectedEveryMinutes, toleranceFactor = 3 }) {
  const then = Date.parse(previousCheckedAt ?? "");
  const now = Date.parse(checkedAt ?? "");
  if (!Number.isFinite(then) || !Number.isFinite(now)) return { minutes: null, blind: false, note: null };
  const minutes = Math.round(((now - then) / 60_000) * 10) / 10;
  // A clock that runs backwards (a re-run of an older state) is not a gap.
  if (minutes < 0) return { minutes: null, blind: false, note: null };
  const allowed = expectedEveryMinutes * toleranceFactor;
  if (minutes <= allowed) return { minutes, blind: false, note: null };
  const hours = minutes / 60;
  const spell = hours >= 1 ? `${hours.toFixed(1)} hours` : `${Math.round(minutes)} minutes`;
  return {
    minutes,
    blind: true,
    note:
      `nobody checked this site for ${spell} before this run ` +
      `(the schedule asks for every ${expectedEveryMinutes} minutes). ` +
      `The site was not being watched for that period — this is GitHub's scheduler, not the site.`,
  };
}

/**
 * How the long-running watcher paces itself inside a single GitHub Actions job.
 *
 * GitHub drops most scheduled runs (measured 2026-09-18: 4 of ~84 due 10-minute slots fired), so a
 * cron that asks for a check every 10 minutes delivers one every few hours. The fix is not a denser
 * cron — GitHub will not honour it — but a job that, once started, keeps checking on its own until
 * just before GitHub's 6-hour job limit. The cron only has to START one such job every few hours,
 * which the measurement shows it does.
 *
 * This is the one timing decision, kept pure so it can be tested without spawning anything.
 *   startedAtMs      — Date.now() when the job's loop began
 *   nowMs            — Date.now() after the check that just finished
 *   maxRunMinutes    — how long the job may keep looping; 0 means a single check then stop
 *   intervalMinutes  — the gap between checks inside the job
 *
 * Returns { stop, sleepMs }. We stop *before* a sleep-plus-check would run past the budget, so the
 * job always ends on its own and its "save state" step runs — well inside GitHub's hard limit.
 */
export function loopPlan({ startedAtMs, nowMs, maxRunMinutes, intervalMinutes, lastCheckMs = 0 }) {
  if (!(maxRunMinutes > 0)) return { stop: true, sleepMs: 0 };
  const elapsedMinutes = (nowMs - startedAtMs) / 60_000;
  // The next check takes about as long as the last one (~11 min for ~150 pages with a retry), and it runs
  // AFTER the sleep. Leaving it out let a run reach 339 min against the workflow's 350-min hard limit.
  const nextCheckMinutes = lastCheckMs / 60_000;
  if (elapsedMinutes + intervalMinutes + nextCheckMinutes >= maxRunMinutes) return { stop: true, sleepMs: 0 };
  return { stop: false, sleepMs: Math.round(intervalMinutes * 60_000) };
}

/**
 * Whether the /blog page walk goes on after page `page` added `added` new articles.
 *
 * "done" only when a page adds nothing, so the count is the whole blog. Hitting `maxPages` while pages
 * still add articles is "cut-short": the walk saw part of the blog and must make no count claim. The
 * walk used to stop at 10 pages and call that the whole blog — "/blog lists 61 but the sitemap has 62"
 * on every run from 2026-10-26, when the 62nd article pushed the blog onto an 11th page.
 */
export function blogWalkStep({ page, added, maxPages }) {
  if (added === 0) return "done";
  if (page >= maxPages) return "cut-short";
  return "continue";
}

/** Warn this many days before a mail certificate runs out. Let's Encrypt renews at 30 days left, so 14 means renewal has already failed twice over. */
export const MAIL_CERT_WARN_DAYS = 14;

/**
 * What is wrong with the certificate a mail server presents, as a sentence, or null when it is fine.
 *
 * On 2026-12-02 BGA's mailboxes stopped working: mail.businessgrowth-alliance.com (993 and 465) presented
 * `*.businessgrowth-alliance.com`, which ran out on 2026-12-01 18:53 GMT. Nothing watched it. The site itself
 * stayed up, so this monitor said "up" the whole time, while Outlook and phones refused to log in or send.
 * The wildcard cannot renew because the domain's DNS moved to Cloudflare on 2026-09-11 and SiteGround renews
 * wildcards only by DNS validation.
 *
 *   observation — { host, port, validTo, subject, error } from mailcert.mjs; validTo is the cert's notAfter string
 *   now         — Date of the check
 */
export function judgeMailCert({ host, port, validTo, subject, error }, now, warnDays = MAIL_CERT_WARN_DAYS) {
  const where = `${host}:${port}`;
  if (error) return `mail server ${where}: could not read its certificate (${error})`;
  const ends = Date.parse(validTo ?? "");
  if (!Number.isFinite(ends)) return `mail server ${where}: certificate has no readable expiry date (${validTo})`;
  const days = (ends - now.getTime()) / 86_400_000;
  const when = new Date(ends).toISOString().replace(".000Z", "Z");
  const name = subject ? ` (${subject})` : "";
  if (days <= 0) {
    return `mail server ${where}: certificate${name} EXPIRED at ${when}; mail apps cannot log in or send`;
  }
  if (days <= warnDays) {
    return `mail server ${where}: certificate${name} expires in ${Math.floor(days)} day(s), at ${when}; it has not renewed`;
  }
  return null;
}

/** A new commit on main normally goes live in 3–5 minutes; past this, the build did not deploy. */
export const DEPLOY_GRACE_MINUTES = 30;

/**
 * The commits main gained in its OWN history (first parent of each), newest first. A merge also brings the
 * merged branch's commits, which can be days old; timing from those would alert while a fresh build is running.
 *   compare — { headSha, commits: [{ sha, date, parents: [sha, …] }] } (GitHub's compare, oldest first)
 */
export function firstParentCommits(compare) {
  const bySha = new Map((compare?.commits ?? []).map((k) => [k.sha, k]));
  const out = [];
  for (let cur = bySha.get(compare?.headSha ?? ""); cur; cur = bySha.get(cur.parents?.[0] ?? "")) out.push(cur);
  return out;
}

/**
 * Whether the live site runs what is on main, as a sentence, or null when it does (or main got ahead only
 * moments ago). The site keeps serving its previous build when a build fails, so a failed deploy looks
 * exactly like a healthy site. On 2026-10-01 it sat ~16 h behind with nothing noticing; on 2026-12-15 three
 * builds failed at the deploy step (Cloudflare error 10013) and only a later push happened to cover them.
 *
 *   live    — { sha } from the site's version endpoint, or { error }
 *   compare — GitHub's compare of live…main: { status, aheadBy, behindBy, headSha, commits }, or { error }
 *   now     — Date of the check
 * Every sentence starts with "deploy: " so the email can tell it apart from a page that is down.
 */
export function judgeDeploy({ live, compare, now, graceMinutes = DEPLOY_GRACE_MINUTES }) {
  if (!live || live.error) return `deploy: could not read the live version (${live?.error ?? "no answer"})`;
  const short = live.sha.slice(0, 7);
  if (!compare || compare.error) {
    return `deploy: could not compare the live version ${short} with GitHub main (${compare?.error ?? "no answer"}); the site itself may be fine`;
  }
  if (compare.status === "identical") return null;
  if (compare.status !== "ahead") {
    return `deploy: the live site runs ${short}, which is not on GitHub main (${compare.status}, ${compare.behindBy ?? "?"} commit(s) main does not have)`;
  }
  const own = firstParentCommits(compare);
  const oldest = own.length ? own[own.length - 1] : compare.commits?.[0];
  const since = Date.parse(oldest?.date ?? "");
  if (!Number.isFinite(since)) return `deploy: the live site runs ${short}, behind GitHub main, and the delay could not be timed`;
  const minutes = Math.floor((now.getTime() - since) / 60_000);
  if (minutes <= graceMinutes) return null;
  const head = (compare.headSha ?? "").slice(0, 7);
  return `deploy: the live site runs ${short}, ${compare.aheadBy} commit(s) behind GitHub main (${head}) for ${minutes} min; the newest build did not go live`;
}
