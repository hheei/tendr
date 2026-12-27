// @ts-check
// From the text of a structure file to atoms, bonds and cell, and from there to places on the screen.
// The formats are read by 3Dmol.js (mod/vendor); nothing here draws.
import { conversionMatrix3, parsers } from "../vendor/3dmol-parsers.js";
import { elementLook, symbolOf } from "./elements.js";

/**
 * @typedef {[number, number, number]} Vec
 * @typedef {{ elems: string[], at: Float64Array, bonds: Int32Array | null, edges: [Vec, Vec][], center: Vec, reach: number }} Model
 * Packed, as every step of a trajectory that was shown is kept: `at` has x y z of each atom after each other,
 * `bonds` two atoms each, null where they were not asked for. `edges` are those of the cell; everything lies within `reach` of `center`.
 * @typedef {{ kind: "atom", x: number, y: number, r: number, depth: number, elem: string, index: number }
 *   | Stick | { kind: "edge", x: number, y: number, x2: number, y2: number, depth: number }} Item
 * @typedef {{ kind: "stick", x: number, y: number, x2: number, y2: number, wide: number, bulge: number, rise: number, depth: number, under: number, elem: string }} Stick
 * Half a bond, in the color of its atom, or all of it between two that are alike; from the end farther from the viewer. `wide` is half its width;
 * that end is seen as an arc, `bulge` high. `rise`, 0 to 1, is how much it points at the viewer,
 * and `under` the depth of the farther atom of its bond.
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
const sub = (a, b) => /** @type {Vec} */ ([a[0] - b[0], a[1] - b[1], a[2] - b[2]]);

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

  const edges = /** @type {[Vec, Vec][]} */ ([]);
  const points = elems.map((_e, i) => places.slice(3 * i, 3 * i + 3));
  if (cell) {
    const [a, b, c] = cell.vectors;
    for (const [along, one, two] of [[a, b, c], [b, a, c], [c, a, b]]) {
      for (const from of [cell.origin, add(cell.origin, one), add(cell.origin, two), add(cell.origin, add(one, two))]) {
        edges.push([from, add(from, along)]);
        points.push(from, add(from, along));
      }
    }
  }
  const middle = (i) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
    return (lo + hi) / 2;
  };
  const center = /** @type {Vec} */ ([middle(0), middle(1), middle(2)]);
  let reach = 1;
  for (const p of points) reach = Math.max(reach, Math.hypot(...sub(p, center)) + 0.5);
  return { elems, at: new Float64Array(places), bonds: withBonds ? new Int32Array(bonds) : null, edges, center, reach };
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

/** Both use OVITO's radii; `balls` times the radius, and half the width of a bond in Å, 0 for none.
 *  @type {Record<"sticks" | "spheres", { balls: number, bond: number }>} */
export const STYLES = {
  sticks: { balls: 0.45, bond: 0.13 },
  spheres: { balls: 1, bond: 0 },
};

const EDGE_PIECES = 4;

/** What there is to draw, worked out once and kept with the model. The points are the atoms and then the ends
 *  of the cell's edges. A line is half a bond or a piece of an edge (`elem` null), and goes from the part `from` to the
 *  part `to` of the way between the points `p` and `q`. The rest is as seen in `view`, and good until that changes:
 *  moving and zooming need nothing of it anew.
 *  @typedef {{ p: number, q: number, from: number, to: number, elem: string | null, length: number }} Line
 *  @typedef {{ style: { balls: number, bond: number }, points: Float64Array, radii: number[], lines: Line[],
 *    items: any[], view: Vec[] | null, x: Float64Array, y: Float64Array, z: Float64Array, order: Float64Array, shown: number,
 *    stencils?: ReturnType<typeof stencils> }} Laid
 *  `x` right, `y` up, `z` to the viewer, in Å; `order` the atoms, and after them the lines, the farthest first; only
 *  the first `shown` of it count.
 *  `items` is what `project` fills in and gives out, one for each of them: to make thousands anew for every picture
 *  takes longer than the arithmetic. */
