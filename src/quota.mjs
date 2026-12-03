// Daily usage check for metered accounts with a quota API. Emails only when something is wrong.
//
// Usage: node src/quota.mjs
//   ELEVENLABS_API_KEY  secret; optional. Reads GET /v1/user/subscription (characters used / limit).
//   RESEND_USAGE_KEY    secret; optional. A FULL-ACCESS Resend key for GET /usage (a sending-only key
//                       is refused). Kept apart from RESEND_API_KEY, which only sends the alert.
//   RESEND_API_KEY      secret; sends the alert email
//   ALERT_TO / ALERT_FROM / RUN_URL / DRY_RUN — as in spend.mjs
//
// An account whose key is not set is skipped without a word; one whose key is set but cannot be read
// is reported in the email, so a revoked or wrong key does not go quiet.
//
// ⚠️ This repository is PUBLIC, so its Actions logs are public: nothing below prints usage figures.

import { composeQuotaEmail, fromElevenLabs, fromResend, judgeQuota } from "./quota-rules.mjs";

const FROM = process.env.ALERT_FROM || "BGA site monitor <no-reply@send.businessgrowth-alliance.com>";
const TO = (process.env.ALERT_TO || "").split(",").map((s) => s.trim()).filter(Boolean);

async function getJson(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const ACCOUNTS = [
  {
    label: "ElevenLabs",
    key: () => process.env.ELEVENLABS_API_KEY,
    read: async (key) => [fromElevenLabs(await getJson("https://api.elevenlabs.io/v1/user/subscription", { "xi-api-key": key }))],
  },
  {
    label: "Resend",
    key: () => process.env.RESEND_USAGE_KEY,
    read: async (key) => fromResend(await getJson("https://api.resend.com/usage", { authorization: `Bearer ${key}` })),
  },
];

async function main() {
  const now = new Date();
  const problems = [];
  const unread = [];
  let checked = 0;
  for (const account of ACCOUNTS) {
    const key = account.key();
    if (!key) continue;
    checked++;
    try {
      for (const quota of await account.read(key)) problems.push(...judgeQuota({ ...quota, now }));
    } catch (error) {
      unread.push(`${account.label}: ${error.message}`);
    }
  }

  const email = composeQuotaEmail({ problems, unread, runUrl: process.env.RUN_URL });
  if (!email) {
    console.log(`usage check: ok (${checked} account(s))`);
    return;
  }
  console.log(`usage check: ${problems.length} problem(s), ${unread.length} unreadable; details go to the email only`);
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
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(`usage check failed: ${error.message}`);
  process.exitCode = 2;
});
