#!/usr/bin/env node
/**
 * Zero-dependency binary validator for VRM 0.x, VRM 1.0, VRMA 1.0, glTF/GLB, and MMD PMX 2.0/2.1 avatars.
 * Verifies VRChat PC/Quest performance budgets, humanoid bones, lip-sync & blink blendshapes,
 * texture formats, and Draco compression in <50ms without Blender or Unity.
 * MIT License - Almighty (https://almighty.you)
 */
import fs from "node:fs";
import path from "node:path";

export const CORE_HUMANOID_BONES = [
  "hips", "spine", "head",
  "leftUpperArm", "leftLowerArm", "leftHand",
  "rightUpperArm", "rightLowerArm", "rightHand",
  "leftUpperLeg", "leftLowerLeg", "leftFoot",
  "rightUpperLeg", "rightLowerLeg", "rightFoot",
];

export function vrcRank(tris, materials, platform) {
  if (platform === "quest") {
    if (tris <= 7500 && materials <= 1) return "Excellent";
    if (tris <= 10000 && materials <= 1) return "Good";
    if (tris <= 15000 && materials <= 2) return "Medium";
    if (tris <= 20000 && materials <= 4) return "Poor";
    return "Very Poor";
  }
  if (tris <= 32000 && materials <= 4) return "Excellent";
  if (tris <= 70000 && materials <= 8) return "Good";
  if (tris <= 70000 && materials <= 16) return "Medium";
  if (tris <= 70000 && materials <= 32) return "Poor";
  return "Very Poor";
}

export function inspectGlbOrVrm(buf, filePath) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("Not a valid GLB/VRM/VRMA binary (missing glTF magic header)");
  }
  const version = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error("First GLB chunk is not JSON");
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));

  const accessors = gltf.accessors || [];
  let triangles = 0;
  let vertices = 0;
  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const mode = prim.mode ?? 4;
      if (prim.attributes?.POSITION !== undefined) {
        vertices += accessors[prim.attributes.POSITION]?.count || 0;
      }
      if (mode === 4) {
        if (prim.indices !== undefined) {
          triangles += Math.floor((accessors[prim.indices]?.count || 0) / 3);
        } else if (prim.attributes?.POSITION !== undefined) {
          triangles += Math.floor((accessors[prim.attributes.POSITION]?.count || 0) / 3);
        }
      }
    }
  }

  const materials = (gltf.materials || []).length;
  const skins = gltf.skins || [];
  const joints = skins.reduce((max, s) => Math.max(max, (s.joints || []).length), 0);
  const extensions = gltf.extensionsUsed || [];
  const hasDraco = extensions.includes("KHR_draco_mesh_compression");
  const mimeTypes = [...new Set((gltf.images || []).map((i) => i.mimeType || "external"))];

  const ext = gltf.extensions || {};
  let format = "GLB (glTF " + version + ")";
  let vrmVersion = null;
  let humanoidBones = [];
  let expressions = [];
  let animationClips = (gltf.animations || []).length;

  if (ext.VRMC_vrm_animation) {
    format = "VRMA " + (ext.VRMC_vrm_animation.specVersion || "1.0");
    vrmVersion = ext.VRMC_vrm_animation.specVersion || "1.0";
    humanoidBones = Object.keys(ext.VRMC_vrm_animation.humanoid?.humanBones || {});
    expressions = Object.keys(ext.VRMC_vrm_animation.expressions?.preset || {});
  } else if (ext.VRMC_vrm) {
    format = "VRM 1.0";
    vrmVersion = ext.VRMC_vrm.specVersion || "1.0";
    humanoidBones = Object.keys(ext.VRMC_vrm.humanoid?.humanBones || {});
    expressions = Object.keys(ext.VRMC_vrm.expressions?.preset || {});
  } else if (ext.VRM) {
    format = "VRM 0.x";
    vrmVersion = ext.VRM.specVersion || "0.0";
    humanoidBones = (ext.VRM.humanoid?.humanBones || []).map((b) => b.bone).filter(Boolean);
    expressions = (ext.VRM.blendShapeMaster?.blendShapeGroups || [])
      .map((g) => (g.presetName || g.name || "").toLowerCase())
      .filter(Boolean);
  }

  const boneSet = new Set(humanoidBones.map((b) => b.toLowerCase()));
  const missingCoreBones = vrmVersion && !ext.VRMC_vrm_animation
    ? CORE_HUMANOID_BONES.filter((b) => !boneSet.has(b.toLowerCase()))
    : [];

  const exprSet = new Set(expressions.map((e) => e.toLowerCase()));
  const hasBlink =
    exprSet.has("blink") ||
    (exprSet.has("blink_l") && exprSet.has("blink_r")) ||
    (exprSet.has("blinkleft") && exprSet.has("blinkright"));
  const vowelKeys0 = ["a", "i", "u", "e", "o"];
  const vowelKeys1 = ["aa", "ih", "ou", "ee", "oh"];
  const hasLipSync =
    vowelKeys0.every((k) => exprSet.has(k)) ||
    vowelKeys1.every((k) => exprSet.has(k));

  return {
    file: path.basename(filePath),
    sizeMB: +(buf.length / (1024 * 1024)).toFixed(2),
    format,
    vrmVersion,
    vertices,
    triangles,
    materials,
    joints,
    humanoidBones: humanoidBones.length,
    missingCoreBones,
    expressions: expressions.length,
    hasBlink,
    hasLipSync,
    animationClips,
    draco: hasDraco,
    textures: (gltf.images || []).length,
    mimeTypes,
    vrcPC: triangles > 0 ? vrcRank(triangles, materials, "pc") : "N/A",
    vrcQuest: triangles > 0 ? vrcRank(triangles, materials, "quest") : "N/A",
  };
}

