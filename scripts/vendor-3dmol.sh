#!/bin/sh
# Rebuilds mod/vendor/3dmol-parsers.js: only the file parsers of 3Dmol.js and the maths they use, no WebGL.
#   sh scripts/vendor-3dmol.sh      (needs node and npm; change the versions here to move on)
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
cd "$work"
echo '{"private":true}' >package.json
npm install --silent --ignore-scripts --no-audit --no-fund 3dmol@3.0.0 esbuild@0.28.2
cat >entry.ts <<'TS'
import { CIF } from "3dmol/src/parsers/CIF";
import { CUBE } from "3dmol/src/parsers/CUBE";
import { GRO } from "3dmol/src/parsers/GRO";
import { LAMMPSTRJ } from "3dmol/src/parsers/LAMMPSTRJ";
import { MOL2 } from "3dmol/src/parsers/MOL2";
import { PDB } from "3dmol/src/parsers/PDB";
import { SDF } from "3dmol/src/parsers/SDF";
import { VASP } from "3dmol/src/parsers/VASP";
import { XYZ } from "3dmol/src/parsers/XYZ";
import { elementColors } from "3dmol/src/colors";
export { bondLength } from "3dmol/src/parsers/utils/bondLength";
export { conversionMatrix3 } from "3dmol/src/WebGL/math/utils/conversionMatrix3";
export const parsers = { cif: CIF, cube: CUBE, gro: GRO, lammpstrj: LAMMPSTRJ, mol2: MOL2, pdb: PDB, sdf: SDF, vasp: VASP, xyz: XYZ };
export const elementColor = elementColors.Jmol;
TS
cat >build.mjs <<'JS'
import { build } from "esbuild";
import path from "node:path";
const src = path.resolve("node_modules/3dmol/src");
await build({
  entryPoints: ["entry.ts"], outfile: process.argv[2], bundle: true, format: "esm", target: "es2020", legalComments: "none", tsconfigRaw: "{}", logLevel: "error",
  banner: { js: "// @ts-nocheck\n// Made by scripts/vendor-3dmol.sh from 3Dmol.js 3.0.0; do not edit. Copyright (c) 2014, University of\n// Pittsburgh and contributors. BSD-3-Clause, see NOTICE." },
  plugins: [{ name: "maths-only", setup(b) {
    b.onResolve({ filter: /\/WebGL$/ }, () => ({ path: `${src}/WebGL/math/index.ts` }));
    b.onResolve({ filter: /^(specs|parsers\/)/ }, (a) => ({ path: `${src}/${a.path}.ts` }));
  } }],
});
JS
mkdir -p "$root/mod/vendor"
node build.mjs "$root/mod/vendor/3dmol-parsers.js"
cp node_modules/3dmol/LICENSE LICENSE
wc -c "$root/mod/vendor/3dmol-parsers.js"
