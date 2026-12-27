// @ts-check
// From the text of a structure file to atoms, bonds and cell, and from there to places on the screen.
// The formats are read by 3Dmol.js (mod/vendor); nothing here draws.
import { conversionMatrix3, parsers } from "../vendor/3dmol-parsers.js";
import { elementLook } from "./elements.js";

/**
 * @typedef {[number, number, number]} Vec
 * @typedef {{ elem: string, at: Vec }} Atom
 * @typedef {{ atoms: Atom[], bonds: [number, number][], edges: [Vec, Vec][], center: Vec, reach: number }} Model
 * `edges` are those of the cell; everything lies within `reach` of `center`.
 * @typedef {{ kind: "atom", x: number, y: number, r: number, depth: number, haze: number, elem: string, index: number }
 *   | Stick | { kind: "edge", x: number, y: number, x2: number, y2: number, depth: number, haze: number }} Item
 * `haze`, 0 to 1: how much of the background's color it takes, more the farther away it is.
 * @typedef {{ kind: "stick", x: number, y: number, x2: number, y2: number, wide: number, bulge: number, rise: number, depth: number, haze: number, elem: string }} Stick
 * Half a bond, in the color of its atom, or all of it between two that are alike; from the end farther from the viewer. `wide` is half its width;
 * that end is seen as an arc, `bulge` high. `rise`, 0 to 1, is how much it points at the viewer.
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
      atoms.push({ elem, at: [a.x, a.y, a.z] });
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

/** Both use OVITO's radii; `balls` times the radius, and half the width of a bond in Å, 0 for none.
 *  @type {Record<"sticks" | "spheres", { balls: number, bond: number }>} */
export const STYLES = {
  sticks: { balls: 0.45, bond: 0.13 },
  spheres: { balls: 1, bond: 0 },
};

const MOST_HAZE = 0.15, THICK = 12, EDGE_PIECES = 4; // THICK in Å

/** What is the same from every side, so that turning has little left to do: `at` the atoms' places, `lines`
 *  the two ends of each half of a bond and each piece of a cell edge (no `elem`), x y z after each other.
 *  @typedef {{ at: Float64Array, radii: number[], lines: Float64Array, elems: (string | null)[], lengths: number[] }} Laid */
const laidOut = /** @type {WeakMap<Model, { style: { balls: number, bond: number }, laid: Laid }>} */ (new WeakMap());

/** @param {Model} model @param {{ balls: number, bond: number }} style @returns {Laid} */
function layOut(model, style) {
  const known = laidOut.get(model);
  if (known && known.style.balls === style.balls && known.style.bond === style.bond) return known.laid;
  const radii = model.atoms.map((a) => elementLook(a.elem).radius * style.balls);
  const ends = /** @type {number[]} */ ([]), elems = /** @type {(string | null)[]} */ ([]), lengths = /** @type {number[]} */ ([]);
  const line = (a, b, from, to, elem) => {
    for (const f of [from, to]) for (let i = 0; i < 3; i++) ends.push(a[i] + (b[i] - a[i]) * f);
    elems.push(elem);
    lengths.push(Math.hypot(...sub(b, a)) * (to - from));
  };
  for (const [p, q] of style.bond ? model.bonds : []) {
    // From where it leaves one ball to where it enters the other.
    const a = model.atoms[p], b = model.atoms[q], length = Math.hypot(...sub(b.at, a.at));
    const begin = Math.sqrt(Math.max(0, radii[p] ** 2 - style.bond ** 2)) / length;
    const end = 1 - Math.sqrt(Math.max(0, radii[q] ** 2 - style.bond ** 2)) / length;
    if (!(begin < end)) continue;
    if (a.elem === b.elem) line(a.at, b.at, begin, end, a.elem);
    else {
      line(a.at, b.at, begin, (begin + end) / 2, a.elem);
      line(a.at, b.at, (begin + end) / 2, end, b.elem);
    }
  }
  // In pieces, each with its own place among the atoms.
  for (const [a, b] of model.edges) for (let i = 0; i < EDGE_PIECES; i++) line(a, b, i / EDGE_PIECES, (i + 1) / EDGE_PIECES, null);
  const laid = { at: new Float64Array(model.atoms.flatMap((a) => a.at)), radii, lines: new Float64Array(ends), elems, lengths };
  laidOut.set(model, { style, laid });
  return laid;
}

