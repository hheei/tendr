// @ts-check
// From the text of a structure file to atoms, bonds and cell, and from there to what a Scene3D shows.
// The formats are read by 3Dmol.js (plugins/vendor).
import { conversionMatrix3, parsers } from "../vendor/3dmol-parsers.js";
import { elementLook, symbolOf } from "./elements.js";

/**
 * @typedef {[number, number, number]} Vec
 * @typedef {{ elems: string[], at: Float32Array, bonds: Int32Array | null, edges: Float32Array }} Model
 * Packed, as every step of a trajectory that was shown is kept: `at` has x y z of each atom after each other,
 * `bonds` two atoms each, null where they were not asked for; `edges` are those of the cell, two places each.
 */

const STRUCTURES = /** @type {const} */ ([
  ["vasp", /^(?:POSCAR|CONTCAR)|\.(?:vasp|poscar)$/i],
  ["xyz", /\.(?:xyz|extxyz)$/i],
  ["cif", /\.cif$/i],
  ["cube", /\.cube$/i],
  ["pdb", /\.pdb$/i],
  ["sdf", /\.(?:sdf|mol)$/i],
  ["mol2", /\.mol2$/i],
  ["gro", /\.gro$/i],
  ["lammpstrj", /\.lammpstrj$/i],
]);
// Scripts are often named after what they make: POSCAR_strain.py.
const SCRIPT = /\.(?:py|sh|txt|md|json|png|jpg|csv|log|in|out|gz|zst|tar|zip)$/i;

/** @param {string} name */
export const structureKind = (name) => (SCRIPT.test(name) ? null : STRUCTURES.find(([, rx]) => rx.test(name))?.[0] ?? null);

/** The text of each step of a trajectory, still unread; other formats are one. A last step that was cut
 *  off is left out. @param {string} kind @param {string} text @param {boolean} cut */
export function splitFrames(kind, text, cut) {
  if (kind === "lammpstrj") {
    const frames = text.split(/^(?=ITEM: TIMESTEP)/m).filter((f) => f.startsWith("ITEM"));
    return cut && frames.length > 1 ? frames.slice(0, -1) : frames;
  }
  if (kind !== "xyz") return [text];
  const frames = [];
  let at = /** @type {RegExpExecArray} */ (/^\s*/.exec(text))[0].length;
  while (at < text.length) {
    const count = parseInt(text.slice(at, at + 20), 10);
    if (!(count > 0)) break;
    let end = at;
    for (let line = 0; line < count + 2; line++) {
      const next = text.indexOf("\n", end);
      if (next < 0) {
        if (cut || line < count + 1 || end >= text.length) return frames;
        end = text.length;
      } else end = next + 1;
    }
    frames.push(text.slice(at, end));
    at = end;
  }
  return frames;
}

// 3Dmol takes the first four columns of an XYZ for the element's symbol, x, y and z. An extended one may have
// others there, and some programs write atomic numbers.
function orderColumns(frame) {
  const properties = /Properties\s*=\s*"?([^\s"]+)/i.exec(frame.slice(0, 20_000))?.[1].split(":") ?? [];
  let column = 0, species = -1, pos = -1;
  for (let i = 0; i + 2 < properties.length; i += 3) {
    const name = properties[i].toLowerCase();
    if (name === "species" || name === "element" || name === "symbol") species = column;
    if (name === "pos" || name === "positions") pos = column;
    column += Number(properties[i + 2]);
  }
  if (species < 0 || pos < 0) [species, pos] = [0, 1];
  const numbered = /^\d+$/.test(frame.split(/\r?\n/, 3)[2]?.trim().split(/\s+/)[species] ?? "");
  if (species === 0 && pos === 1 && !numbered) return frame;
  return frame.trimEnd().split(/\r?\n/).map((line, i) => {
    if (i < 2) return line;
    const c = line.trim().split(/\s+/);
    return [symbolOf(c[species]), c[pos], c[pos + 1], c[pos + 2]].join(" ");
  }).join("\n");
}

/** The cell as origin and three vectors. @returns {{ origin: Vec, vectors: Vec[] } | null} */
function cellOf(cryst, kind) {
  if (!cryst) return null;
  const zero = /** @type {Vec} */ ([0, 0, 0]);
  const columns = (e, step) => [0, 1, 2].map((i) => /** @type {Vec} */ ([e[i * step], e[i * step + 1], e[i * step + 2]]));
  let cell = null;
  if (cryst.size) { // a cube file: the vectors are those of one voxel
    const n = [cryst.size.x, cryst.size.y, cryst.size.z];
    const { matrix4, unit, origin } = cryst;
    const voxel = matrix4 ? columns(matrix4.elements, 4) : [[unit.x, 0, 0], [0, unit.y, 0], [0, 0, unit.z]];
    const from = matrix4 ? [matrix4.elements[12], matrix4.elements[13], matrix4.elements[14]] : [origin.x, origin.y, origin.z];
    cell = { origin: /** @type {Vec} */ (from), vectors: voxel.map((v, i) => /** @type {Vec} */ (v.map((x) => x * n[i]))) };
  } else if (cryst.matrix) {
    const e = cryst.matrix.elements;
    // 3Dmol lays the vectors of a POSCAR the other way round.
    const vectors = kind === "vasp" ? [0, 1, 2].map((i) => /** @type {Vec} */ ([e[i], e[i + 3], e[i + 6]])) : columns(e, 3);
    cell = { origin: zero, vectors };
  } else if (cryst.a > 1 || cryst.b > 1 || cryst.c > 1) { // 1 1 1 is how a PDB says "none"
    cell = { origin: zero, vectors: columns(conversionMatrix3(cryst.a, cryst.b, cryst.c, cryst.alpha, cryst.beta, cryst.gamma).elements, 3) };
  }
  return cell && cell.vectors.flat().every(Number.isFinite) ? cell : null;
}

