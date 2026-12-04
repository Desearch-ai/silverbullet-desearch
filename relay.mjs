import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const host = "127.0.0.1";
const port = 43812;
const api = "https://api.desearch.ai/search";
const maxRequest = 4_096;
const maxResponse = 256 * 1024;

class SearchError extends Error {
  constructor(status) {
    super("Search request failed");
    this.status = status;
  }
}

async function readQuery(request) {
  const chunks = [];
  let size = 0;
  const deadline = setTimeout(() => request.destroy(), 3_000);
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxRequest) throw new SearchError(413);
      chunks.push(chunk);
    }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    if (!body || typeof body.query !== "string" || Object.keys(body).length !== 1) {
      throw new SearchError(400);
    }
    const query = body.query.trim();
    if (!query || query.length > 500) throw new SearchError(400);
    return query;
  } catch (error) {
    if (error instanceof SearchError) throw error;
    throw new SearchError(400);
  } finally {
    clearTimeout(deadline);
  }
}

async function readResults(response) {
  if (response.status === 401 || response.status === 403) throw new SearchError(401);
  if (response.status === 429) throw new SearchError(429);
  if (!response.ok || !response.body) throw new SearchError(502);

  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > maxResponse) throw new SearchError(502);
      chunks.push(chunk.value);
    }
  } finally {
    // Do not wait for an oversized or stalled origin to acknowledge cancellation.
    void reader.cancel().catch(() => {});
  }
  const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (!Array.isArray(body?.results) || body.results.length > 20) throw new SearchError(502);

  const results = [];
  for (const [index, item] of body.results.entries()) {
    if (typeof item?.title !== "string" || typeof item.url !== "string") {
      throw new SearchError(502);
    }
    if (item.url.length > 2_048 || !/^https?:\/\//i.test(item.url) ||
        /[\\\s\u0000-\u0020\u007f-\u009f]/u.test(item.url)) continue;

    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;

    const title = item.title
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, " ")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 300) || url.hostname;
    results.push({ rank: index + 1, title, url: url.href });
  }
  return results;
}

function send(response, status, body) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (status >= 400) headers.Connection = "close";
  response.writeHead(status, headers);
  response.end(body);
}

// Only the fixture launcher supplies an alternate upstream or serves static files.
export function startRelay({
  key,
  origin = "http://127.0.0.1:43811",
  upstream = api,
  timeoutMs = 8_000,
  onAsset,
}) {
  const allowed = new URL(origin);
  if (allowed.origin !== origin || allowed.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(allowed.hostname)) {
    throw new Error("Use an exact loopback HTTP origin for SilverBullet.");
  }
  let active = 0;
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 6_000 }, async (req, res) => {
    if (req.headers.host !== `${host}:${port}`) return send(res, 403);
    if (req.method === "GET" && onAsset && onAsset(req.url, res)) return;
    if (req.url !== "/search") return send(res, 404);
    if (req.headers.origin !== origin) return send(res, 403);

    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      return send(res, 204);
    }
    if (req.method !== "POST") return send(res, 405);
    if (req.headers["content-type"] !== "application/json") return send(res, 415);
    if (Number(req.headers["content-length"]) > maxRequest) return send(res, 413);
    if (active >= 2) return send(res, 503);

    active++;
    const disconnected = new AbortController();
    res.once("close", () => disconnected.abort());
    let deadline;
    try {
      const query = await readQuery(req);
      deadline = AbortSignal.timeout(timeoutMs);
      const headers = { "Content-Type": "application/json" };
      if (key) headers.Authorization = key;
      const provider = await fetch(upstream, {
        method: "POST",
        headers,
        body: JSON.stringify({ query }),
        redirect: "error",
        signal: AbortSignal.any([deadline, disconnected.signal]),
      });
      try {
        const results = await readResults(provider);
        // A provider should never include the credential in a result.
        if (key && results.some(({ title, url }) => title.includes(key) || url.includes(key))) {
          throw new SearchError(502);
        }
        send(res, 200, JSON.stringify({ results }));
      } finally {
        if (!provider.body?.locked) void provider.body?.cancel().catch(() => {});
      }
    } catch (error) {
      if (!res.destroyed) {
        const status = deadline?.aborted ? 504 : error instanceof SearchError ? error.status : 502;
        send(res, status);
      }
    } finally {
      active--;
    }
  }).listen(port, host);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.DESEARCH_API_KEY?.trim();
  if (!key) {
    console.error("Load DESEARCH_API_KEY into the relay environment.");
    process.exitCode = 1;
  } else {
    try {
      const server = startRelay({ key, origin: process.env.DESEARCH_SILVERBULLET_ORIGIN });
      server.once("listening", () => console.log(`Desearch relay listening on http://${host}:${port}`));
      server.once("error", () => {
        console.error("Could not listen on the relay's loopback port.");
        process.exitCode = 1;
      });
    } catch {
      console.error("Set DESEARCH_SILVERBULLET_ORIGIN to an exact loopback HTTP origin.");
      process.exitCode = 1;
    }
  }
}