const laidOut = /** @type {WeakMap<Model, Laid>} */ (new WeakMap());

/** @param {Model} model @param {{ balls: number, bond: number }} style @returns {Laid} */
function layOut(model, style) {
  const known = laidOut.get(model);
  if (known && known.style.balls === style.balls && known.style.bond === style.bond) return known;
  const count = model.elems.length, radii = model.elems.map((elem) => elementLook(elem).radius * style.balls);
  const points = new Float64Array([...model.at, ...model.edges.flat(2)]);
  const lines = /** @type {Line[]} */ ([]);
  const line = (p, q, from, to, elem, length) => lines.push({ p, q, from, to, elem, length: length * (to - from) });
  const apart = (p, q) => Math.hypot(points[3 * p] - points[3 * q], points[3 * p + 1] - points[3 * q + 1], points[3 * p + 2] - points[3 * q + 2]);
  const bonds = style.bond && model.bonds || [];
  for (let i = 0; i < bonds.length; i += 2) {
    // From where it leaves one ball to where it enters the other.
    const p = bonds[i], q = bonds[i + 1], length = apart(p, q);
    const begin = Math.sqrt(Math.max(0, radii[p] ** 2 - style.bond ** 2)) / length;
    const end = 1 - Math.sqrt(Math.max(0, radii[q] ** 2 - style.bond ** 2)) / length, middle = (begin + end) / 2;
    if (!(begin < end)) continue;
    if (model.elems[p] === model.elems[q]) line(p, q, begin, end, model.elems[p], length);
    else {
      line(p, q, begin, middle, model.elems[p], length);
      line(p, q, middle, end, model.elems[q], length);
    }
  }
  // In pieces, each with its own place among the atoms.
  for (let p = count; p < points.length / 3; p += 2) for (let i = 0; i < EDGE_PIECES; i++) line(p, p + 1, i / EDGE_PIECES, (i + 1) / EDGE_PIECES, null, apart(p, p + 1));
  const some = () => new Float64Array(points.length / 3);
  const items = [
    ...model.elems.map((elem, index) => ({ kind: "atom", x: 0, y: 0, r: 0, depth: 0, elem, index })),
    ...lines.map(({ elem }) => (elem === null ? { kind: "edge", x: 0, y: 0, x2: 0, y2: 0, depth: 0 }
      : { kind: "stick", x: 0, y: 0, x2: 0, y2: 0, depth: 0, under: 0, wide: 0, bulge: 0, rise: 0, elem })),
  ];
  const laid = { style, points, radii, lines, items, view: null, x: some(), y: some(), z: some(), order: new Float64Array(count + lines.length), shown: 0 };
  laidOut.set(model, laid);
  return laid;
}

/** Turns the points into `view`, and puts what there is to draw in order. @param {Laid} laid @param {Vec[]} view */
function face(laid, view) {
  if (laid.view === view) return;
  laid.view = view;
  const { points, radii, lines, x, y, z, order } = laid, count = radii.length;
  const [[rx, ry, rz], [ux, uy, uz], [ox, oy, oz]] = view;
  let deepest = Infinity;
  for (let i = 0, k = 0; i < x.length; i++, k += 3) {
    const a = points[k], b = points[k + 1], c = points[k + 2];
    x[i] = rx * a + ry * b + rz * c;
    y[i] = ux * a + uy * b + uz * c;
    z[i] = ox * a + oy * b + oz * c;
    if (z[i] < deepest) deepest = z[i];
  }
  // Numbers sort far faster than objects: the depth in steps of 0.1 mÅ, and which one it is.
  const key = (depth, i) => { order[i] = Math.round((depth - deepest) * 1e4) * 65536 + i; };
  for (let i = 0; i < count; i++) key(z[i], i);
  for (let i = 0; i < lines.length; i++) {
    const { p, q, from, to } = lines[i];
    key(z[p] + (z[q] - z[p]) * (from + to) / 2, count + i);
  }
  order.sort();
  for (let i = 0; i < order.length; i++) order[i] %= 65536;
  // Between balls with bonds one sees almost everything; whole ones hide up to two thirds of a crystal.
  laid.shown = laid.style.bond || count < 300 ? order.length : leaveOutHidden(laid);
}

