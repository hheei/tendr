// @ts-check
// From the text of a structure file to atoms, bonds and cell, and from there to places on the screen.
// The formats are read by 3Dmol.js (mod/vendor); nothing here draws.
import { bondLength, conversionMatrix3, elementColor, parsers } from "../vendor/3dmol-parsers.js";

/**
 * @typedef {[number, number, number]} Vec
 * @typedef {{ elem: string, at: Vec, radius: number }} Atom
 * @typedef {{ atoms: Atom[], bonds: [number, number][], edges: [Vec, Vec][], center: Vec, reach: number }} Model
 * `edges` are those of the cell; everything lies within `reach` of `center`.
 * @typedef {{ kind: "atom", x: number, y: number, r: number, depth: number, elem: string }
 *   | { kind: "bond" | "edge", x: number, y: number, x2: number, y2: number, depth: number }} Item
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

// 3Dmol takes the first four columns of an extended XYZ for element, x, y and z. Put them there.
function orderColumns(frame) {
  const properties = /Properties\s*=\s*"?([^\s"]+)/i.exec(frame.slice(0, 20_000))?.[1].split(":");
  if (!properties) return frame;
  let column = 0, species = -1, pos = -1;
  for (let i = 0; i + 2 < properties.length; i += 3) {
    const name = properties[i].toLowerCase();
    if (name === "species" || name === "element" || name === "symbol") species = column;
    if (name === "pos" || name === "positions") pos = column;
    column += Number(properties[i + 2]);
  }
  if (species < 0 || pos < 0 || (species === 0 && pos === 1)) return frame;
  return frame.trimEnd().split(/\r?\n/).map((line, i) => {
    if (i < 2) return line;
    const c = line.trim().split(/\s+/);
    return [c[species], c[pos], c[pos + 1], c[pos + 2]].join(" ");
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
const sub = (a, b) => /** @type {Vec} */ ([a[0] - b[0], a[1] - b[1], a[2] - b[2]]);

/** Names a place in the cell, the same for its copies in other cells. To half a percent of its length. @param {{ vectors: Vec[] }} cell */
function cellPlace({ vectors: [a, b, c] }) {
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const across = [cross(b, c), cross(c, a), cross(a, b)], volume = dot(a, across[0]);
  return (at) => across.map((n) => ((Math.round(dot(at, n) / volume * 200) % 200) + 200) % 200).join();
}

/** Reads one step. Throws when there are no atoms in it. @returns {Model} */
export function readModel(kind, frame) {
  const parsed = parsers[kind](kind === "xyz" ? orderColumns(frame) : frame, {
    assignBonds: true, noComputeSecondaryStructure: true,
    // A CIF holds only the atoms that symmetry does not repeat.
    ...(kind === "cif" ? { doAssembly: true, duplicateAssemblyAtoms: true, normalizeAssembly: true } : {}),
  });
  const raw = parsed[0] ?? [];
  const cell = cellOf(parsed.modelData?.[0]?.cryst, kind);
  // Symmetry puts an atom on a special position there several times, some of them a whole cell further.
  const place = kind === "cif" && cell ? cellPlace(cell) : null;
  const kept = new Map(), index = [];
  const atoms = /** @type {Atom[]} */ ([]);
  raw.forEach((a, i) => {
    if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) throw new Error("not a structure");
    const key = place ? place([a.x, a.y, a.z]) : i;
    if (!kept.has(key)) {
      kept.set(key, atoms.length);
      const elem = String(a.elem ?? "X");
      atoms.push({ elem, at: [a.x, a.y, a.z], radius: 0.2 + 0.3 * bondLength(elem) });
    }
    index[i] = kept.get(key);
  });
  if (!atoms.length) throw new Error("no atoms");

  const seen = new Set();
  const bonds = /** @type {[number, number][]} */ ([]);
  raw.forEach((a, i) => {
    for (const other of a.bonds ?? []) {
      const [p, q] = [index[i], index[other]].sort((x, y) => x - y);
      if (q === undefined || p === q || seen.has(p * atoms.length + q)) continue;
      seen.add(p * atoms.length + q);
      bonds.push([p, q]);
    }
  });

  const edges = /** @type {[Vec, Vec][]} */ ([]);
  const corners = [];
  if (cell) {
    const [a, b, c] = cell.vectors;
    for (const [along, one, two] of [[a, b, c], [b, a, c], [c, a, b]]) {
      for (const from of [cell.origin, add(cell.origin, one), add(cell.origin, two), add(cell.origin, add(one, two))]) {
        edges.push([from, add(from, along)]);
        corners.push(from, add(from, along));
      }
    }
  }
  const points = [...atoms.map((a) => a.at), ...corners];
  const middle = (i) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
    return (lo + hi) / 2;
  };
  const center = /** @type {Vec} */ ([middle(0), middle(1), middle(2)]);
  let reach = 1;
  for (const p of points) reach = Math.max(reach, Math.hypot(...sub(p, center)) + 0.5);
  return { atoms, bonds, edges, center, reach };
}

