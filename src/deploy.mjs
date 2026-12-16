// Reads which commit the live site runs and how far GitHub main is ahead of it, for judgeDeploy (rules.mjs).
//
//   VERSION_URL   default <SITE_URL>/api/public/version (answers { sha, … })
//   DEPLOY_REPO   "owner/name" of the site's repository. Unset = the check is skipped.
//   DEPLOY_TOKEN  a read-only GitHub token for that repository (it is private). Unset = skipped.
//
// ⚠️ This repository and its logs are public: never print the repository name, a commit message or the token.

import { firstParentCommits } from "./rules.mjs";

export { firstParentCommits };

/** { sha } when the version endpoint names a full commit, else { error }. */
export function readLiveSha(body) {
  const sha = typeof body?.sha === "string" ? body.sha.trim().toLowerCase() : "";
  return /^[0-9a-f]{40}$/.test(sha) ? { sha } : { error: "the version endpoint gave no commit sha" };
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return { error: `HTTP ${res.status}` };
  return { body: await res.json() };
}

export async function readLive(versionUrl) {
  try {
    const got = await getJson(`${versionUrl}${versionUrl.includes("?") ? "&" : "?"}t=${Date.now()}`, { "Cache-Control": "no-cache" });
    return got.error ? { error: got.error } : readLiveSha(got.body);
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 120) };
  }
}

export async function compareWithMain({ repo, token, liveSha }) {
  try {
    const got = await getJson(`https://api.github.com/repos/${repo}/compare/${liveSha}...main?per_page=250`, {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    if (got.error) return { error: `GitHub answered ${got.error.replace("HTTP ", "")}` };
    const b = got.body;
    const commits = (b.commits ?? []).map((k) => ({
      sha: k.sha,
      date: k.commit?.committer?.date ?? null,
      parents: (k.parents ?? []).map((p) => p.sha),
    }));
    return {
      status: b.status,
      aheadBy: b.ahead_by,
      behindBy: b.behind_by,
      totalCommits: b.total_commits,
      // Past 250 commits the list stops short of main's head; judgeDeploy then times from the oldest one listed.
      headSha: commits.length && b.total_commits <= commits.length ? commits[commits.length - 1].sha : null,
      commits,
    };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 120) };
  }
}
