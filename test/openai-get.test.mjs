import assert from "node:assert/strict";
import { test } from "node:test";
import { errorCode, openaiGet } from "../src/openai-get.mjs";

const URL_ = "https://api.openai.com/v1/organization/costs?start_time=1";
const answer = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (h) => headers[h.toLowerCase()] ?? null },
  json: async () => body,
});
const script = (...answers) => {
  const calls = [];
  return { calls, fetchImpl: async (url) => { calls.push(url); const a = answers.shift(); if (a instanceof Error) throw a; return a; } };
};
const noSleep = { sleep: async () => {}, baseMs: 1 };

test("2026-12-08 02:08Z: one 429 from /costs no longer fails the check, the retry gets the data", async () => {
  const { calls, fetchImpl } = script(answer(429, { error: { code: "rate_limit_exceeded" } }, { "retry-after": "2" }), answer(200, { data: [1] }));
  const waits = [];
  const body = await openaiGet(URL_, "k", { fetchImpl, sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(body, { data: [1] });
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [2000], "Retry-After is honoured");
});

test("a 429 that never clears fails after the last try and names OpenAI's code", async () => {
  const { calls, fetchImpl } = script(...Array(4).fill(answer(429, { error: { code: "insufficient_quota", message: "secret-ish text" } })));
  await assert.rejects(openaiGet(URL_, "k", { fetchImpl, ...noSleep }), (e) => {
    assert.equal(e.message, "OpenAI /costs answered HTTP 429 (insufficient_quota) after 4 tries");
    assert.doesNotMatch(e.message, /secret-ish/, "the free-text message is never printed");
    return true;
  });
  assert.equal(calls.length, 4);
});

test("a 401 (revoked key) is not retried", async () => {
  const { calls, fetchImpl } = script(answer(401, { error: { code: "invalid_api_key" } }));
  await assert.rejects(openaiGet(URL_, "k", { fetchImpl, ...noSleep }), /HTTP 401 \(invalid_api_key\)$/);
  assert.equal(calls.length, 1);
});

test("a 5xx and a network error are retried", async () => {
  const { calls, fetchImpl } = script(answer(503, null), new TypeError("fetch failed"), answer(200, { ok: 1 }));
  assert.deepEqual(await openaiGet(URL_, "k", { fetchImpl, ...noSleep }), { ok: 1 });
  assert.equal(calls.length, 3);
});

test("errorCode prints only a short plain word, never free text", () => {
  assert.equal(errorCode({ error: { code: "rate_limit_exceeded" } }), "rate_limit_exceeded");
  assert.equal(errorCode({ error: { type: "requests" } }), "requests");
  assert.equal(errorCode({ error: { code: "Limit for org-abc123 user@x.com" } }), "");
  assert.equal(errorCode(null), "");
});
