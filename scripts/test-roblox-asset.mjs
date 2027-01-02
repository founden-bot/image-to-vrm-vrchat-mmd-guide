import assert from "node:assert/strict";
import { inspectGlbBuffer, inspectRbxmBuffer } from "./check-roblox-asset.mjs";

function makeGlb(jsonObj) {
  const jsonBuf = Buffer.from(JSON.stringify(jsonObj), "utf8");
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  const padded = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + padded.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write("JSON", 16, "ascii");
  return Buffer.concat([header, padded]);
}

function makeRbxm(payloadText) {
  const header = Buffer.alloc(32);
  Buffer.from([0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt16LE(0, 14);
  header.writeInt32LE(2, 16);
  header.writeInt32LE(5, 20);
  return Buffer.concat([header, Buffer.from(payloadText, "latin1")]);
}

// 1. Valid 8,660-tri rigged GLB fits custom avatar & MeshPart
const okGlb = inspectGlbBuffer(makeGlb({
  asset: { version: "2.0" },
  accessors: [{ count: 8660 * 3 }],
  meshes: [{ primitives: [{ indices: 0, mode: 4 }] }],
  skins: [{ joints: [0, 1, 2, 3] }],
  animations: [{ name: "Walk" }],
}));
assert.equal(okGlb.ok, true);
assert.equal(okGlb.totalTriangles, 8660);
assert.equal(okGlb.fitsCustomAvatar, true);
assert.equal(okGlb.fitsMeshPart, true);
assert.equal(okGlb.fitsUgc, false);

// 2. Oversized 28,000-tri GLB flagged
const bigGlb = inspectGlbBuffer(makeGlb({
  asset: { version: "2.0" },
  accessors: [{ count: 28000 * 3 }],
  meshes: [{ primitives: [{ indices: 0, mode: 4 }] }],
}));
assert.equal(bigGlb.ok, false);
assert.equal(bigGlb.fitsMeshPart, false);

// 3. Valid R15 .rbxm KeyframeSequence detected
const okRbxm = inspectRbxmBuffer(makeRbxm("INSTKeyframeSequenceUpperTorsoLowerTorsoEND"));
assert.equal(okRbxm.ok, true);
assert.equal(okRbxm.hasKeyframeSequence, true);
assert.equal(okRbxm.detectedRig, "R15");

// 4. Invalid .rbxm header rejected
const badRbxm = inspectRbxmBuffer(Buffer.alloc(40, 0x41));
assert.equal(badRbxm.ok, false);

console.log("ALL 4 ROBLOX ASSET VALIDATOR TESTS PASSED");