// The grid keeps 30 cells in a number; a ball may be 29 wide.
const WORD = 30, FULL = 2 ** WORD - 1, WIDEST = 13;
const PARTS = 4; // places in a cell, each way, that a ball's middle is told apart by

/** Which cells of a grid balls of these radii touch, and which they cover wholly, around the cell of their middle: `rows`
 *  numbers for each of the places in that cell, for each radius. Worked out before, as a look takes far less time in
 *  Herdr than the arithmetic. `kinds` says for each ball which of the radii it has. @param {number[]} radii */
function stencils(radii) {
  const sizes = [...new Set(radii)], cell = Math.max(Math.min(...sizes) / 5, Math.max(...sizes) / WIDEST);
  const middle = WIDEST + 1, rows = 2 * middle + 1;
  const touched = new Int32Array(sizes.length * PARTS * PARTS * rows), covered = touched.slice();
  const bits = (from, to) => { let m = 0; for (let i = from; i <= to; i++) m |= 1 << i; return m; };
  sizes.forEach((size, kind) => {
    const r = size / cell, solid = r * 0.93; // the rim of a picture is soft
    for (let v = 0; v < PARTS; v++) for (let u = 0; u < PARTS; u++) for (let row = 0; row < rows; row++) {
      const at = ((kind * PARTS + v) * PARTS + u) * rows + row, line = row - middle;
      // The middle is somewhere from u to u + 1, and from v to v + 1, parts of a cell.
      const [u0, u1, v0, v1] = [u / PARTS, (u + 1) / PARTS, v / PARTS, (v + 1) / PARTS];
      const near = Math.max(0, line - v1, v0 - line - 1), far = Math.max(line + 1 - v0, v1 - line);
      if (near < r) {
        const half = Math.sqrt(r * r - near * near);
        touched[at] = bits(Math.floor(u0 - half) + middle, Math.floor(u1 + half) + middle);
      }
      if (far < solid) {
        const half = Math.sqrt(solid * solid - far * far);
        covered[at] = bits(Math.ceil(u1 - half) + middle, Math.floor(u0 + half) - 1 + middle);
      }
    }
  });
  const kinds = new Map(sizes.map((size, kind) => [size, kind]));
  return { cell, middle, rows, touched, covered, kinds: Int32Array.from(radii, (r) => /** @type {number} */ (kinds.get(r))) };
}

/** Takes the balls that nearer ones cover altogether out of `order`, and says how much is left of it. From near to far, each
 *  marks the cells of a grid that it covers wholly; one that touches only marked cells cannot be seen. What a zoom or a move
 *  does not change, so it is worked out only when the view turns. @param {Laid} laid */
function leaveOutHidden(laid) {
  const { radii, x, y, order } = laid, count = radii.length;
  const { cell, middle, rows, touched, covered, kinds } = laid.stencils ??= stencils(radii);
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (let i = 0; i < count; i++) {
    const a = x[i], b = y[i];
    if (a < left) left = a;
    if (a > right) right = a;
    if (b < low) low = b;
    if (b > high) high = b;
  }
  const words = Math.ceil(((right - left) / cell + rows) / WORD) + 1;
  const grid = new Int32Array(words * (Math.ceil((high - low) / cell) + rows + 1));
  let kept = order.length; // what can be seen gathers at the end
  for (let n = order.length - 1; n >= 0; n--) {
    const i = order[n];
    if (i < count) {
      // The grid begins `middle` cells before the first middle, so column and row are where the stencil begins.
      const u = (x[i] - left) / cell, v = (y[i] - low) / cell, column = u | 0, row = v | 0;
      const from = ((kinds[i] * PARTS + ((v - row) * PARTS | 0)) * PARTS + ((u - column) * PARTS | 0)) * rows, to = from + rows;
      const word = column / WORD | 0, shift = column - word * WORD, rest = WORD - shift, begin = row * words + word;
      let k = from, g = begin;
      for (; k < to; k++, g += words) {
        const mask = touched[k];
        if (mask && (~grid[g] & (mask << shift) & FULL || ~grid[g + 1] & (mask >>> rest))) break;
      }
      if (k === to) continue;
      for (k = from, g = begin; k < to; k++, g += words) {
        const mask = covered[k];
        if (!mask) continue;
        grid[g] |= (mask << shift) & FULL;
        grid[g + 1] |= mask >>> rest;
      }
    }
    order[--kept] = i;
  }
  order.copyWithin(0, kept);
  return order.length - kept;
}

