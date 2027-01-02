#!/usr/bin/env node
/**
 * check-stl-3mf.mjs — Zero-dependency MIT Binary/ASCII STL & 3MF Manifold, Volume & Build-Plate Validator
 *
 * Inspects .stl (binary or ASCII) and .3mf (ZIP XML 3D/3dmodel.model) files locally in Node.js 18+:
 * - Triangle & vertex counts
 * - Physical bounding box (X x Y x Z in mm)
 * - Signed mesh volume (cm^3), estimated PLA weight (g at 1.24 g/cm^3), estimated SLA resin (mL)
 * - Watertightness & manifold edge audit (open boundary edges, non-manifold edges >2 faces, degenerate tris)
 * - Build-plate fit check (Bambu Lab A1 mini, A1/P1S/X1C, Prusa MK4S, Elegoo Mars 5)
 *
 * Usage: node scripts/check-stl-3mf.mjs <file.stl|file.3mf> [--json]
 * License: MIT — https://almighty.you/stl-printability-checker
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const PLATES = [
  { name: "Bambu Lab A1 mini (FDM)", x: 180, y: 180, z: 180 },
  { name: "Bambu Lab A1 / P1S / X1C (FDM)", x: 256, y: 256, z: 256 },
  { name: "Prusa MK4S (FDM)", x: 250, y: 210, z: 220 },
  { name: "Elegoo Mars 5 (Resin)", x: 143, y: 89, z: 150 },
];

function quantKey(x, y, z) {
  return `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
}

function parseBinaryStl(buf) {
  const triCount = buf.readUInt32LE(80);
  const expected = 84 + triCount * 50;
  if (buf.length < expected) throw new Error(`Truncated binary STL: expected ${expected} bytes, got ${buf.length}`);
  const tris = new Float64Array(triCount * 9);
  for (let i = 0; i < triCount; i++) {
    const o = 84 + i * 50 + 12; // skip normal
    for (let k = 0; k < 9; k++) tris[i * 9 + k] = buf.readFloatLE(o + k * 4);
  }
  return { format: "binary-stl", unitScaleMm: 1, tris };
}

function parseAsciiStl(text) {
  const nums = [];
  const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    nums.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  const triCount = Math.floor(nums.length / 9);
  return { format: "ascii-stl", unitScaleMm: 1, tris: Float64Array.from(nums.slice(0, triCount * 9)) };
}

function isBinaryStl(buf) {
  if (buf.length < 84) return false;
  const triCount = buf.readUInt32LE(80);
  if (84 + triCount * 50 === buf.length) return true;
  const head = buf.subarray(0, 80).toString("utf8").trimStart();
  return !head.startsWith("solid");
}

function extractZipEntry(buf, predicate) {
  // Find End of Central Directory (0x06054b50)
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Invalid 3MF/ZIP: EOCD signature not found");
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdEntries = buf.readUInt16LE(eocd + 10);
  let pos = cdOffset;
  for (let i = 0; i < cdEntries; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const compMethod = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (predicate(name)) {
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const raw = buf.subarray(dataStart, dataStart + compSize);
      if (compMethod === 0) return { name, data: raw };
      if (compMethod === 8) return { name, data: zlib.inflateRawSync(raw) };
      throw new Error(`Unsupported ZIP compression method ${compMethod} for ${name}`);
    }
  }
  return null;
}

function parse3mf(buf) {
  const entry = extractZipEntry(buf, (n) => /\.model$/i.test(n));
  if (!entry) throw new Error("No .model XML found inside 3MF archive");
  const xml = entry.data.toString("utf8");
  const unitMatch = xml.match(/<model[^>]*\bunit="([^"]+)"/i);
  const unit = (unitMatch?.[1] || "millimeter").toLowerCase();
  const unitScaleMm = unit === "meter" ? 1000 : unit === "centimeter" ? 10 : unit === "inch" ? 25.4 : unit === "micron" ? 0.001 : 1;

  // Parse each <mesh> block independently so vertex indices stay scoped to their mesh
  const meshRe = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/gi;
  const allCoords = [];
  let mm;
  while ((mm = meshRe.exec(xml)) !== null) {
    const body = mm[1];
    const verts = [];
    const vRe = /<vertex\b[^>]*\bx="([^"]+)"[^>]*\by="([^"]+)"[^>]*\bz="([^"]+)"/gi;
    let vm;
    while ((vm = vRe.exec(body)) !== null) {
      verts.push([Number(vm[1]) * unitScaleMm, Number(vm[2]) * unitScaleMm, Number(vm[3]) * unitScaleMm]);
    }
    const tRe = /<triangle\b[^>]*\bv1="(\d+)"[^>]*\bv2="(\d+)"[^>]*\bv3="(\d+)"/gi;
    let tm;
    while ((tm = tRe.exec(body)) !== null) {
      const a = verts[Number(tm[1])], b = verts[Number(tm[2])], c = verts[Number(tm[3])];
      if (!a || !b || !c) continue;
      allCoords.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }
  }
  return { format: "3mf", unit, unitScaleMm, modelEntry: entry.name, tris: Float64Array.from(allCoords) };
}

export function analyzeMesh(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const parsed = ext === ".3mf"
    ? parse3mf(buf)
    : isBinaryStl(buf) ? parseBinaryStl(buf) : parseAsciiStl(buf.toString("utf8"));

  const { tris } = parsed;
  const triCount = tris.length / 9;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let signedVolMm3 = 0;
  let degenerateTris = 0;

  const vertIndex = new Map();
  let nextVertId = 0;
  const edgeCounts = new Map();
  const getVid = (x, y, z) => {
    const k = quantKey(x, y, z);
    let id = vertIndex.get(k);
    if (id === undefined) { id = nextVertId++; vertIndex.set(k, id); }
    return id;
  };
  const addEdge = (u, v) => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = `${a}:${b}`;
    edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
  };

  for (let i = 0; i < triCount; i++) {
    const o = i * 9;
    const x1 = tris[o], y1 = tris[o + 1], z1 = tris[o + 2];
    const x2 = tris[o + 3], y2 = tris[o + 4], z2 = tris[o + 5];
    const x3 = tris[o + 6], y3 = tris[o + 7], z3 = tris[o + 8];

    if (x1 < minX) minX = x1; if (x1 > maxX) maxX = x1;
    if (y1 < minY) minY = y1; if (y1 > maxY) maxY = y1;
    if (z1 < minZ) minZ = z1; if (z1 > maxZ) maxZ = z1;
    if (x2 < minX) minX = x2; if (x2 > maxX) maxX = x2;
    if (y2 < minY) minY = y2; if (y2 > maxY) maxY = y2;
    if (z2 < minZ) minZ = z2; if (z2 > maxZ) maxZ = z2;
    if (x3 < minX) minX = x3; if (x3 > maxX) maxX = x3;
    if (y3 < minY) minY = y3; if (y3 > maxY) maxY = y3;
    if (z3 < minZ) minZ = z3; if (z3 > maxZ) maxZ = z3;

    // Cross product for area check & signed tetrahedron volume
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-16) degenerateTris++;

    signedVolMm3 += (x1 * (y2 * z3 - y3 * z2) - y1 * (x2 * z3 - x3 * z2) + z1 * (x2 * y3 - x3 * y2)) / 6;

    const v1 = getVid(x1, y1, z1), v2 = getVid(x2, y2, z2), v3 = getVid(x3, y3, z3);
    if (v1 !== v2 && v2 !== v3 && v3 !== v1) {
      addEdge(v1, v2); addEdge(v2, v3); addEdge(v3, v1);
    }
  }

  let openEdges = 0, nonManifoldEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) openEdges++;
    else if (count > 2) nonManifoldEdges++;
  }

  const dx = +(maxX - minX).toFixed(2);
  const dy = +(maxY - minY).toFixed(2);
  const dz = +(maxZ - minZ).toFixed(2);
  const volumeCm3 = +(Math.abs(signedVolMm3) / 1000).toFixed(2);
  const watertight = triCount > 0 && openEdges === 0 && nonManifoldEdges === 0;
  const fitsPlates = PLATES.map((p) => ({
    plate: p.name,
    fits: dx <= p.x && dy <= p.y && dz <= p.z,
  }));

  return {
    file: path.basename(filePath),
    bytes: buf.length,
    format: parsed.format,
    triangles: triCount,
    uniqueVertices: vertIndex.size,
    dimensionsMm: { x: dx, y: dy, z: dz },
    volumeCm3,
    estPlaGramsSolid: +(volumeCm3 * 1.24).toFixed(1),
    estResinMlSolid: volumeCm3,
    openEdges,
    nonManifoldEdges,
    degenerateTris,
    watertight,
    fitsPlates,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length) {
    console.error("Usage: node scripts/check-stl-3mf.mjs <file.stl|file.3mf> [--json]");
    process.exit(1);
  }
  const results = files.map((f) => analyzeMesh(f));
  if (asJson) {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  } else {
    for (const r of results) {
      console.log(`\n${r.file} (${r.format}, ${(r.bytes / 1024).toFixed(1)} KB)`);
      console.log(`  Triangles: ${r.triangles.toLocaleString()} | Vertices: ${r.uniqueVertices.toLocaleString()}`);
      console.log(`  Size (mm): ${r.dimensionsMm.x} x ${r.dimensionsMm.y} x ${r.dimensionsMm.z}`);
      console.log(`  Volume: ${r.volumeCm3} cm^3 (~${r.estPlaGramsSolid} g solid PLA / ${r.estResinMlSolid} mL resin)`);
      console.log(`  Manifold: ${r.watertight ? "PASS (watertight 2-manifold)" : `WARN (openEdges=${r.openEdges}, nonManifold=${r.nonManifoldEdges})`} | Degenerate tris: ${r.degenerateTris}`);
      console.log(`  Build plates: ${r.fitsPlates.map((p) => `${p.fits ? "OK" : "OVERSIZE"} ${p.plate}`).join(" | ")}`);
    }
  }
}
