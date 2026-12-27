// @ts-check
// How OVITO 3.18 shows each element by default: its color and its radius in Å.
const TABLE = `
H ffffff 0.46, He d9ffff 1.22, Li cc80ff 1.57, Be c2ff00 1.47, B ffb5b5 2.01, C 909090 0.77, N 3050f8 0.74, O ff0d0d 0.74,
F 80b2ff 0.74, Ne b2e3f5 0.74, Na ab5cf2 1.91, Mg 8aff00 1.6, Al bfa6a6 1.43, Si f0c8a0 1.18, P ff8000 1.07, S b2b200 1.05,
Cl 1ff01f 1.02, Ar 80d1e3 1.06, K 8f40d4 2.03, Ca 3dff00 1.97, Sc e6e6e6 1.7, Ti bfc2c7 1.47, V a6a6ab 1.53, Cr 8a99c7 1.29,
Mn 9c7ac7 1.39, Fe e06633 1.26, Co f090a0 1.25, Ni 50d050 1.25, Cu c88033 1.28, Zn 7d80b0 1.37, Ga c28f8f 1.53, Ge 668f8f 1.22,
As bd80e3 1.19, Se ffa100 1.2, Br a62929 1.2, Kr 5cb8d1 1.98, Rb 702eb0 2.2, Sr 00ff27 2.15, Y 67988e 1.82, Zr 00ff00 1.6,
Nb 4cb276 1.47, Mo 54b5b5 1.54, Tc 3b9e9e 1.47, Ru 248f8f 1.46, Rh 0a7d8c 1.42, Pd 006985 1.37, Ag e0e0ff 1.45, Cd ffd98f 1.44,
In a67573 1.42, Sn 668080 1.39, Sb 9e63b5 1.39, Te d47a00 1.38, I 940094 1.39, Xe 429eb0 1.4, Cs 57178f 2.44, Ba 00c900 2.15,
La 70d4ff 2.07, Ce ffffc7 2.04, Pr d9ffc7 2.03, Nd c7ffc7 2.01, Pm a3ffc7 1.99, Sm 8fffc7 1.98, Eu 61ffc7 1.98, Gd 45ffc7 1.96,
Tb 30ffc7 1.94, Dy 1fffc7 1.92, Ho 00ff9c 1.92, Er 00e675 1.89, Tm 00d452 1.9, Yb 00bf38 1.87, Lu 00ab24 1.87, Hf 4cc2ff 1.75,
Ta 4ca6ff 1.7, W 2194d6 1.62, Re 267dab 1.51, Os 266696 1.44, Ir 175487 1.41, Pt e6d9ad 1.39, Au ffd123 1.44, Hg b5b5c2 1.32,
Tl a6544c 1.45, Pb 575961 1.47, Bi 9e4fb5 1.46, Po ab5c00 1.4, At 754f45 1.5, Rn 428296 1.5, Fr 420066 2.6, Ra 007dab 2.43,
Ac 70abfa 2.15, Th bac7de 2.06, Pa cce0fa 2, U 1f94d4 1.96, Np d49eeb 1.9, Pu d1adc7 1.87, Am 545cf2 1.8`;

const ELEMENTS = new Map(TABLE.trim().split(/,\s*/).map((row) => {
  const [elem, color, radius] = row.split(" ");
  return [elem, { color: parseInt(color, 16), radius: Number(radius) }];
}));

const SYMBOLS = [...ELEMENTS.keys()]; // the table goes from hydrogen on, without a gap
/** The symbol for an atomic number, or what was given. @param {string} species */
export const symbolOf = (species) => (/^\d+$/.test(species) && SYMBOLS[Number(species) - 1]) || species;

/** @param {string} elem */
export const elementLook = (elem) => ELEMENTS.get(elem) ?? { color: 0xcccccc, radius: 1 };
