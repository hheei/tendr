// Reads small structures of each format with the vendored parsers, and checks atoms, bonds, cell and view.
//   node tests/structure.test.mjs [FILE...]    reads those files too, and says what it found
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "tendr-structure."));
let m;
try {
  // .mjs, as the repository has no package.json that says the files are modules
  fs.copyFileSync(`${root}/plugins/vendor/3dmol-parsers.js`, `${T}/3dmol-parsers.mjs`);
  fs.writeFileSync(`${T}/model.mjs`, fs.readFileSync(`${root}/plugins/preview/structure-model.js`, "utf8").replace("../vendor/3dmol-parsers.js", "./3dmol-parsers.mjs").replace("./elements.js", "./elements.mjs"));
  fs.copyFileSync(`${root}/plugins/preview/elements.js`, `${T}/elements.mjs`);
  m = await import(`${T}/model.mjs`);
} finally { fs.rmSync(T, { recursive: true, force: true }); }

const ok = (what) => console.log(`ok   ${what}`);
const atomsOf = (r) => r.elems.map((e, i) => [e, ...r.at.slice(3 * i, 3 * i + 3)]);
const round = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 + 0 : x)));
const sorted = (l) => l.map((x) => JSON.stringify(round(x))).sort();
// The 12 edges of a cell, from its vectors
const box = ([a, b, c], o = [0, 0, 0]) => {
  const at = (i, j, k) => [0, 1, 2].map((d) => o[d] + i * a[d] + j * b[d] + k * c[d]);
  return [0, 1].flatMap((p) => [0, 1].flatMap((q) => [[at(0, p, q), at(1, p, q)], [at(p, 0, q), at(p, 1, q)], [at(p, q, 0), at(p, q, 1)]]));
};
const skew = [[5, 0, 0], [1, 6, 0], [0.5, 2, 7]];
const flat = skew.flat().join(" ");
const water = [["O", 0, 0, 0], ["H", 0.76, 0.59, 0], ["H", -0.76, 0.59, 0]];
const isWater = (r, what) => {
  assert.deepEqual(round(atomsOf(r)), water, what);
  assert.deepEqual([...r.bonds], [0, 1, 0, 2], `${what}: bonds`);
};
const isBox = (r, vectors, what, origin) => assert.deepEqual(sorted(r.edges), sorted(box(vectors, origin)), `${what}: cell`);
const rows = water.map((a) => a.join(" ")).join("\n");

for (const [name, kind] of Object.entries({ "POSCAR": "vasp", "CONTCAR-relaxed": "vasp", "POSCAR.01x01x01": "vasp", "a.vasp": "vasp", "a.XYZ": "xyz", "a.extxyz": "xyz", "a.cif": "cif", "a.cube": "cube", "POSCAR_gen.py": null, "a.xyz.py": null, "xyz": null, "a.md": null })) {
  assert.equal(m.structureKind(name), kind, name);
}
ok("which files are structures");

// An XYZ may have its columns in any order, a cell, and numbers for elements.
const xyz = (comment, line) => m.readModel("xyz", `3\n${comment}\n${water.map(line).join("\n")}\n`);
const number = { O: 8, H: 1 };
for (const [what, comment, line, cell] of [
  ["xyz", "water", (a) => a.join(" ")],
  ["atomic numbers", "water", ([e, ...p]) => [number[e], ...p].join(" ")],
  ["extxyz", `Lattice="${flat}" Properties=species:S:1:pos:R:3 pbc="T T T"`, (a) => a.join(" "), skew],
  ["other columns", `Lattice="${flat}" Properties=id:I:1:forces:R:3:pos:R:3:species:S:1`, ([e, ...p], i) => `${i} 9 9 9 ${p.join(" ")} ${number[e]}`, skew],
]) {
  const read = xyz(comment, line);
  isWater(read, what);
  if (cell) isBox(read, cell, what); else assert.equal(read.edges.length, 0);
}
ok("xyz: columns, cell, atomic numbers");

let r;
const vasp = (scale, lines, mode) => `t\n${scale}\n${skew.map((v) => v.map((x) => x / scale).join(" ")).join("\n")}\nO H\n1 2\nSelective dynamics\n${mode}\n${lines.map((l) => `${l} T T F`).join("\n")}\n`;
r = m.readModel("vasp", vasp(2, water.map(([, ...p]) => p.map((x) => x / 2).join(" ")), "Cartesian"));
isWater(r, "POSCAR"); isBox(r, skew, "POSCAR");
r = m.readModel("vasp", vasp(1, ["0 0 0", "0.5 0.5 0.5", "0 0 0.5"], "Direct"));
assert.deepEqual(round(atomsOf(r).map((a) => a.slice(1))), [[0, 0, 0], [3.25, 4, 3.5], [0.25, 1, 3.5]], "direct places in a skew cell");
ok("POSCAR: scale, cartesian and direct, selective dynamics");