/** Where everything is on the screen, the farthest first.
 *  @param {Model} model
 *  @param {{ view: Vec[], scale: number, x: number, y: number, width: number, height: number, center?: Vec, style: { balls: number, bond: number } }} camera
 *  `scale` in pixels per Å; `x`, `y` is where the center goes, the model's own if there is no other. @returns {Item[]} */
export function project(model, { view: [right, up, out], scale, x, y, width, height, center = model.center, style }) {
  const { at, radii, lines, elems, lengths } = layOut(model, style);
  // Written out and without small arrays: this runs for thousands of points in every picture.
  const [rx, ry, rz] = right.map((v) => v * scale), [ux, uy, uz] = up.map((v) => v * scale), [ox, oy, oz] = out;
  const [c0, c1, c2] = center;
  const x0 = x - (rx * c0 + ry * c1 + rz * c2), y0 = y + (ux * c0 + uy * c1 + uz * c2), d0 = -(ox * c0 + oy * c1 + oz * c2);
  const count = radii.length, depths = new Float64Array(count), items = /** @type {Item[]} */ ([]);
  let near = -Infinity, far = Infinity;
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    const depth = depths[i] = d0 + ox * at[k] + oy * at[k + 1] + oz * at[k + 2];
    if (depth > near) near = depth;
    if (depth < far) far = depth;
  }
  // A thin structure has nothing that is far.
  const paler = MOST_HAZE / Math.max(near - far, THICK), haze = (depth) => Math.min(MOST_HAZE, Math.max(0, (near - depth) * paler));
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    const a = at[k], b = at[k + 1], c = at[k + 2], r = radii[i] * scale;
    const px = x0 + rx * a + ry * b + rz * c, py = y0 - ux * a - uy * b - uz * c;
    if (px + r > 0 && px - r < width && py + r > 0 && py - r < height) items.push({ kind: "atom", x: px, y: py, r, depth: depths[i], haze: haze(depths[i]), elem: model.atoms[i].elem, index: i });
  }
  const wide = style.bond * scale;
  for (let i = 0, k = 0; i < elems.length; i++, k += 6) {
    const a = lines[k], b = lines[k + 1], c = lines[k + 2], d = lines[k + 3], e = lines[k + 4], f = lines[k + 5];
    const ax = x0 + rx * a + ry * b + rz * c, bx = x0 + rx * d + ry * e + rz * f;
    if ((ax < -wide && bx < -wide) || (ax > width + wide && bx > width + wide)) continue;
    const ay = y0 - ux * a - uy * b - uz * c, by = y0 - ux * d - uy * e - uz * f;
    if ((ay < -wide && by < -wide) || (ay > height + wide && by > height + wide)) continue;
    const az = d0 + ox * a + oy * b + oz * c, bz = d0 + ox * d + oy * e + oz * f, depth = (az + bz) / 2, elem = elems[i];
    if (elem === null) items.push({ kind: "edge", x: ax, y: ay, x2: bx, y2: by, depth, haze: haze(depth) });
    else {
      const rise = Math.abs(bz - az) / lengths[i], back = az > bz; // from the far end
      items.push({ kind: "stick", x: back ? bx : ax, y: back ? by : ay, x2: back ? ax : bx, y2: back ? ay : by, depth, haze: haze(depth), wide, bulge: wide * rise, rise, elem });
    }
  }
  // Numbers sort far faster than objects: the depth in steps of 0.1 mÅ, and which item it is.
  const deepest = items.reduce((least, item) => Math.min(least, item.depth), Infinity);
  return Array.from(new Float64Array(items.map((item, i) => Math.round((item.depth - deepest) * 1e4) * 65536 + i)).sort(), (key) => items[key % 65536]);
}

/** @typedef {{ haze: number, behind: string }} Air how much of the background's color, `behind`, is mixed in */

// Light as in OVITO: a surface has its color times 0.4 + 0.6 n, n being how much it faces the viewer, and
// on top a white shine of 0.25 r⁶, r being how much of LIGHT it throws at the viewer.
const LIGHT = [1.8, 1.5, 0.2].map((v) => v / Math.hypot(1.8, 1.5, 0.2)); // where it goes: right, down, to the viewer
const facing = (/** @type {number} */ n) => 0.4 + 0.6 * n;