/** Where everything is on the screen, the farthest first. The next call for the same model changes these items.
 *  @param {Model} model
 *  @param {{ view: Vec[], scale: number, x: number, y: number, width: number, height: number, center?: Vec, style: { balls: number, bond: number } }} camera
 *  `scale` in pixels per Å; `x`, `y` is where the center goes, the model's own if there is no other. @returns {Item[]} */
export function project(model, { view, scale, x, y, width, height, center = model.center, style }) {
  const laid = layOut(model, style);
  face(laid, view);
  const { radii, lines, order, items, x: right, y: up, z: out } = laid, count = radii.length;
  const along = (/** @type {Vec} */ axis) => axis[0] * center[0] + axis[1] * center[1] + axis[2] * center[2];
  const x0 = x - scale * along(view[0]), y0 = y + scale * along(view[1]), z0 = along(view[2]);
  const wide = style.bond * scale, seen = /** @type {Item[]} */ ([]);
  for (let n = 0; n < laid.shown; n++) {
    const i = order[n], item = items[i];
    if (i < count) {
      const r = radii[i] * scale, ax = x0 + scale * right[i], ay = y0 - scale * up[i];
      if (ax + r <= 0 || ax - r >= width || ay + r <= 0 || ay - r >= height) continue;
      item.x = ax; item.y = ay; item.r = r; item.depth = out[i] - z0;
      seen.push(item);
      continue;
    }
    const { p, q, from, to, elem, length } = lines[i - count];
    const px = x0 + scale * right[p], dx = scale * (right[q] - right[p]), ax = px + dx * from, bx = px + dx * to;
    if ((ax < -wide && bx < -wide) || (ax > width + wide && bx > width + wide)) continue;
    const py = y0 - scale * up[p], dy = scale * (up[p] - up[q]), ay = py + dy * from, by = py + dy * to;
    if ((ay < -wide && by < -wide) || (ay > height + wide && by > height + wide)) continue;
    const rises = (out[q] - out[p]) * (to - from), back = rises < 0; // from the far end
    item.x = back ? bx : ax; item.y = back ? by : ay; item.x2 = back ? ax : bx; item.y2 = back ? ay : by;
    item.depth = out[p] - z0 + (out[q] - out[p]) * (from + to) / 2;
    if (elem !== null) {
      item.under = Math.min(out[p], out[q]) - z0;
      item.wide = wide;
      item.rise = Math.abs(rises) / length;
      item.bulge = wide * item.rise;
    }
    seen.push(item);
  }
  return seen;
}

// Light as in OVITO: a surface has its color times 0.4 + 0.6 n, n being how much it faces the viewer, and
// on top a white shine of 0.25 r⁶, r being how much of LIGHT it throws at the viewer.
const LIGHT = [1.8, 1.5, 0.2].map((v) => v / Math.hypot(1.8, 1.5, 0.2)); // where it goes: right, down, to the viewer
const facing = (/** @type {number} */ n) => 0.4 + 0.6 * n;

/** The color of an element times `light`, and `shine` of white added. @param {string} elem @param {number} light @param {number} [shine] @returns {`#${string}`} */
export function shade(elem, light, shine = 0) {
  // Rods ask for the same few thousands of times: remembered, in steps too fine to see.
  const l = Math.round(light * 100), s = Math.round(shine * 100), key = l * 101 + s;
  let known = shades.get(elem);
  if (!known) shades.set(elem, known = new Map());
  let color = known.get(key);
  if (!color) known.set(key, color = hex(channels(elem).map((c) => c * l / 100 + s / 100)));
  return color;
}
const shades = /** @type {Map<string, Map<number, `#${string}`>>} */ (new Map());