r = m.readModel("cif", `data_nacl
_cell_length_a 5.64
_cell_length_b 5.64
_cell_length_c 5.64
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_symmetry_equiv_pos_as_xyz
'x,y,z'
'x,y+1/2,z+1/2'
'x+1/2,y,z+1/2'
'x+1/2,y+1/2,z'
'-x,-y,-z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na1 Na 0 0 0
Cl1 Cl 0.5 0.5 0.5
`);
assert.deepEqual([...r.elems].sort().join(), "Cl,Cl,Cl,Cl,Na,Na,Na,Na", "the whole cell, each atom once");
isBox(r, [[5.64, 0, 0], [0, 5.64, 0], [0, 0, 5.64]], "cif"); ok("CIF: symmetry fills the cell");

const B = 0.529177;
const cube = (v) => `a\nb\n3 1 0 0\n${v.map((x) => `10 ${x.map((y) => y / B / 10).join(" ")}`).join("\n")}\n${water.map(([e, ...p]) => `${e === "O" ? 8 : 1} 0 ${p.map((x) => x / B).join(" ")}`).join("\n")}\n1 2 3 4 5 6\n`;
for (const v of [skew, [[5, 0, 0], [0, 6, 0], [0, 0, 7]]]) {
  r = m.readModel("cube", cube(v));
  isWater(r, "cube"); isBox(r, v, "cube", [B, 0, 0]);
}
ok("cube: atoms and cell, upright and skew");

const frame = (z) => `3\nstep ${z}\n${water.map(([e, x, y]) => `${e} ${x} ${y} ${z}`).join("\n")}\n`;
const three = frame(1) + frame(2) + frame(3);
assert.deepEqual(m.splitFrames("xyz", three, false), [frame(1), frame(2), frame(3)]);
assert.equal(m.splitFrames("xyz", three.trimEnd(), false).length, 3, "no newline at the end");
assert.equal(m.splitFrames("xyz", three.trimEnd(), true).length, 2, "a last step that may be cut is left out");
assert.equal(m.splitFrames("xyz", three.slice(0, -30), false).length, 2);
assert.equal(m.readModel("xyz", m.splitFrames("xyz", three, false)[1]).at[2], 2);
const dump = (z) => `ITEM: TIMESTEP\n${z}\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 5\n0 5\n0 5\nITEM: ATOMS id type element x y z\n1 1 O 0 0 ${z}\n`;
const steps = m.splitFrames("lammpstrj", dump(1) + dump(2), false);
assert.deepEqual([steps.length, m.readModel("lammpstrj", steps[1]).at[2]], [2, 2]);
ok("steps of a trajectory");

for (const [kind, text] of [["xyz", "hello\nworld\n"], ["vasp", "INCAR\nENCUT = 400\n"], ["cif", "data_x\n_a 1\n"], ["xyz", ""]]) {
  assert.throws(() => m.readModel(kind, m.splitFrames(kind, text, false)[0] ?? ""), undefined, `${kind}: ${text}`);
}
ok("what is no structure is refused");

// The views show what their names say, unmirrored, and turning keeps z upright.
r = m.readModel("xyz", "3\n\nO 0 0 0\nO 4 0 0\nO 0 0 4\n");
const camera = { scale: 10, x: 100, y: 100, width: 200, height: 200, style: m.STYLES.spheres };
const at = (view) => Object.fromEntries(m.project(r, { ...camera, view }).map((i, n) => [i.index, [Math.round(i.x - 100), Math.round(i.y - 100), n]]));
const back = at(m.VIEWS.back), top = at(m.VIEWS.top);
assert.ok(back[1][0] < back[0][0] && back[2][1] < back[0][1], "from +y: x to the left, z up");
assert.ok(top[1][0] > top[0][0] && top[2][2] === 2, "from +z: x to the right, the highest drawn last");
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
let view = m.VIEWS.start;
for (let i = 0; i < 1000; i++) {
  view = m.turn(view, 0.03, i % 300 < 150 ? -0.02 : 0.03);
  assert.ok(Math.abs(view[0][2]) < 1e-9 && view[1][2] > -1e-9, "z never leans to a side or turns over");
}
for (const v of [view, ...Object.values(m.VIEWS)]) {
  const [a, b, c] = v, across = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  assert.deepEqual(round([dot(a, a), dot(b, b), dot(a, b), ...across]), round([1, 1, 0, ...c]), "right-handed, nothing stretched");
  assert.deepEqual(round(m.turn(v, 0, 0).flat()), round(v.flat()), "a turn begins where the view is");
}
// What is kept from the picture before must not show: the same as from a model that was never drawn.
const fresh = () => m.readModel("xyz", `3\nLattice="${flat}" Properties=species:S:1:pos:R:3\n${rows}\n`);
const used = fresh();
for (const v of [m.VIEWS.start, m.VIEWS.top, m.VIEWS.start]) {
  for (const change of [{}, { x: 130, y: 60 }, { scale: 25, center: [0.76, 0.59, 0] }, { style: m.STYLES.sticks }, { x: -500 }]) {
    const c = { ...camera, view: v, ...change }, drawn = m.project(used, c);
    assert.deepEqual(drawn, m.project(fresh(), c), "a model that was drawn before looks the same");
    if (change.x === -500) assert.equal(drawn.length, 0, "what is outside is left out");
  }
}
ok("the view");