/** The color of an element times `light`, and `shine` of white added. @param {string} elem @param {number} light @param {number} [shine] @param {Air} [air] @returns {`#${string}`} */
export function shade(elem, light, shine = 0, { haze, behind } = { haze: 0, behind: "#000000" }) {
  // Rods ask for the same few thousands of times: remembered, in steps too fine to see.
  const l = Math.round(light * 100), s = Math.round(shine * 100), h = Math.round(haze * 100);
  if (shades.behind !== behind) shades = { behind, of: new Map() };
  let known = shades.of.get(elem);
  if (!known) shades.of.set(elem, known = new Map());
  const key = (l * 101 + s) * 101 + h;
  let color = known.get(key);
  if (!color) known.set(key, color = mix(channels(elem).map((c) => c * l / 100 + s / 100), h / 100, behind));
  return color;
}
let shades = { behind: "", of: /** @type {Map<string, Map<number, `#${string}`>>} */ (new Map()) };

const channels = (/** @type {string} */ elem) => [16, 8, 0].map((shift) => ((elementLook(elem).color >> shift) & 255) / 255);

/** @param {number[]} color red, green and blue, 1 or more being full @param {number} haze @param {string} behind @returns {`#${string}`} */
function mix(color, haze, behind) {
  const back = parseInt(behind.slice(1, 7), 16);
  return `#${color.map((c, i) => {
    const lit = Math.min(1, c) * 255;
    return Math.round(lit + (((back >> (16 - 8 * i)) & 255) - lit) * haze).toString(16).padStart(2, "0");
  }).join("")}`;
}

/** @typedef {[`#${string}`, number]} Stop
 * @typedef {{ points: [number, number][], angle: number, from: Stop, to: Stop }} Shape
 *  An outline and what fills it: `angle` in degrees and two colors with their places, as `Background` wants them. */

/** A stick as a round rod: its whole outline, and over it the part on one side of its brightest line. That
 *  line is in the middle, and wanders steadily towards the shine where there is one.
 *  @param {Stick} stick @param {{ width: number, height: number }} box the screen @param {string} behind @returns {Shape[]} */
export function rod({ x, y, x2, y2, wide, bulge, rise, haze, elem }, box, behind) {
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
  const air = { haze, behind }, lit = shade(elem, facing(flat * Math.sqrt(1 - crest * crest)), shine * share, air), dim = shade(elem, 0.5, 0, air);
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

/** Half as wide in pixels, a rod cannot look round. */
export const THIN = 2;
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

/** A ball in the color of an element, as an SVG, `size` pixels wide. @param {string} elem @param {number} size @param {Air} air */
export function ballSvg(elem, size, air) {
  const round = [0, 0.3, 0.5, 0.65, 0.77, 0.87, 0.94, 0.98, 1].map((at) => `<stop offset="${at}" stop-color="${shade(elem, facing(Math.sqrt(1 - at * at)), 0, air)}"/>`);
  // Laid over, not added as light is: as strong as it must be to make the brightest channel as light as it should be.
  const under = channels(elem).map((c) => c * facing(0.676)), strong = Math.min(1, Math.max(0.25, 0.25 / (1 - Math.max(...under))));
  const white = mix(under.map((c) => c + 0.25 / strong), air.haze, air.behind);
  const shine = SHINE.map((v, i) => `<stop offset="${i / (SHINE.length - 1)}" stop-color="${white}" stop-opacity="${v * strong}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128"><defs><radialGradient id="g">${round.join("")}</radialGradient><radialGradient id="s" gradientUnits="userSpaceOnUse" cx="1.519" cy="0" r="1" fx="1.908" fy="0" gradientTransform="translate(64 64) rotate(-140.2) scale(25.4 53.7)">${shine.join("")}</radialGradient></defs><circle cx="64" cy="64" r="63" fill="url(#g)"/><circle cx="64" cy="64" r="63" fill="url(#s)"/></svg>`;
}

/** Balls are pictures, so their haze comes in steps. A large picture made very small gets a ragged edge, so
 *  there is a small one too. */
export const BALLS = [32, 256].flatMap((size) => [0, 1, 2, 3].map((i) => ({ size, haze: i / 3 * MOST_HAZE })));
/** Which of BALLS to use. @param {number} haze @param {number} r on the screen */
export const ballFor = (haze, r) => Math.round(haze / MOST_HAZE * 3) + (r > 12 ? 4 : 0);