// A view is three rows: which way in the structure is right, up, and towards the viewer. Right is always level.
/** The names are OVITO's: "front" looks along +y. @type {Record<"start" | "top" | "bottom" | "front" | "back" | "left" | "right", Vec[]>} */
export const VIEWS = {
  start: turn([[1, 0, 0], [0, 0, 1], [0, -1, 0]], 0.5, 0.3),
  top: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  bottom: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  front: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  back: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  left: [[0, -1, 0], [0, 0, 1], [-1, 0, 0]],
  right: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
};

/** Turns around the z axis of the structure (`dx`) and tips it towards the viewer (`dy`), in radians. As in
 *  OVITO, z never leans to a side, and stops when seen from straight above or below.
 *  @param {number[][]} view @returns {Vec[]} */
export function turn([right, up, out], dx, dy) {
  const around = Math.atan2(right[1], right[0]) - dx;
  const above = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, Math.atan2(out[2], up[2]) + dy));
  const [c, s, ca, sa] = [Math.cos(around), Math.sin(around), Math.cos(above), Math.sin(above)];
  return [[c, s, 0], [-s * sa, c * sa, ca], [s * ca, -c * ca, sa]];
}

/** Where everything is on the screen, the farthest first.
 *  @param {Model} model
 *  @param {{ view: Vec[], scale: number, x: number, y: number, width: number, height: number, bonds: boolean }} camera
 *  `scale` in pixels per Å; `x`, `y` is where the center goes. @returns {Item[]} */
export function project(model, { view: [right, up, out], scale, x, y, width, height, bonds }) {
  const [c0, c1, c2] = model.center;
  const put = (p) => {
    const a = p[0] - c0, b = p[1] - c1, c = p[2] - c2;
    return [
      x + scale * (right[0] * a + right[1] * b + right[2] * c),
      y - scale * (up[0] * a + up[1] * b + up[2] * c),
      out[0] * a + out[1] * b + out[2] * c,
    ];
  };
  const items = /** @type {Item[]} */ ([]);
  const places = model.atoms.map((a) => put(a.at));
  model.atoms.forEach((a, i) => {
    const [px, py, depth] = places[i], r = a.radius * scale;
    if (px + r > 0 && px - r < width && py + r > 0 && py - r < height) items.push({ kind: "atom", x: px, y: py, r, depth, elem: a.elem });
  });
  const line = (kind, a, b) => {
    if (Math.max(a[0], b[0]) < 0 || Math.min(a[0], b[0]) > width || Math.max(a[1], b[1]) < 0 || Math.min(a[1], b[1]) > height) return;
    items.push({ kind, x: a[0], y: a[1], x2: b[0], y2: b[1], depth: (a[2] + b[2]) / 2 });
  };
  if (bonds) {
    for (const [p, q] of model.bonds) {
      // From surface to surface: a bond is sorted by its middle, and would show on top of the farther atom.
      const a = places[p], b = places[q];
      const length = Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] - b[2]) * scale) / scale;
      const [s, e] = [model.atoms[p].radius * 0.9 / length, 1 - model.atoms[q].radius * 0.9 / length];
      if (s < e) line("bond", a.map((v, i) => v + (b[i] - v) * s), a.map((v, i) => v + (b[i] - v) * e));
    }
  }
  for (const [a, b] of model.edges) line("edge", put(a), put(b));
  return items.sort((a, b) => a.depth - b.depth);
}

/** A ball in the color of an element, as an SVG. @param {string} elem */
export function ballSvg(elem) {
  const color = Number(elementColor[elem] ?? 0xff69b4);
  const shade = (f) => `rgb(${[16, 8, 0].map((s) => Math.round(((color >> s) & 255) * f)).join()})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><radialGradient id="g" cx=".36" cy=".32" r=".72"><stop offset="0" stop-color="#fff"/><stop offset=".3" stop-color="${shade(1)}"/><stop offset="1" stop-color="${shade(0.35)}"/></radialGradient></defs><circle cx="64" cy="64" r="63" fill="url(#g)"/></svg>`;
}