const channels = (/** @type {string} */ elem) => [16, 8, 0].map((shift) => ((elementLook(elem).color >> shift) & 255) / 255);
/** @param {number[]} color red, green and blue, 1 or more being full @returns {`#${string}`} */
const hex = (color) => `#${color.map((c) => Math.round(Math.min(1, c) * 255).toString(16).padStart(2, "0")).join("")}`;

/** @typedef {[`#${string}`, number]} Stop
 * @typedef {{ points: [number, number][], angle: number, from: Stop, to: Stop }} Shape
 *  An outline and what fills it: `angle` in degrees and two colors with their places, as `Background` wants them. */

/** A stick as a round rod: its whole outline, and over it the part on one side of its brightest line. That
 *  line is in the middle, and wanders steadily towards the shine where there is one.
 *  @param {Stick} stick @param {{ width: number, height: number }} box the screen @returns {Shape[]} */
export function rod({ x, y, x2, y2, wide, bulge, rise, elem }, box) {
  const length = Math.hypot(x2 - x, y2 - y);
  if (length < 0.5) return [];
  const [ux, uy] = [(x2 - x) / length, (y2 - y) / length];
  const [nx, ny] = [-uy, ux];
  // The light across the rod, and against the line of it that faces the viewer; from them, where it shines most.
  const flat = Math.sqrt(Math.max(0, 1 - rise * rise));
  const aside = LIGHT[0] * nx + LIGHT[1] * ny, against = LIGHT[2] * flat - (LIGHT[0] * ux + LIGHT[1] * uy) * rise;
  const shine = 0.25 * Math.max(0, LIGHT[2] + flat * (Math.hypot(aside, against) - against)) ** 6;
  const share = shine / (shine + 0.1), crest = Math.sin(Math.atan2(-aside, -against) / 2) * share;
  const outline = (low) => {
    const points = /** @type {[number, number][]} */ ([]);
    const arc = bulge < 0.7 ? 1 : 6;
    for (let i = 0; i <= arc; i++) {
      const turned = low + (Math.PI / 2 - low) * i / arc, s = wide * Math.sin(turned), back = bulge * Math.cos(turned);
      points.push([x + nx * s - ux * back, y + ny * s - uy * back]);
    }
    const s = wide * Math.sin(low);
    points.push([x2 + nx * wide, y2 + ny * wide], [x2 + nx * s, y2 + ny * s]);
    return inside(points, box);
  };
  // Two colors make a straight ramp of what is round, so the edge is a little lighter than it would be.
  const lit = shade(elem, facing(flat * Math.sqrt(1 - crest * crest)), shine * share), dim = shade(elem, 0.5);
  /** @param {number} low @param {1 | -1} edge @returns {Shape} */
  const fill = (low, edge) => {
    const points = outline(low), place = across(points, nx, ny), middle = x * nx + y * ny;
    const dark = /** @type {Stop} */ ([dim, place.at(middle + edge * wide)]);
    const bright = /** @type {Stop} */ ([lit, place.at(middle + crest * wide)]);
    if (dark[1] <= bright[1]) return { points, angle: place.angle, from: dark, to: bright };
    return { points, angle: (place.angle + 180) % 360, from: [dark[0], 1 - dark[1]], to: [bright[0], 1 - bright[1]] };
  };
  return [fill(-Math.PI / 2, -1), fill(Math.asin(crest), 1)].filter((shape) => shape.points.length);
}

/** Half its width in pixels: below THIN a rod cannot look round, from THICK on lines show that they are lines. */
const THIN = 2;
export const THICK = 5;
/** The same from plain lines over each other, for many rods at once: how wide each is, and its light. Three
 *  for each of thousands would take too long. @param {number} wide half of it, in pixels @param {number} count */
