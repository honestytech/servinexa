import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";

const reservation = net.createServer();
await new Promise((resolve, reject) => {
  reservation.once("error", reject);
  reservation.listen(0, "127.0.0.1", resolve);
});
const address = reservation.address();
assert.ok(address && typeof address !== "string");
const port = address.port;
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));

const child = spawn(process.execPath, ["scripts/start.mjs"], {
  env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", data => { output += data; });
child.stderr.on("data", data => { output += data; });
const closed = new Promise(resolve => child.once("close", resolve));
const base = `http://127.0.0.1:${port}`;
try {
  let html;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Standalone process exited:\n${output}`);
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(1000) });
      assert.equal(response.status, 200);
      html = await response.text();
      break;
    } catch { await delay(200); }
  }
  assert.ok(html, `Standalone server did not become ready:\n${output}`);
  assert.ok(html.includes("Connect to your workspace"), "Login page did not render");
  const assets = [...html.matchAll(/(?:href|src)="([^" ]+\.(?:css|js)(?:\?[^" ]*)?)"/g)].map(match => match[1]);
  assert.ok(assets.some(asset => asset.includes(".css")), "No stylesheet found");
  assert.ok(assets.some(asset => asset.includes(".js")), "No JavaScript found");
  for (const asset of assets) {
    const response = await fetch(new URL(asset.replaceAll("&amp;", "&"), base), { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200, `Asset failed: ${asset}`);
  }
  console.log(`Standalone login HTTP 200; ${assets.length} CSS/JS assets HTTP 200; ephemeral port ${port}.`);
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
  await closed;
  clearTimeout(deadline);
}
