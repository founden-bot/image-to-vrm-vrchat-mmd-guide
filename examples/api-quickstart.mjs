#!/usr/bin/env node
/**
 * Almighty 3D REST API & Keyless HTTP 402 Quickstart (Node.js 18+, zero dependencies).
 *
 * Modes:
 *   1) Inspect keyless HTTP 402 pay-per-call challenge ($1.00 USDC, no API key needed):
 *        node examples/api-quickstart.mjs probe-402
 *   2) Check your credit balance (requires ALMIGHTY_API_KEY from https://almighty.you/app/api):
 *        ALMIGHTY_API_KEY=alm_... node examples/api-quickstart.mjs balance
 *   3) Generate a textured PBR GLB/FBX/STL 3D model from text:
 *        ALMIGHTY_API_KEY=alm_... node examples/api-quickstart.mjs generate "stylized iron lantern with brass trim"
 *   4) Generate a 65-bone rigged 3D character (VRM 1.0, VRM 0.x, FBX, PMX, GLB, STL) from an image URL:
 *        ALMIGHTY_API_KEY=alm_... node examples/api-quickstart.mjs character https://almighty.you/samples/orc-cook/poster.webp
 */

const BASE = "https://almighty.you";
const API_KEY = process.env.ALMIGHTY_API_KEY || "";
const [cmd = "probe-402", arg = "stylized medieval iron lantern with warm brass trim"] = process.argv.slice(2);

async function probe402() {
  const res = await fetch(`${BASE}/api/v1/generate-3d`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: arg }),
  });
  console.log("HTTP status:", res.status);
  console.log("WWW-Authenticate:", res.headers.get("www-authenticate"));
  console.log("Body:", JSON.stringify(await res.json(), null, 2));
}

async function checkBalance() {
  if (!API_KEY) throw new Error("Set ALMIGHTY_API_KEY (create one at https://almighty.you/app/api)");
  const res = await fetch(`${BASE}/api/v1/account`, {
    headers: { Authorization: `Bearer ${API_KEY}` },
  });
  console.log(JSON.stringify(await res.json(), null, 2));
}

async function generateModel(prompt) {
  if (!API_KEY) throw new Error("Set ALMIGHTY_API_KEY (create one at https://almighty.you/app/api)");
  const start = await fetch(`${BASE}/api/v1/generate-3d`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ prompt }),
  });
  const job = await start.json();
  if (!start.ok) throw new Error(`HTTP ${start.status}: ${JSON.stringify(job)}`);
  console.log("Queued:", job);

  const pollUrl = job.status_url || `${BASE}/api/v1/generate-3d/${job.job_id}`;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const poll = await fetch(pollUrl, { headers: { Authorization: `Bearer ${API_KEY}` } });
    const data = await poll.json();
    console.log(`[${i + 1}] status=${data.status}`);
    if (data.status === "completed" || data.status === "ready") {
      console.log("Downloads:", JSON.stringify(data, null, 2));
      return;
    }
    if (data.status === "failed") throw new Error(JSON.stringify(data));
  }
}

async function generateCharacter(imageUrl) {
  if (!API_KEY) throw new Error("Set ALMIGHTY_API_KEY (create one at https://almighty.you/app/api)");
  const start = await fetch(`${BASE}/api/v1/characters`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ image_url: imageUrl }),
  });
  const job = await start.json();
  if (!start.ok) throw new Error(`HTTP ${start.status}: ${JSON.stringify(job)}`);
  console.log("Character job queued:", job);
}

if (cmd === "probe-402") await probe402();
else if (cmd === "balance") await checkBalance();
else if (cmd === "generate") await generateModel(arg);
else if (cmd === "character") await generateCharacter(arg);
else console.error("Unknown command. Use: probe-402 | balance | generate | character");
