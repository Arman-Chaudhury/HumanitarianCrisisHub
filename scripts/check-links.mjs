/**
 * Checks every donate link and source link in src/data/crises/*.json.
 *
 *   node scripts/check-links.mjs
 *
 * A link counts as broken only when the page is gone (404 or 410) or the
 * domain no longer resolves. Many charity and UN sites answer automated
 * requests with 403, 429 or a timeout; those are listed as unverified and
 * do not fail the run. Exits 1 when anything is broken, so the scheduled
 * workflow fails and GitHub sends a notification.
 */
import { readdir, readFile, appendFile } from "node:fs/promises";
import path from "node:path";

const CRISES_DIR = "src/data/crises";
const UA = "Mozilla/5.0 (compatible; CrisisHubLinkCheck/1.0; +https://crisis-hub.vercel.app)";
const CONCURRENCY = 8;
const TIMEOUT_MS = 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every checked link with where it appears. */
async function collectLinks() {
  const files = (await readdir(CRISES_DIR)).filter((f) => f.endsWith(".json")).sort();
  const links = new Map();
  const add = (url, where) => {
    if (!url) return;
    if (!links.has(url)) links.set(url, []);
    links.get(url).push(where);
  };
  for (const file of files) {
    const crisis = JSON.parse(await readFile(path.join(CRISES_DIR, file), "utf-8"));
    for (const org of crisis.actions?.donate ?? []) {
      if (typeof org === "object") add(org.url, `${crisis.slug} · donate · ${org.name}`);
    }
    for (const src of crisis.sources ?? []) add(src.url, `${crisis.slug} · source · ${src.title}`);
  }
  return links;
}

/** "ok", "broken" or "unverified", with a short reason. */
async function check(url) {
  let last = { status: "unverified", reason: "no response" };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": UA, Accept: "text/html,*/*" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      res.body?.cancel();
      if (res.ok) return { status: "ok", reason: String(res.status) };
      if (res.status === 404 || res.status === 410) {
        last = { status: "broken", reason: `HTTP ${res.status}` };
      } else {
        return { status: "unverified", reason: `HTTP ${res.status}` };
      }
    } catch (err) {
      const code = err.cause?.code ?? err.name;
      last = code === "ENOTFOUND" || code === "ECONNREFUSED"
        ? { status: "broken", reason: code }
        : { status: "unverified", reason: code };
    }
    await sleep(3000);
  }
  return last;
}

const links = await collectLinks();
const urls = [...links.keys()];
const results = new Map();
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < urls.length) {
      const url = urls[next++];
      results.set(url, await check(url));
    }
  }),
);

const byStatus = (s) => urls.filter((u) => results.get(u).status === s);
const broken = byStatus("broken");
const unverified = byStatus("unverified");
const line = (u) => `- ${u} (${results.get(u).reason}) in ${links.get(u).join("; ")}`;

const report = [
  `## Link check: ${broken.length} broken, ${unverified.length} unverified, ${byStatus("ok").length} ok`,
  "",
  ...(broken.length ? ["### Broken", ...broken.map(line), ""] : []),
  ...(unverified.length ? ["<details><summary>Unverified (blocked or slow, check by hand)</summary>", "", ...unverified.map(line), "", "</details>"] : []),
].join("\n");

console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report + "\n");
process.exit(broken.length ? 1 : 0);
