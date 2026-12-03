// Daily OpenAI spend check. Emails only when something is wrong (see spend-rules.mjs).
//
// Usage: node src/spend.mjs
//   OPENAI_ADMIN_KEY   secret; an org Admin key (sk-admin-…). Normal project keys cannot read costs.
//   KNOWN_OPENAI_KEYS  "key_id:name,key_id:name" — the keys expected to exist and spend
//   RESEND_API_KEY     secret; without it the alert is only printed as a count
//   ALERT_TO           comma-separated recipients
//   ALERT_FROM         default "BGA site monitor <no-reply@send.businessgrowth-alliance.com>"
//   DRY_RUN=true       print the email locally instead of sending it (never use in Actions: logs are public)
//
// ⚠️ This repository is PUBLIC, so its Actions logs are public. Nothing below prints an amount, a key
// name or a key id: the details go only into the email. Keep it that way.

import { composeSpendEmail, dailyCosts, judgeSpend, parseKnownKeys } from "./spend-rules.mjs";

const API = "https://api.openai.com/v1/organization";
const FROM = process.env.ALERT_FROM || "BGA site monitor <no-reply@send.businessgrowth-alliance.com>";
const TO = (process.env.ALERT_TO || "").split(",").map((s) => s.trim()).filter(Boolean);

async function get(path, key) {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`OpenAI ${path.split("?")[0]} answered HTTP ${res.status}`);
  return res.json();
}

async function costBuckets(key, startTime) {
  const buckets = [];
  let page = null;
  do {
    const q = new URLSearchParams({ start_time: String(startTime), bucket_width: "1d", limit: "31", group_by: "api_key_id" });
    if (page) q.set("page", page);
    const body = await get(`/costs?${q}`, key);
    buckets.push(...(body.data ?? []));
    page = body.has_more ? body.next_page : null;
  } while (page);
  return buckets;
}

async function allKeys(key) {
  const keys = [];
  const projects = await get("/projects?limit=100", key);
  for (const p of projects.data ?? []) {
    let after = null;
    do {
      const q = new URLSearchParams({ limit: "100", ...(after ? { after } : {}) });
      const body = await get(`/projects/${p.id}/api_keys?${q}`, key);
      for (const k of body.data ?? []) keys.push({ id: k.id, name: k.name, project: p.name, redacted: k.redacted_value?.replace(/\*+/, "…") });
      after = body.has_more ? body.last_id : null;
    } while (after);
  }
  return keys;
}

async function main() {
  const key = process.env.OPENAI_ADMIN_KEY;
  if (!key) throw new Error("OPENAI_ADMIN_KEY is not set");
  const known = parseKnownKeys(process.env.KNOWN_OPENAI_KEYS);

  // Yesterday (UTC) is the last whole day; today so far is judged too, so a spike started this
  // morning is not left until tomorrow. 29 days back gives yesterday its full 28-day baseline.
  const now = Date.now();
  const todayStart = Math.floor(now / 86_400_000) * 86_400;
  const yesterday = new Date((todayStart - 86_400) * 1000).toISOString().slice(0, 10);
  const today = new Date(todayStart * 1000).toISOString().slice(0, 10);

  const days = dailyCosts(await costBuckets(key, todayStart - 29 * 86_400));
  const keys = await allKeys(key);
  const results = [
    judgeSpend({ days, day: yesterday, known, keys }),
    judgeSpend({ days, day: today, known, keys: [] }), // key-list problems are reported once, above
  ];
  const email = composeSpendEmail({ day: yesterday, results, runUrl: process.env.RUN_URL });

  if (!email) {
    console.log("spend check: ok");
    return;
  }
  const count = results.reduce((n, r) => n + r.problems.length, 0);
  console.log(`spend check: ${count} problem(s); details go to the alert email only`);
  if (process.env.DRY_RUN === "true" && process.env.GITHUB_ACTIONS !== "true") {
    console.log(`\n--- would send: ${email.subject}\n${email.text}`);
  } else if (!process.env.RESEND_API_KEY || !TO.length) {
    console.log("RESEND_API_KEY or ALERT_TO is not set; nothing was emailed");
  } else {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: FROM, to: TO, subject: email.subject, text: email.text }),
    });
    if (!res.ok) throw new Error(`Resend answered HTTP ${res.status}`);
    console.log("alert email sent");
  }
  process.exitCode = 1; // a red run is the second signal
}

main().catch((error) => {
  console.error(`spend check failed: ${error.message}`);
  process.exitCode = 2;
});
