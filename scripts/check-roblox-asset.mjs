#!/usr/bin/env node
/**
 * Zero-dependency Roblox Studio 3D asset & .rbxm KeyframeSequence validator.
 * Checks GLB triangle counts against Roblox Studio caps (4k UGC / 10k custom avatar / 20k MeshPart),
 * verifies skin/rig presence, and inspects binary .rbxm headers for KeyframeSequence / R15 tracks.
 * License: MIT
 */
import fs from "node:fs";
import path from "node:path";

export const ROBLOX_LIMITS = {
  ugcAccessoryTris: 4000,
  customAvatarTris: 10000,
  meshPartTris: 20000,
};

const RBXM_MAGIC = Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]);

export function inspectRbxmBuffer(buf) {
  const errors = [];
  if (buf.length < 32) {
    return { ok: false, format: "rbxm", bytes: buf.length, errors: ["File too small to be a valid binary .rbxm (<32 bytes)"] };
  }
  const hasMagic = buf.subarray(0, 14).equals(RBXM_MAGIC);
  if (!hasMagic) {
    errors.push("Missing binary Roblox .rbxm header (<roblox!\\x89\\xff\\x0d\\x0a\\x1a\\x0a>)");
  }
  const version = buf.readUInt16LE(14);
  const classCount = buf.readInt32LE(16);
  const instanceCount = buf.readInt32LE(20);
  const ascii = buf.toString("latin1");
  const hasKeyframeSequence = ascii.includes("KeyframeSequence");
  const hasR15Limbs = ["UpperTorso", "LowerTorso", "LeftUpperArm", "RightUpperArm"].some((n) => ascii.includes(n));
  const hasR6Limbs = ["Torso", "Left Arm", "Right Arm"].some((n) => ascii.includes(n));
  if (classCount <= 0 || instanceCount <= 0) {
    errors.push(`Invalid header counts: classes=${classCount}, instances=${instanceCount}`);
  }
  return {
    ok: errors.length === 0,
    format: "rbxm",
    bytes: buf.length,
    version,
    classCount,
    instanceCount,
    hasKeyframeSequence,
    detectedRig: hasR15Limbs ? "R15" : hasR6Limbs ? "R6" : "custom-or-compressed",
    errors,
  };
}

export function inspectGlbBuffer(buf) {
  const errors = [];
  if (buf.length < 20) {
    return { ok: false, format: "glb", bytes: buf.length, errors: ["File too small to be a valid GLB"] };
  }
  const magic = buf.toString("ascii", 0, 4);
  if (magic !== "glTF") {
    return { ok: false, format: "glb", bytes: buf.length, errors: [`Invalid GLB magic: ${magic}`] };
  }
  const version = buf.readUInt32LE(4);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.toString("ascii", 16, 20);
  if (chunkType !== "JSON" || 20 + chunkLen > buf.length) {
    return { ok: false, format: "glb", bytes: buf.length, errors: ["Malformed GLB JSON chunk"] };
  }
  const json = JSON.parse(buf.toString("utf8", 20, 20 + chunkLen));
  const accessors = json.accessors ?? [];
  const meshes = json.meshes ?? [];
  let totalTriangles = 0;
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const mode = prim.mode ?? 4;
      if (mode !== 4) continue;
      if (typeof prim.indices === "number" && accessors[prim.indices]) {
        totalTriangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
      } else if (typeof prim.attributes?.POSITION === "number" && accessors[prim.attributes.POSITION]) {
        totalTriangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
      }
    }
  }
  const skinCount = (json.skins ?? []).length;
  const animationCount = (json.animations ?? []).length;
  const jointCount = (json.skins ?? []).reduce((sum, s) => sum + (s.joints?.length ?? 0), 0);
  const fitsUgc = totalTriangles <= ROBLOX_LIMITS.ugcAccessoryTris;
  const fitsCustomAvatar = totalTriangles <= ROBLOX_LIMITS.customAvatarTris;
  const fitsMeshPart = totalTriangles <= ROBLOX_LIMITS.meshPartTris;
  if (!fitsMeshPart) {
    errors.push(`Triangle count (${totalTriangles}) exceeds Roblox Studio 20,000-triangle MeshPart cap. Reduce polygons before importing.`);
  }
  return {
    ok: errors.length === 0,
    format: "glb",
    version,
    bytes: buf.length,
    meshes: meshes.length,
    totalTriangles,
    skinCount,
    jointCount,
    animationCount,
    fitsUgc,
    fitsCustomAvatar,
    fitsMeshPart,
    errors,
  };
}

export function inspectFile(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".rbxm") return inspectRbxmBuffer(buf);
  if (ext === ".glb") return inspectGlbBuffer(buf);
  return { ok: false, format: ext || "unknown", bytes: buf.length, errors: [`Unsupported extension "${ext}". Pass a .glb or .rbxm file.`] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: node scripts/check-roblox-asset.mjs <character.glb | animations.rbxm>");
    process.exit(2);
  }
  const report = inspectFile(target);
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}
