// One GET against OpenAI's organization API, with retries for answers that pass on their own.
//
// 2026-12-08 02:08Z the twice-daily spend check went red on a single "HTTP 429" from /costs: the same
// key worked the run before, and the error body (which says whether it was a rate limit or a quota)
// was thrown away. Now a 429 or 5xx is retried, honouring Retry-After, and a final failure names
// OpenAI's error code. Only the code is printed: it is a short fixed word (rate_limit_exceeded,
// insufficient_quota, invalid_api_key ...), never an amount, key or address. This repo's logs are public.

const RETRYABLE = (status) => status === 429 || status >= 500;

/** OpenAI's error code from a response body, or "" — only a plain short word is ever returned. */
export function errorCode(body) {
  const code = body?.error?.code ?? body?.error?.type;
  return typeof code === "string" && /^[a-z0-9_]{1,40}$/.test(code) ? code : "";
}

/** Seconds from a Retry-After header, capped; otherwise the backoff for this attempt. */
export function waitMs(retryAfter, attempt, baseMs) {
  const s = Number(retryAfter);
  if (Number.isFinite(s) && s >= 0) return Math.min(s * 1000, 60_000);
  return baseMs * 2 ** attempt;
}

export async function openaiGet(url, key, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 4, baseMs = 5_000 } = {}) {
  const path = new URL(url).pathname.replace(/^\/v1\/organization/, "");
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (attempt + 1 >= tries) throw new Error(`OpenAI ${path} did not answer (${error.name}) after ${tries} tries`);
      await sleep(waitMs(null, attempt, baseMs));
      continue;
    }
    if (res.ok) return res.json();
    if (RETRYABLE(res.status) && attempt + 1 < tries) {
      await sleep(waitMs(res.headers.get("retry-after"), attempt, baseMs));
      continue;
    }
    const code = errorCode(await res.json().catch(() => null));
    const tried = attempt + 1 > 1 ? ` after ${attempt + 1} tries` : "";
    throw new Error(`OpenAI ${path} answered HTTP ${res.status}${code ? ` (${code})` : ""}${tried}`);
  }
}