export const rodLines = (wide, count) => (wide < THIN || count > 1200 ? [[1, 0.85]] : [[1, 0.52], [0.75, 0.79], [0.4, 0.96]]);

/** The part of an outline that is on the screen. Were it left to Herdr to cut, the gradient would move.
 *  @param {[number, number][]} points @param {{ width: number, height: number }} box */
function inside(points, { width, height }) {
  for (const [axis, side, limit] of [[0, 1, 0], [0, -1, -width], [1, 1, 0], [1, -1, -height]]) {
    const within = (p) => p[axis] * side - limit;
    if (points.every((p) => within(p) >= 0)) continue;
    points = points.flatMap((p, i) => {
      const before = points.at(i - 1), a = within(before), b = within(p);
      const cut = /** @type {[number, number]} */ (p.map((v, k) => before[k] + (v - before[k]) * a / (a - b)));
      return [...(a >= 0) !== (b >= 0) ? [cut] : [], ...b >= 0 ? [p] : []];
    });
  }
  return points;
}

/** GPUI measures a gradient on the box around the shape, after squeezing its direction to the form of that box.
 *  This undoes it: the angle for a gradient that really runs along (nx, ny), and where on it a line at
 *  distance d (d = x·nx + y·ny) is. */
function across(points, nx, ny) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const w = Math.max(0.01, x1 - x0), h = Math.max(0.01, y1 - y0), middle = (x0 + x1) / 2 * nx + (y0 + y1) / 2 * ny;
  const angle = (w > h ? Math.atan2(ny * w / h, nx) : Math.atan2(ny, nx * h / w)) * 180 / Math.PI + 90;
  const size = Math.abs(nx) > Math.abs(ny) ? w : h;
  return { angle: (angle + 360) % 360, at: (d) => (d - middle) / size + 0.5 };
}

// The shine on a ball, r⁶ from its middle outwards. It is an ellipse, 0.4 by 0.85 of the ball, up and left.
const SHINE = [1, 0.932, 0.711, 0.44, 0.209, 0.063, 0.022, 0];

/** A ball in the color of an element, as an SVG, `size` pixels wide. @param {string} elem @param {number} size */
export function ballSvg(elem, size) {
  const round = [0, 0.3, 0.5, 0.65, 0.77, 0.87, 0.94, 0.98, 1].map((at) => `<stop offset="${at}" stop-color="${shade(elem, facing(Math.sqrt(1 - at * at)))}"/>`);
  // Laid over, not added as light is: as strong as it must be to make the brightest channel as light as it should be.
  const under = channels(elem).map((c) => c * facing(0.676)), strong = Math.min(1, Math.max(0.25, 0.25 / (1 - Math.max(...under))));
  const white = hex(under.map((c) => c + 0.25 / strong));
  const shine = SHINE.map((v, i) => `<stop offset="${i / (SHINE.length - 1)}" stop-color="${white}" stop-opacity="${v * strong}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128"><defs><radialGradient id="g">${round.join("")}</radialGradient><radialGradient id="s" gradientUnits="userSpaceOnUse" cx="1.519" cy="0" r="1" fx="1.908" fy="0" gradientTransform="translate(64 64) rotate(-140.2) scale(25.4 53.7)">${shine.join("")}</radialGradient></defs><circle cx="64" cy="64" r="63" fill="url(#g)"/><circle cx="64" cy="64" r="63" fill="url(#s)"/></svg>`;
}

/** How wide the pictures of a ball are: a large one made very small gets a ragged edge. */
export const BALLS = [32, 256];
/** Which of BALLS to use. @param {number} r on the screen */
export const ballFor = (r) => Number(r > 12);

/** Where the picture of a ball goes. Herdr puts each of its sides on a whole pixel by itself, so a width that is not
 *  whole would change by a pixel as the ball moves. @param {number} x @param {number} y @param {number} r */
export function ballBox(x, y, r) {
  const wide = Math.max(1, Math.round(2 * r));
  return { left: x - wide / 2, top: y - wide / 2, wide };
}
