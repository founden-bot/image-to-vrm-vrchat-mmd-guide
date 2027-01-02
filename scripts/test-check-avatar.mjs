import assert from "node:assert/strict";
import { inspectGlbOrVrm, inspectPmx, vrcRank } from "./check-avatar.mjs";

// 1. VRChat rank checks
assert.equal(vrcRank(59118, 2, "pc"), "Good");
assert.equal(vrcRank(59118, 2, "quest"), "Very Poor");
assert.equal(vrcRank(14500, 2, "quest"), "Medium");
assert.equal(vrcRank(7200, 1, "quest"), "Excellent");

// 2. Minimal VRM 1.0 binary check
const vrm1Json = Buffer.from(JSON.stringify({
  asset: { version: "2.0" },
  accessors: [{ count: 12000 }, { count: 36000 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  materials: [{ name: "Body" }],
  skins: [{ joints: Array.from({ length: 52 }, (_, i) => i) }],
  extensions: {
    VRMC_vrm: {
      specVersion: "1.0",
      humanoid: {
        humanBones: Object.fromEntries([
          "hips", "spine", "head",
          "leftUpperArm", "leftLowerArm", "leftHand",
          "rightUpperArm", "rightLowerArm", "rightHand",
          "leftUpperLeg", "leftLowerLeg", "leftFoot",
          "rightUpperLeg", "rightLowerLeg", "rightFoot",
        ].map((b, i) => [b, { node: i }])),
      },
      expressions: {
        preset: { blink: {}, aa: {}, ih: {}, ou: {}, ee: {}, oh: {} },
      },
    },
  },
}));
const padLen = (4 - (vrm1Json.length % 4)) % 4;
const padded = Buffer.concat([vrm1Json, Buffer.alloc(padLen, 0x20)]);
const header = Buffer.alloc(20);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(20 + padded.length, 8);
header.writeUInt32LE(padded.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const r1 = inspectGlbOrVrm(Buffer.concat([header, padded]), "sample.vrm");
assert.equal(r1.format, "VRM 1.0");
assert.equal(r1.triangles, 12000);
assert.equal(r1.missingCoreBones.length, 0);
assert.equal(r1.hasBlink, true);
assert.equal(r1.hasLipSync, true);
assert.equal(r1.vrcPC, "Excellent");
assert.equal(r1.vrcQuest, "Medium");

// 3. Minimal PMX 2.0 binary check (3 vertices, 1 triangle, 1 material)
const parts = [];
const u8 = (v) => Buffer.from([v]);
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const txt = (s) => { const b = Buffer.from(s, "utf8"); return Buffer.concat([i32(b.length), b]); };
parts.push(Buffer.from("PMX ", "ascii"), f32(2.0), u8(8), u8(1), u8(0), u8(1), u8(1), u8(1), u8(1), u8(1), u8(1));
parts.push(txt("テスト"), txt("TestPMX"), txt(""), txt(""));
parts.push(i32(3));
for (let i = 0; i < 3; i++) {
  parts.push(Buffer.alloc(32), u8(0), u8(0), f32(1.0));
}
parts.push(i32(3), u8(0), u8(1), u8(2)); // 1 tri
parts.push(i32(0)); // 0 textures
parts.push(i32(1)); // 1 material
const rPmx = inspectPmx(Buffer.concat(parts), "test.pmx");
assert.equal(rPmx.format, "MMD PMX 2");
assert.equal(rPmx.triangles, 1);
assert.equal(rPmx.materials, 1);

console.log("All 3 validator unit tests passed.");
