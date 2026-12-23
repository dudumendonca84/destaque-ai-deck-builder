/**
 * Fetches markdown files from the canonical destaque.ai skill repo
 * (geo-seo-aeo-master), whether that repo is public or private.
 *
 * - With `SKILL_GITHUB_TOKEN` (fine-grained, that repo only, Contents:
 *   Read-only) it asks the GitHub contents API.
 * - Without it, or when that answer is not usable, it tries the public raw URL.
 *
 * The token only ever goes to api.github.com: redirects are not followed, a
 * value with stray characters is never sent, and what gets logged on failure
 * is our own sentence, never the error (a fetch error can quote the header).
 *
 * Cross-repo contract: see INTERFACES.md no skill repo.
 * Cache TTL: 1h. Fallback: caller provides hardcoded string.
 */

const REPO = "dudumendonca84/geo-seo-aeo-master";
const SKILL_DIR = "skills/geo-seo-aeo-master";
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}/main/${SKILL_DIR}`;
const API_BASE = `https://api.github.com/repos/${REPO}/contents/${SKILL_DIR}`;

const TOKEN_TIMEOUT_MS = 10_000;
const PUBLIC_TIMEOUT_MS = 15_000;

const TTL_MS = 60 * 60 * 1000;

type CacheEntry = { value: string; fetchedAt: number };
const memo = new Map<string, CacheEntry>();

export type SkillFetchResult = {
  body: string;
  source: "skill" | "fallback";
};

type Attempt = { body: string } | { reason: string };

async function attempt(url: string, init: RequestInit, timeoutMs: number): Promise<Attempt> {
  try {
    const res = await fetch(url, {
      ...init,
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { reason: String(res.status) };
    const body = (await res.text()).trim();
    return body ? { body } : { reason: "vazio" };
  } catch {
    return { reason: "sem resposta" };
  }
}

async function readSkillFile(path: string): Promise<Attempt> {
  const token = (process.env.SKILL_GITHUB_TOKEN ?? "").trim();
  let tokenReason = token ? "token mal escrito" : "sem token";
  if (/^[A-Za-z0-9_]+$/.test(token)) {
    const viaApi = await attempt(
      `${API_BASE}/${path}?ref=main`,
      {
        redirect: "manual",
        headers: {
          accept: "application/vnd.github.raw+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
        },
      },
      TOKEN_TIMEOUT_MS
    );
    if ("body" in viaApi) return viaApi;
    tokenReason = `com token ${viaApi.reason}`;
  }
  const viaRaw = await attempt(`${RAW_BASE}/${path}`, {}, PUBLIC_TIMEOUT_MS);
  if (!("body" in viaRaw)) return { reason: `${tokenReason}, público ${viaRaw.reason}` };
  // A refused token is invisible while the repo is public, and breaks the day
  // it goes private: say it now.
  if (token) console.error(`[skill] ${path} lido do endereço público: ${tokenReason}.`);
  return viaRaw;
}

/**
 * Fetch a markdown file from the skill repo. Returns the fallback string
 * if the HTTP call fails, the response is empty, or any error is thrown.
 * The choice of fallback is the caller's — it should be a hardcoded
 * baseline aligned with the most recent known version of the file.
 */
export async function loadSkillFile(opts: {
  path: string;
  fallback: string;
}): Promise<SkillFetchResult> {
  const { path, fallback } = opts;
  const now = Date.now();
  const cached = memo.get(path);
  if (cached && now - cached.fetchedAt < TTL_MS) {
    return { body: cached.value, source: "skill" };
  }

  const read = await readSkillFile(path);
  if (!("body" in read)) {
    // The deck still renders, with the copy in the code: say so in the logs.
    console.error(`[skill] ${path} não se leu (${read.reason}); a usar a cópia do código.`);
    return { body: fallback, source: "fallback" };
  }
  memo.set(path, { value: read.body, fetchedAt: now });
  return { body: read.body, source: "skill" };
}

/**
 * Slice a markdown document between two H2 anchors. `startHeading` is
 * inclusive, `endHeading` is exclusive. If either anchor is missing,
 * returns the full document so the caller doesn't get an empty system
 * prompt.
 */
export function sliceMarkdown(body: string, startHeading: string, endHeading?: string): string {
  const startIdx = body.indexOf(startHeading);
  if (startIdx < 0) return body;
  const tail = body.slice(startIdx);
  if (!endHeading) return tail;
  const endIdx = tail.indexOf(endHeading);
  return endIdx < 0 ? tail : tail.slice(0, endIdx).trim();
}
