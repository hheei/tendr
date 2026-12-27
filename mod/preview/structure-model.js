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
 * @typedef {{ kind: "atom", x: number, y: number, r: number, depth: number, elem: string, index: number }
 *   | Stick | { kind: "edge", x: number, y: number, x2: number, y2: number, depth: number }} Item
 * @typedef {{ kind: "stick", x: number, y: number, x2: number, y2: number, wide: number, bulge: number, depth: number, elem: string }} Stick
 * Half a bond, in the color of its atom, from the end farther from the viewer. `wide` is half its width;
 * that end is seen as an arc, `bulge` high.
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

/** Where everything is on the screen, the farthest first.
 *  @param {Model} model
 *  @param {{ view: Vec[], scale: number, x: number, y: number, width: number, height: number, center?: Vec, style: { balls: number, bond: number } }} camera
 *  `scale` in pixels per Å; `x`, `y` is where the center goes, the model's own if there is no other. @returns {Item[]} */
export function project(model, { view: [right, up, out], scale, x, y, width, height, center = model.center, style }) {
  const [c0, c1, c2] = center;
  const put = (p) => {
    const a = p[0] - c0, b = p[1] - c1, c = p[2] - c2;
    return [
      x + scale * (right[0] * a + right[1] * b + right[2] * c),
      y - scale * (up[0] * a + up[1] * b + up[2] * c),
      out[0] * a + out[1] * b + out[2] * c,
    ];
  };
  const items = /** @type {Item[]} */ ([]);
  const size = (i) => elementLook(model.atoms[i].elem).radius * style.balls;
  const places = model.atoms.map((a) => put(a.at));
  model.atoms.forEach((a, i) => {
    const [px, py, depth] = places[i], r = size(i) * scale;
    if (px + r > 0 && px - r < width && py + r > 0 && py - r < height) items.push({ kind: "atom", x: px, y: py, r, depth, elem: a.elem, index: i });
  });
  const outside = (a, b, wide) => Math.max(a[0], b[0]) < -wide || Math.min(a[0], b[0]) > width + wide
    || Math.max(a[1], b[1]) < -wide || Math.min(a[1], b[1]) > height + wide;
  if (style.bond) {
    const wide = style.bond * scale;
    for (const [p, q] of model.bonds) {
      const [far, near] = places[p][2] <= places[q][2] ? [p, q] : [q, p];
      const a = places[far], b = places[near];
      if (outside(a, b, wide)) continue;
      const rise = b[2] - a[2], length = Math.hypot(a[0] - b[0], a[1] - b[1], rise * scale) / scale;
      // It begins where it leaves the far ball; the near ball hides the other end.
      const begin = Math.sqrt(Math.max(0, size(far) ** 2 - style.bond ** 2)) / length;
      const end = 1 - Math.sqrt(Math.max(0, size(near) ** 2 - style.bond ** 2)) / length;
      if (begin >= end) continue;
      const at = (f) => a.map((v, i) => v + (b[i] - v) * f), middle = (begin + end) / 2;
      for (const [from, to, atom] of /** @type {[number[], number[], number][]} */ ([[at(begin), at(middle), far], [at(middle), at(end), near]])) {
        items.push({
          kind: "stick", x: from[0], y: from[1], x2: to[0], y2: to[1], depth: (from[2] + to[2]) / 2,
          wide, bulge: wide * rise / length, elem: model.atoms[atom].elem,
        });
      }
    }
  }
  for (const edge of model.edges) {
    const a = put(edge[0]), b = put(edge[1]);
    if (!outside(a, b, 0)) items.push({ kind: "edge", x: a[0], y: a[1], x2: b[0], y2: b[1], depth: (a[2] + b[2]) / 2 });
  }
  return items.sort((a, b) => a.depth - b.depth);
}

/** `light` 1 is the color itself, 0 black, 2 white. @param {string} elem @param {number} light @returns {`#${string}`} */
export function shade(elem, light) {
  const { color } = elementLook(elem);
  const part = (shift) => {
    const v = (color >> shift) & 255;
    return Math.round(light <= 1 ? v * light : v + (255 - v) * (light - 1)).toString(16).padStart(2, "0");
  };
  return `#${part(16)}${part(8)}${part(0)}`;
}

