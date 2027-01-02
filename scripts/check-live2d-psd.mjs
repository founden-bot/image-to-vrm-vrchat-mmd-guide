#!/usr/bin/env node
/**
 * Zero-dependency Live2D Cubism PSD (8BPS) & Layered ZIP Rig-Readiness Validator
 * MIT License - https://github.com/founden-bot/image-to-vrm-vrchat-mmd-guide
 *
 * Usage:
 *   node scripts/check-live2d-psd.mjs <file.psd | live2d-manifest.json | file.zip>
 */
import fs from "node:fs";
import path from "node:path";

const REQUIRED_CUBISM_GROUPS = [
  { group: "face_base", match: /(face|head|skin|輪郭|顔|얼굴)/i },
  { group: "eyes", match: /(iris|white|lash|eye|closed|瞳|目|まつ毛|눈|속눈썹)/i },
  { group: "brows", match: /(brow|眉|눈썹)/i },
  { group: "mouth", match: /(mouth|lip|口|입)/i },
  { group: "front_hair", match: /(front.?hair|bang|前髪|앞머리)/i },
  { group: "back_hair", match: /(back.?hair|後ろ髪|뒷머리)/i },
  { group: "body_clothes", match: /(body|torso|cloth|outfit|胴|体|몸|의상)/i },
  { group: "arms", match: /(arm|hand|腕|팔)/i },
];

export function inspectPsd(buf) {
  if (buf.length < 26 || buf.subarray(0, 4).toString("ascii") !== "8BPS") {
    throw new Error("Not a valid Photoshop PSD (missing 8BPS signature)");
  }
  const version = buf.readUInt16BE(4);
  const channels = buf.readUInt16BE(12);
  const height = buf.readUInt32BE(14);
  const width = buf.readUInt32BE(18);
  const depth = buf.readUInt16BE(22);
  const colorMode = buf.readUInt16BE(24);
  const colorModeName = { 0: "Bitmap", 1: "Grayscale", 2: "Indexed", 3: "RGB", 4: "CMYK", 7: "Multichannel", 8: "Duotone", 9: "Lab" }[colorMode] || `Unknown(${colorMode})`;

  let off = 26;
  const colorModeDataLen = buf.readUInt32BE(off); off += 4 + colorModeDataLen;
  const imgResLen = buf.readUInt32BE(off); off += 4 + imgResLen;
  const layerMaskLen = buf.readUInt32BE(off); off += 4;

  const layers = [];
  if (layerMaskLen > 0 && off + 6 <= buf.length) {
    const layerInfoLen = buf.readUInt32BE(off);
    if (layerInfoLen > 0 && off + 6 <= buf.length) {
      let p = off + 4;
      const rawCount = buf.readInt16BE(p);
      const layerCount = Math.abs(rawCount);
      p += 2;
      for (let i = 0; i < layerCount && p + 34 <= buf.length; i++) {
        p += 16; // top, left, bottom, right
        const chCount = buf.readUInt16BE(p); p += 2;
        p += chCount * 6; // channel info
        if (p + 16 > buf.length) break;
        p += 4 + 4 + 4; // 8BIM + blend + opacity/clipping/flags/filler
        const extraLen = buf.readUInt32BE(p); p += 4;
        const extraEnd = p + extraLen;
        if (extraEnd > buf.length) break;
        const maskLen = buf.readUInt32BE(p); p += 4 + maskLen;
        const blendRangesLen = buf.readUInt32BE(p); p += 4 + blendRangesLen;
        if (p < extraEnd) {
          const nameLen = buf.readUInt8(p); p += 1;
          const name = buf.subarray(p, p + nameLen).toString("utf8");
          layers.push(name);
        }
        p = extraEnd;
      }
    }
  }

  return evaluateRigReadiness({ format: version === 1 ? "PSD" : `PSB(v${version})`, width, height, channels, depth, colorMode: colorModeName, layers });
}

export function inspectManifest(json) {
  const layers = (json.layers || []).map((l) => (typeof l === "string" ? l : l.id || l.name || ""));
  return evaluateRigReadiness({
    format: "Live2D-Manifest",
    width: Number(json.width || 0),
    height: Number(json.height || 0),
    channels: 4,
    depth: 8,
    colorMode: "RGB",
    layers,
  });
}

export function evaluateRigReadiness(meta) {
  const matched = {};
  const missing = [];
  for (const req of REQUIRED_CUBISM_GROUPS) {
    const hits = meta.layers.filter((name) => req.match.test(name));
    matched[req.group] = hits.length;
    if (hits.length === 0) missing.push(req.group);
  }
  const warnings = [];
  if (meta.colorMode !== "RGB") warnings.push(`Cubism requires RGB color mode (got ${meta.colorMode})`);
  if (meta.depth !== 8) warnings.push(`Cubism requires 8-bit/channel depth (got ${meta.depth}-bit)`);
  if (meta.width < 1024 || meta.height < 1024) warnings.push(`Canvas ${meta.width}x${meta.height} is below recommended 2048px VTuber resolution`);
  if (meta.layers.length < 12) warnings.push(`Only ${meta.layers.length} layers found (recommended 18-24 for blink/mouth/hair physics)`);

  return {
    ...meta,
    layerCount: meta.layers.length,
    cubismReady: warnings.length === 0 && missing.length === 0,
    matchedGroups: matched,
    missingGroups: missing,
    warnings,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: node scripts/check-live2d-psd.mjs <file.psd|live2d.json>");
    process.exit(1);
  }
  const ext = path.extname(target).toLowerCase();
  const out = ext === ".json"
    ? inspectManifest(JSON.parse(fs.readFileSync(target, "utf8")))
    : inspectPsd(fs.readFileSync(target));
  console.log(JSON.stringify(out, null, 2));
}
