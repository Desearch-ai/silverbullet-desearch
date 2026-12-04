import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { startRelay } from "../relay.mjs";

const assets = new Map([
  ["/PLUG.md", ["text/markdown; charset=utf-8", readFileSync(new URL("../PLUG.md", import.meta.url))]],
  ["/desearch.plug.js", ["text/javascript", readFileSync(new URL("../desearch.plug.js", import.meta.url))]],
]);

const fixtures = {
  "silverbullet guide": [
    { title: "SilverBullet guide", url: "https://example.org/silverbullet" },
    { title: "Filtered protocol", url: "javascript:example" },
    { title: "Guide [notes] *literal* \\ details", url: "https://example.org/guide(a)?x=1&y=2" },
  ],
  "desearch reference": [
    { title: "Desearch reference", url: "https://example.net/search" },
    { title: "Filtered credentials", url: "https://name:password@example.net/" },
    { title: "Search examples", url: "http://example.net/examples" },
  ],
  "qa url entities": [
    { title: "Literal query parameter", url: "https://example.org/guide(a)?x=1&amp;y=2" },
    { title: "Literal path segment", url: "https://example.org/reference/&copy;/appendix" },
  ],
  "qa empty": [],
};

const canary = process.env.DESEARCH_QA_CANARY;
const mock = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/search") {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const contract = Object.keys(body).length === 1 && typeof body.query === "string" &&
    req.headers["content-type"] === "application/json" && req.headers.authorization === canary;
  if (!contract) {
    console.log(JSON.stringify({ at: new Date().toISOString(), contract }));
    res.writeHead(422).end();
    return;
  }

  let status = 200;
  let payload = { results: [] };
  switch (body.query) {
    case "qa auth":
      status = 401;
      payload = { error: "Synthetic authorization rejection", echo: req.headers.authorization };
      break;
    case "qa rate":
      status = 429;
      payload = { error: "Synthetic rate limit" };
      break;
    case "qa timeout":
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      break;
    case "qa malformed":
      payload = { results: "invalid fixture shape" };
      break;
    case "qa redirect":
      status = 302;
      res.setHeader("Location", "/unexpected");
      break;
    default:
      if (Object.hasOwn(fixtures, body.query)) payload = { results: fixtures[body.query] };
  }
  // Keep the log limited to known fixture labels and the contract check.
  const knownQuery = Object.hasOwn(fixtures, body.query) ||
    ["qa auth", "qa rate", "qa timeout", "qa malformed", "qa redirect"].includes(body.query);
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    query: knownQuery ? body.query : "[fixture not found]",
    status,
    contract,
  }));
  if (!res.destroyed) res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(payload));
}).listen(0, "127.0.0.1");
await once(mock, "listening");

const server = startRelay({
  key: canary,
  upstream: `http://127.0.0.1:${mock.address().port}/search`,
  timeoutMs: 1_500,
  onAsset(path, response) {
    const asset = assets.get(path);
    if (!asset) return false;
    const [type, bytes] = asset;
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    response.end(bytes);
    return true;
  },
});
server.once("listening", () => console.log("Fixtures and PLUG.md available at http://127.0.0.1:43812"));
server.once("error", () => {
  console.error("Could not listen on the fixture relay's loopback port.");
  mock.close();
  process.exitCode = 1;
});