/** @typedef {[`#${string}`, number]} Stop
 * @typedef {{ points: [number, number][], angle: number, from: Stop, to: Stop }} Shape
 *  An outline and what fills it: `angle` in degrees and two colors with their places, as `Background` wants them. */

/** A stick as a round rod, lit from the upper left like the balls: its whole outline, bright to dark away from
 *  the light, and over it the edge on the side of the light, which is darker again.
 *  @param {Stick} stick @param {{ width: number, height: number }} box what Herdr clips to @returns {Shape[]} */
export function rod({ x, y, x2, y2, wide, bulge, elem }, box) {
  const length = Math.hypot(x2 - x, y2 - y);
  if (length < 0.5) return [];
  const [ux, uy] = [(x2 - x) / length, (y2 - y) / length];
  const side = 0.6 * uy - 0.8 * ux > 0 ? 1 : -1; // so that n points to the light
  const [nx, ny] = [-uy * side, ux * side];
  const outline = (low) => {
    const points = /** @type {[number, number][]} */ ([]);
    for (let i = 0; i <= 6; i++) {
      const turned = low + (Math.PI / 2 - low) * i / 6, s = wide * Math.sin(turned), back = bulge * Math.cos(turned);
      points.push([x + nx * s - ux * back, y + ny * s - uy * back]);
    }
    const s = wide * Math.sin(low);
    points.push([x2 + nx * wide, y2 + ny * wide], [x2 + nx * s, y2 + ny * s]);
    return points;
  };
  const crest = 0.35, lit = shade(elem, 1.3);
  const fill = (low, dark, at) => {
    const points = outline(low);
    const place = across(points, nx, ny, box), middle = x * nx + y * ny;
    return { points, angle: place.angle, from: /** @type {Stop} */ ([dark, place.at(middle + at * wide)]),
      to: /** @type {Stop} */ ([lit, place.at(middle + crest * wide)]) };
  };
  return [fill(-Math.PI / 2, shade(elem, 0.35), -1), fill(Math.asin(crest), shade(elem, 0.7), 1)]
    .map((shape) => (shape.from[1] <= shape.to[1] ? shape : { ...shape, angle: (shape.angle + 180) % 360, from: [shape.from[0], 1 - shape.from[1]], to: [shape.to[0], 1 - shape.to[1]] }));
}

/** GPUI measures a gradient on the box around the shape, after squeezing its direction to the form of that box.
 *  This undoes it: the angle for a gradient that really runs along (nx, ny), and where on it a line at
 *  distance d (d = x·nx + y·ny) is. */
function across(points, nx, ny, box) {
  const span = (i, most) => {
    const all = points.map((p) => p[i]);
    const low = Math.max(0, Math.min(...all)), high = Math.min(most, Math.max(...all));
    return [(low + high) / 2, Math.max(0.01, high - low)];
  };
  const [cx, w] = span(0, box.width), [cy, h] = span(1, box.height);
  const angle = (w > h ? Math.atan2(ny * w / h, nx) : Math.atan2(ny, nx * h / w)) * 180 / Math.PI + 90;
  const size = Math.abs(nx) > Math.abs(ny) ? w : h;
  return { angle: (angle + 360) % 360, at: (d) => (d - cx * nx - cy * ny) / size + 0.5 };
}

/** A ball in the color of an element, as an SVG. @param {string} elem */
export const ballSvg = (elem) => `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><radialGradient id="g" cx=".36" cy=".32" r=".72"><stop offset="0" stop-color="${shade(elem, 1.65)}"/><stop offset=".3" stop-color="${shade(elem, 1)}"/><stop offset=".7" stop-color="${shade(elem, 0.75)}"/><stop offset="1" stop-color="${shade(elem, 0.35)}"/></radialGradient></defs><circle cx="64" cy="64" r="63" fill="url(#g)"/></svg>`;
