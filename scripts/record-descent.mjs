#!/usr/bin/env node
/**
 * Films the descent for one crisis and writes public/video/descent/<slug>.mp4,
 * the version served to phones and to browsers without WebGL.
 *
 * Usage:  node scripts/record-descent.mjs <slug> [--fps 30] [--port 3000]
 *
 * Needs the dev server running (`npm run dev`), Google Chrome, and ffmpeg on
 * PATH (or FFMPEG=/path/to/ffmpeg). The scene clock is stepped by hand, so
 * every frame is rendered fully regardless of how slow the machine is.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const slug = args.find((arg) => !arg.startsWith("--"));
if (!slug) {
  console.error("usage: node scripts/record-descent.mjs <slug>");
  process.exit(1);
}
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const fps = Number(option("fps", 30));
const port = option("port", "3000");
const width = 1280;
const height = 720;
const { DIVE_MS } = await import("../src/components/descent/places.ts").catch(
  () => ({ DIVE_MS: 7500 }),
);
const tailMs = 1800;
const frames = Math.ceil(((DIVE_MS + tailMs) / 1000) * fps);
const ffmpeg = process.env.FFMPEG ?? "ffmpeg";
const chromePath =
  process.env.CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const workDir = join(tmpdir(), `descent-${slug}`);
rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--remote-debugging-port=9344",
    `--user-data-dir=${join(workDir, "profile")}`,
    `--window-size=${width},${height}`,
    "--hide-scrollbars",
    "--no-first-run",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let targets;
for (let i = 0; i < 40; i++) {
  try {
    targets = (await (await fetch("http://127.0.0.1:9344/json")).json()).filter(
      (target) => target.type === "page",
    );
    if (targets.length) break;
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 500));
}
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const i = ++id;
    pending.set(i, resolve);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message.result);
    pending.delete(message.id);
  }
};
await new Promise((resolve) => (ws.onopen = resolve));
await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width,
  height,
  deviceScaleFactor: 1,
  mobile: false,
});
const evaluate = async (expression) =>
  (
    await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
  ).result.value;

await send("Page.navigate", {
  url: `http://localhost:${port}/descent-record/${slug}`,
});
process.stdout.write("waiting for tiles");
for (let i = 0; i < 120; i++) {
  if (await evaluate("window.__descentReady === true")) break;
  process.stdout.write(".");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
console.log();
if (!(await evaluate("window.__descentReady === true"))) {
  console.error("scene never became ready");
  chrome.kill();
  process.exit(1);
}

for (let frame = 0; frame < frames; frame++) {
  const ms = (frame / fps) * 1000;
  await evaluate(`window.__descentSeek(${ms})`);
  // Two animation frames so the new camera position is drawn before capture.
  await evaluate(
    "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))",
  );
  const shot = await send("Page.captureScreenshot", {
    format: "jpeg",
    quality: 95,
  });
  writeFileSync(
    join(workDir, `frame-${String(frame).padStart(4, "0")}.jpg`),
    Buffer.from(shot.data, "base64"),
  );
  if (frame % fps === 0) process.stdout.write(`${Math.round(ms / 1000)}s `);
}
console.log();
chrome.kill();

mkdirSync("public/video/descent", { recursive: true });
const output = `public/video/descent/${slug}.mp4`;
const result = spawnSync(
  ffmpeg,
  [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    join(workDir, "frame-%04d.jpg"),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "main",
    "-crf",
    "27",
    "-maxrate",
    "2.2M",
    "-bufsize",
    "4.4M",
    "-movflags",
    "+faststart",
    output,
  ],
  { stdio: "inherit" },
);
if (result.status !== 0) {
  console.error(`ffmpeg failed; frames kept in ${workDir}`);
  process.exit(1);
}
rmSync(workDir, { recursive: true, force: true });
console.log(`wrote ${output}`);