export function inspectPmx(buf, filePath) {
  if (buf.length < 20 || buf.subarray(0, 4).toString("ascii") !== "PMX ") {
    throw new Error("Not a valid PMX binary (missing PMX header)");
  }
  const version = +buf.readFloatLE(4).toFixed(1);
  const globalsCount = buf.readUInt8(8);
  const encoding = buf.readUInt8(9) === 0 ? "utf16le" : "utf8";
  const addUv = buf.readUInt8(10);
  const vertexIdxSize = buf.readUInt8(11);
  const texIdxSize = buf.readUInt8(12);
  const matIdxSize = buf.readUInt8(13);
  const boneIdxSize = buf.readUInt8(14);
  let off = 9 + globalsCount;

  const readText = () => {
    const len = buf.readInt32LE(off);
    off += 4;
    const s = buf.subarray(off, off + len).toString(encoding);
    off += len;
    return s;
  };
  const nameJp = readText();
  const nameEn = readText();
  readText();
  readText();

  const vertices = buf.readInt32LE(off);
  off += 4;
  for (let i = 0; i < vertices; i++) {
    off += 12 + 12 + 8 + addUv * 16;
    const wType = buf.readUInt8(off++);
    if (wType === 0) off += boneIdxSize;
    else if (wType === 1) off += boneIdxSize * 2 + 4;
    else if (wType === 2 || wType === 4) off += boneIdxSize * 4 + 16;
    else if (wType === 3) off += boneIdxSize * 2 + 4 + 36;
    off += 4;
  }
  const surfaceIndices = buf.readInt32LE(off);
  off += 4 + surfaceIndices * vertexIdxSize;
  const triangles = Math.floor(surfaceIndices / 3);
  const textures = buf.readInt32LE(off);
  off += 4;
  for (let i = 0; i < textures; i++) readText();
  const materials = buf.readInt32LE(off);
  return {
    file: path.basename(filePath),
    sizeMB: +(buf.length / (1024 * 1024)).toFixed(2),
    format: `MMD PMX ${version}`,
    vrmVersion: null,
    name: nameEn || nameJp || path.basename(filePath),
    vertices,
    triangles,
    materials,
    joints: null,
    humanoidBones: null,
    missingCoreBones: [],
    expressions: null,
    hasBlink: null,
    hasLipSync: null,
    animationClips: 0,
    draco: false,
    textures,
    mimeTypes: [],
    vrcPC: vrcRank(triangles, materials, "pc"),
    vrcQuest: vrcRank(triangles, materials, "quest"),
  };
}

export function inspectFile(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.subarray(0, 4).toString("ascii") === "PMX ") return inspectPmx(buf, filePath);
  return inspectGlbOrVrm(buf, filePath);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const asMd = args.includes("--md");
  const files = args.filter((a) => !a.startsWith("--"));

  if (files.length === 0) {
    console.error("Usage: check-avatar <file.vrm|file.vrma|file.glb|file.pmx> [...] [--json | --md]");
    process.exit(1);
  }

  const rows = files.map(inspectFile);
  if (asJson) {
    console.log(JSON.stringify(rows, null, 2));
  } else if (asMd) {
    console.log("| File | Format | Size (MB) | Triangles | Materials | Joints / Humanoid | Blink & Lip-Sync | VRChat PC | VRChat Quest |");
    console.log("| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |");
    for (const r of rows) {
      const bones = r.vrmVersion ? `${r.joints} / ${r.humanoidBones} VRM` : `${r.joints ?? "-"}`;
      const face = r.format.startsWith("VRMA")
        ? `${r.animationClips} clip (${r.humanoidBones} bones)`
        : r.vrmVersion
          ? `${r.hasBlink ? "Blink" : "No blink"}, ${r.hasLipSync ? "5-vowel lip-sync" : "No lip-sync"} (${r.expressions})`
          : "N/A";
      console.log(`| ${r.file} | ${r.format} | ${r.sizeMB} | ${r.triangles.toLocaleString()} | ${r.materials} | ${bones} | ${face} | ${r.vrcPC} | ${r.vrcQuest} |`);
    }
  } else {
    for (const r of rows) {
      console.log(`${r.file} [${r.format}] ${r.sizeMB} MB | ${r.triangles.toLocaleString()} tris | ${r.materials} mats | ${r.joints ?? "-"} joints | VRM bones: ${r.humanoidBones ?? "-"} | exprs: ${r.expressions ?? "-"} (blink=${r.hasBlink}, lipSync=${r.hasLipSync}) | VRC PC=${r.vrcPC}, Quest=${r.vrcQuest}`);
    }
  }
}
