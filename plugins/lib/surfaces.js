// @ts-check

/** @type {Map<string, any>} */
const SURFACE_CACHE = new Map();
const MAX_SURFACE_CACHE = 16;

function cachedSurface(key, build) {
  const hit = SURFACE_CACHE.get(key);
  if (hit) return hit;
  const val = build();
  if (SURFACE_CACHE.size >= MAX_SURFACE_CACHE) SURFACE_CACHE.clear();
  SURFACE_CACHE.set(key, val);
  return val;
}

/** @param {string} hex */
export function parseHex(hex) {
  const s = String(hex ?? "");
  if (!/^#[0-9a-fA-F]{6}/.test(s)) return null;
  return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
}

/** @param {string} from @param {string} to @param {number} part */
export function mixHex(from, to, part) {
  const a = parseHex(from);
  const b = parseHex(to);
  if (!a || !b) return from;
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * part).toString(16).padStart(2, "0")).join("");
}

/** @param {string} hex */
export function isLightHex(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return false;
  return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 > 0.55;
}

/** @param {string} base @param {string} ink */
export function darkSurfaces(base, ink) {
  return cachedSurface(`d:${base}:${ink}`, () => {
    const canvas = mixHex(base, "#000000", 0.22);
    const tint = (part) => mixHex(canvas, ink, part);
    return {
      light: false,
      rail: base,
      canvas,
      card: tint(0.03),
      navActive: mixHex(base, ink, 0.05),
      navHover: mixHex(base, ink, 0.03),
      field: mixHex(base, ink, 0.075),
      control: tint(0.095),
      controlHover: tint(0.14),
      chosen: tint(0.2),
      switchOff: tint(0.16),
      switchOffHover: tint(0.2),
      border: tint(0.13),
      subtleBorder: tint(0.08),
      rowHover: tint(0.085),
    };
  });
}

/** @param {string} base @param {string} ink */
export function lightSurfaces(base, ink) {
  return cachedSurface(`l:${base}:${ink}`, () => {
    const rail = mixHex(base, ink, 0.035);
    const canvas = mixHex(base, ink, 0.015);
    const tint = (part) => mixHex(canvas, ink, part);
    return {
      light: true,
      rail,
      canvas,
      card: base,
      navActive: base,
      navHover: mixHex(rail, ink, 0.045),
      field: mixHex(rail, ink, 0.06),
      control: tint(0.065),
      controlHover: tint(0.1),
      chosen: base,
      switchOff: tint(0.14),
      switchOffHover: tint(0.18),
      border: tint(0.09),
      subtleBorder: tint(0.075),
      rowHover: tint(0.04),
    };
  });
}

/** @param {{ background: string, foreground: string }} t */
export function dualSurfaces(t) {
  return isLightHex(t.background)
    ? lightSurfaces(t.background, t.foreground)
    : darkSurfaces(t.background, t.foreground);
}