// Balls that others cover are left out, and nothing that can be seen changes for it.
{
  const cells = [0, 1, 2, 3, 4, 5].flatMap((x) => [0, 1, 2, 3, 4, 5].flatMap((y) => [0, 1, 2, 3, 4, 5].map((z) => [x, y, z])));
  const lattice = cells.flatMap(([x, y, z]) => [["Sr", 0, 0, 0], ["Ti", 0.5, 0.5, 0.5], ["O", 0.5, 0.5, 0]].map(([e, a, b, c], i) => [e, (x + a) * 3.9 + Math.sin(x * 7 + y * 3 + z + i) / 5, (y + b) * 3.9, (z + c) * 3.9]));
  const models = [lattice, lattice.filter((_a, i) => i * 7919 % 13 < 6)].map((atoms) => ({
    elems: atoms.map((a) => a[0]), at: new Float64Array(atoms.flatMap((a) => a.slice(1))), bonds: new Int32Array(0), edges: [], center: [10, 10, 10], reach: 25 }));
  let all = 0, kept = 0;
  for (const model of models) for (let i = 0; i < 6; i++) {
    const view = i ? m.turn(m.VIEWS.start, i * 0.9, i * 0.25 - 0.7) : m.VIEWS.front, size = 300;
    // Which ball each pixel shows. As if there were bonds, all are drawn.
    const paint = (bond) => {
      const items = m.project(structuredClone(model), { view, scale: 7, x: size / 2, y: size / 2, width: size, height: size, style: { balls: 1, bond } });
      const pixels = new Int32Array(size * size).fill(-1);
      for (const { x, y, r, index } of items) {
        const solid = r * 63 / 64;
        for (let v = Math.max(0, Math.ceil(y - solid)); v <= Math.min(size - 1, y + solid); v++) for (let u = Math.max(0, Math.ceil(x - solid)); u <= Math.min(size - 1, x + solid); u++) {
          if ((u - x) ** 2 + (v - y) ** 2 <= solid ** 2) pixels[v * size + u] = index;
        }
      }
      return { pixels, count: items.length };
    };
    const every = paint(1e-9), some = paint(0);
    assert.deepEqual(some.pixels, every.pixels, "the same picture");
    all += every.count; kept += some.count;
  }
  assert.ok(kept < 0.8 * all, `${kept} of ${all} balls drawn`);
}
ok("balls that cannot be seen are left out");

const pair = m.readModel("xyz", "2\n\nC 0 0 0\nO 1.2 0 0\n");
for (let i = 0; i < 24; i++) {
  const seen = m.project(pair, { ...camera, scale: 100, style: m.STYLES.sticks, view: m.turn(m.VIEWS.front, i * 0.27, i % 5 * 0.3) });
  const of = (kind) => ["C", "O"].map((elem) => seen.find((s) => s.kind === kind && s.elem === elem));
  const [c, o] = of("stick"), balls = of("atom");
  assert.ok(Math.hypot(c.x2 - o.x, c.y2 - o.y) < 1e-6, "a bond has two halves that meet");
  assert.ok(Math.hypot(c.x - balls[0].x, c.y - balls[0].y) <= balls[0].r && Math.hypot(o.x2 - balls[1].x, o.y2 - balls[1].y) <= balls[1].r, "and goes from ball to ball");
  assert.deepEqual([c.under, o.under], Array(2).fill(Math.min(...balls.map((b) => b.depth))), "both know the farther atom");
}
ok("bonds");

// The red of a carbon in a picture made by OVITO, from its middle outwards.
for (const [q, red] of [[0, 144], [0.4, 137], [0.6, 127], [0.8, 109], [0.97, 79]]) {
  assert.ok(Math.abs(parseInt(m.shade("C", 0.4 + 0.6 * Math.sqrt(1 - q * q)).slice(1, 3), 16) - red) <= 2, `as light as OVITO's at ${q}`);
}
ok("OVITO's colors and light");

for (const file of process.argv.slice(2)) {
  const kind = m.structureKind(path.basename(file)), t0 = performance.now();
  const frames = m.splitFrames(kind, fs.readFileSync(file, "utf8"), false), s = m.readModel(kind, frames[0]);
  console.log(`${path.basename(file)}: ${frames.length} steps, ${s.elems.length} atoms, ${s.bonds.length / 2} bonds, ${s.edges.length ? "cell" : "no cell"}, ${Math.round(performance.now() - t0)} ms`);
}
console.log("PASS");
