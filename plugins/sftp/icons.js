// @ts-check
// The colors and sizes of the files in the SFTP browser.

const LS_ARCHIVE_EXTS = new Set([
  "tar", "tgz", "arc", "arj", "taz", "lha", "lz4", "lzh", "lzma", "tlz", "txz", "tzo",
  "t7z", "zip", "z", "dz", "gz", "lrz", "lz", "lzo", "xz", "zst", "tzst", "bz2", "bz",
  "tbz", "tbz2", "tz", "deb", "rpm", "jar", "war", "ear", "sar", "rar", "alz", "ace",
  "zoo", "cpio", "7z", "rz", "cab", "wim", "swm", "dwm", "esd", "dmg", "iso", "pkg",
]);

const LS_MEDIA_EXTS = new Set([
  "jpg", "jpeg", "mjpg", "mjpeg", "gif", "bmp", "pbm", "pgm", "ppm", "tga", "xbm", "xpm",
  "tif", "tiff", "png", "svg", "svgz", "mng", "pcx", "mov", "mpg", "mpeg", "m2v", "mkv",
  "webm", "webp", "ogm", "mp4", "m4v", "mp4v", "vob", "qt", "nuv", "wmv", "asf", "rm",
  "rmvb", "flc", "avi", "fli", "flv", "gl", "dl", "xcf", "xwd", "yuv", "cgm", "emf",
  "ogv", "ogx", "ico", "avif", "heic", "heif",
]);

const LS_AUDIO_EXTS = new Set([
  "aac", "au", "flac", "m4a", "mid", "midi", "mka", "mp3", "mpc", "ogg", "ra", "wav",
  "oga", "opus", "spx", "xspf",
]);

/**
 * Resolve row text color following standard GNU `ls --color` (LS_COLORS) rules
 * mapped onto the active theme's ANSI palette (ansi1..ansi6 + foreground).
 */
export function lsColorForEntry(entry, t) {
  if (entry?.broken) return t.ansi1 || t.blocked; // or: red
  if (entry?.link) return t.ansi6 || t.accent;    // ln: cyan
  if (entry?.dir) return t.ansi4 || t.accent;     // di: blue
  if (entry?.kind === "o") return t.ansi3 || t.muted; // pi/bd/cd: yellow
  if (entry?.exec) return t.ansi2 || t.done;      // ex: green
  const name = String(entry?.name || "").toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    const ext = name.slice(dot + 1);
    if (LS_ARCHIVE_EXTS.has(ext)) return t.ansi1 || t.blocked; // archives: red
    if (LS_MEDIA_EXTS.has(ext)) return t.ansi5 || t.foreground; // images/video: magenta
    if (LS_AUDIO_EXTS.has(ext)) return t.ansi6 || t.foreground; // audio: cyan
  }
  return t.foreground;
}

/** Format byte counts in Yazi's compact readable_size style (e.g. 512 B, 4.2 K, 1.8 M). */
export function formatFileSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["K", "M", "G", "T", "P"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  const formatted = value >= 100 ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, "");
  return `${formatted} ${units[unitIdx]}`;
}
