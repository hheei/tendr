// @ts-check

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
const SCRIPT = /\.(?:py|sh|txt|md|json|png|jpg|csv|log|in|out|gz|zst|tar|zip)$/i;

/** @param {string} name */
export const structureKind = (name) => (SCRIPT.test(name) ? null : STRUCTURES.find(([, rx]) => rx.test(name))?.[0] ?? null);
