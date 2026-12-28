// Reads small structures of each format with the vendored parsers, and checks atoms, bonds, cell and what the 3D view gets.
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
const isBox = (r, vectors, what, origin) => assert.deepEqual(sorted(Array.from({ length: 12 }, (_, i) => [0, 3].map((k) => [...r.edges.slice(6 * i + k, 6 * i + k + 3)]))), sorted(box(vectors, origin)), `${what}: cell`);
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

const drawn = (style) => {
  const { balls, rods, lines } = m.sceneOf(xyz(`Lattice="${flat}" Properties=species:S:1:pos:R:3`, (a) => a.join(" ")), m.STYLES[style], 0x888888);
  return { radius: round([...balls.radius]), color: [...balls.color], rods: round([...rods.ends]), rodColor: [...rods.color], lines: lines.color.length };
};
assert.deepEqual(drawn("spheres"), { radius: [0.74, 0.46, 0.46], color: [0xff0d0d, 0xffffff, 0xffffff], rods: [], rodColor: [], lines: 12 });
assert.deepEqual([drawn("sticks").rods, drawn("sticks").rodColor], [
  [[0, 0, 0, 0.38, 0.295, 0], [0.76, 0.59, 0, 0.38, 0.295, 0], [0, 0, 0, -0.38, 0.295, 0], [-0.76, 0.59, 0, -0.38, 0.295, 0]].flat(),
  [0xff0d0d, 0xffffff, 0xff0d0d, 0xffffff],
], "each half of a bond goes from its atom to the middle, in its color");
ok("OVITO's radii and colors, bonds in two halves");

for (const file of process.argv.slice(2)) {
  const kind = m.structureKind(path.basename(file)), t0 = performance.now();
  const frames = m.splitFrames(kind, fs.readFileSync(file, "utf8"), false), s = m.readModel(kind, frames[0]);
  console.log(`${path.basename(file)}: ${frames.length} steps, ${s.elems.length} atoms, ${s.bonds.length / 2} bonds, ${s.edges.length ? "cell" : "no cell"}, ${Math.round(performance.now() - t0)} ms`);
}
console.log("PASS");