const add = (a, b) => /** @type {Vec} */ ([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);

/** Names a place in the cell, the same for its copies in other cells. To half a percent of its length. @param {{ vectors: Vec[] }} cell */
function cellPlace({ vectors: [a, b, c] }) {
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const across = [cross(b, c), cross(c, a), cross(a, b)], volume = dot(a, across[0]);
  return (at) => across.map((n) => ((Math.round(dot(at, n) / volume * 200) % 200) + 200) % 200).join();
}

/** Reads one step. Throws when there are no atoms in it. To find the bonds takes ten times as long as the rest.
 *  @param {string} kind @param {string} frame @param {boolean} [withBonds] @returns {Model} */
export function readModel(kind, frame, withBonds = true) {
  const parsed = parsers[kind](kind === "xyz" ? orderColumns(frame) : frame, {
    assignBonds: withBonds, noComputeSecondaryStructure: true,
    // A CIF holds only the atoms that symmetry does not repeat.
    ...(kind === "cif" ? { doAssembly: true, duplicateAssemblyAtoms: true, normalizeAssembly: true } : {}),
  });
  const raw = parsed[0] ?? [];
  const cell = cellOf(parsed.modelData?.[0]?.cryst, kind);
  // Symmetry puts an atom on a special position there several times, some of them a whole cell further.
  const place = kind === "cif" && cell ? cellPlace(cell) : null;
  const kept = new Map(), index = [];
  const elems = /** @type {string[]} */ ([]), places = /** @type {number[]} */ ([]);
  raw.forEach((a, i) => {
    if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) throw new Error("not a structure");
    const key = place ? place([a.x, a.y, a.z]) : i;
    if (!kept.has(key)) {
      kept.set(key, elems.length);
      elems.push(String(a.elem ?? "X"));
      places.push(a.x, a.y, a.z);
    }
    index[i] = kept.get(key);
  });
  if (!elems.length) throw new Error("no atoms");

  const seen = new Set();
  const bonds = /** @type {number[]} */ ([]);
  if (withBonds) raw.forEach((a, i) => {
    for (const other of a.bonds ?? []) {
      const [p, q] = [index[i], index[other]].sort((x, y) => x - y);
      if (q === undefined || p === q || seen.has(p * elems.length + q)) continue;
      seen.add(p * elems.length + q);
      bonds.push(p, q);
    }
  });

  const edges = /** @type {number[]} */ ([]);
  if (cell) {
    const [a, b, c] = cell.vectors;
    for (const [along, one, two] of [[a, b, c], [b, a, c], [c, a, b]]) {
      for (const from of [cell.origin, add(cell.origin, one), add(cell.origin, two), add(cell.origin, add(one, two))]) edges.push(...from, ...add(from, along));
    }
  }
  return { elems, at: new Float32Array(places), bonds: withBonds ? new Int32Array(bonds) : null, edges: new Float32Array(edges) };
}

/** Both use OVITO's radii; `balls` times the radius, and half the width of a bond in Å, 0 for none.
 *  @type {Record<"sticks" | "spheres", { balls: number, bond: number }>} */
export const STYLES = {
  sticks: { balls: 0.45, bond: 0.13 },
  spheres: { balls: 1, bond: 0 },
};

/** What a Scene3D shows of it. A bond is two rods, each in the color of its atom.
 *  @param {Model} model @param {{ balls: number, bond: number }} style @param {number} line the color of the cell */
export function sceneOf({ elems, at, bonds, edges }, style, line) {
  const looks = elems.map(elementLook), of = style.bond && bonds || [];
  const ends = new Float32Array(6 * of.length), color = new Float32Array(of.length);
  for (let i = 0; i < of.length; i++) {
    const from = 3 * of[i], to = 3 * of[i ^ 1];
    for (let k = 0; k < 3; k++) {
      ends[6 * i + k] = at[from + k];
      ends[6 * i + 3 + k] = (at[from + k] + at[to + k]) / 2;
    }
    color[i] = looks[of[i]].color;
  }
  return {
    balls: { at, radius: Float32Array.from(looks, (look) => look.radius * style.balls), color: Float32Array.from(looks, (look) => look.color) },
    rods: { ends, radius: new Float32Array(of.length).fill(style.bond), color },
    lines: { ends: edges, color: new Float32Array(edges.length / 6).fill(line) },
  };
}
