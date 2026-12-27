// @ts-check
// Curated Symbols (miguelsolorio/vscode-symbols, MIT) file/folder icon resolver
// and Yazi-style compact file size formatter for the SFTP browser.

const ICON_BASE = "mods/tendr/icons/symbols";

/** @type {Record<string, string>} */
const FOLDER_ICONS = {
  app: "folder-app",
  apps: "folder-app",
  assets: "folder-assets",
  static: "folder-assets",
  public: "folder-assets",
  media: "folder-assets",
  resources: "folder-assets",
  build: "folder-build",
  dist: "folder-build",
  out: "folder-build",
  target: "folder-build",
  ".next": "folder-build",
  ".cache": "folder-build",
  config: "folder-config",
  configs: "folder-config",
  ".config": "folder-config",
  settings: "folder-config",
  etc: "folder-config",
  db: "folder-database",
  database: "folder-database",
  databases: "folder-database",
  migrations: "folder-database",
  prisma: "folder-database",
  sql: "folder-database",
  docker: "folder-docker",
  ".docker": "folder-docker",
  doc: "folder-documents",
  docs: "folder-documents",
  documents: "folder-documents",
  documentation: "folder-documents",
  font: "folder-fonts",
  fonts: "folder-fonts",
  github: "folder-github",
  ".github": "folder-github",
  img: "folder-images",
  imgs: "folder-images",
  image: "folder-images",
  images: "folder-images",
  icons: "folder-images",
  pictures: "folder-images",
  photos: "folder-images",
  auth: "folder-lock",
  certs: "folder-lock",
  secrets: "folder-lock",
  security: "folder-lock",
  ".ssh": "folder-lock",
  ".gnupg": "folder-lock",
  modules: "folder-modules",
  node_modules: "folder-modules",
  packages: "folder-modules",
  vendor: "folder-modules",
  shared: "folder-shared",
  common: "folder-shared",
  src: "folder-blue-code",
  lib: "folder-blue-code",
  source: "folder-blue-code",
  code: "folder-blue-code",
  mod: "folder-blue-code",
  mods: "folder-blue-code",
  bin: "folder-utils",
  helpers: "folder-utils",
  scripts: "folder-utils",
  tools: "folder-utils",
  util: "folder-utils",
  utils: "folder-utils",
  vscode: "folder-vscode",
  ".vscode": "folder-vscode",
};

/** @type {Record<string, string>} */
const FILE_NAMES = {
  readme: "readme",
  "readme.md": "readme",
  "readme.txt": "readme",
  license: "license",
  "license.md": "license",
  "license.txt": "license",
  copying: "license",
  dockerfile: "docker",
  "docker-compose.yml": "docker",
  "docker-compose.yaml": "docker",
  "compose.yml": "docker",
  "compose.yaml": "docker",
  ".dockerignore": "docker",
  ".gitignore": "git",
  ".gitattributes": "git",
  ".gitmodules": "git",
  ".gitconfig": "git",
  ".npmignore": "ignore",
  ".eslintignore": "ignore",
  ".prettierignore": "ignore",
  ".ignore": "ignore",
  "package.json": "npm",
  "package-lock.json": "npm",
  ".npmrc": "npm",
  "pnpm-lock.yaml": "pnpm",
  "pnpm-workspace.yaml": "pnpm",
  "yarn.lock": "yarn",
  ".yarnrc": "yarn",
  ".yarnrc.yml": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "bunfig.toml": "bun",
  "tsconfig.json": "tsconfig",
  "jsconfig.json": "tsconfig",
  "vite.config.js": "vite",
  "vite.config.ts": "vite",
  "vite.config.mjs": "vite",
  "cargo.toml": "rust",
  "cargo.lock": "lock",
  "flake.lock": "lock",
  "uv.lock": "lock",
  "poetry.lock": "lock",
  "gemfile.lock": "lock",
  "composer.lock": "lock",
  "go.mod": "go",
  "go.sum": "go",
  makefile: "shell",
  justfile: "shell",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  ".env": "gear",
  ".env.local": "gear",
  ".env.example": "gear",
  ".env.development": "gear",
  ".env.production": "gear",
  ".editorconfig": "gear",
};

/** @type {Record<string, string>} */
const MULTI_EXT_ICONS = {
  "tar.gz": "compressed",
  "tar.bz2": "compressed",
  "tar.xz": "compressed",
  "tar.zst": "compressed",
  "d.ts": "ts",
};

/** @type {Record<string, string>} */
const EXT_ICONS = {
  js: "js",
  mjs: "js",
  cjs: "js",
  ts: "ts",
  mts: "ts",
  cts: "ts",
  jsx: "react",
  tsx: "react-ts",
  vue: "vue",
  svelte: "svelte",
  html: "code-orange",
  htm: "code-orange",
  css: "brackets-purple",
  less: "brackets-sky",
  scss: "sass",
  sass: "sass",
  json: "brackets-yellow",
  jsonc: "brackets-yellow",
  json5: "brackets-yellow",
  jsonl: "brackets-yellow",
  yml: "yaml",
  yaml: "yaml",
  toml: "gear",
  ini: "gear",
  cfg: "gear",
  conf: "gear",
  env: "gear",
  properties: "gear",
  xml: "xml",
  plist: "xml",
  xsd: "xml",
  xsl: "xml",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  txt: "text",
  log: "text",
  rtf: "text",
  pdf: "pdf",
  csv: "csv",
  tsv: "csv",
  xls: "csv",
  xlsx: "csv",
  ipynb: "notebook",
  svg: "svg",
  gif: "gif",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  tif: "image",
  tiff: "image",
  avif: "image",
  heic: "image",
  heif: "image",
  mp3: "audio",
  wav: "audio",
  flac: "audio",
  ogg: "audio",
  m4a: "audio",
  aac: "audio",
  opus: "audio",
  mp4: "video",
  mov: "video",
  mkv: "video",
  webm: "video",
  avi: "video",
  m4v: "video",
  ttf: "font",
  otf: "font",
  woff: "font",
  woff2: "font",
  eot: "font",
  zip: "compressed",
  tgz: "compressed",
  tar: "compressed",
  gz: "compressed",
  bz2: "compressed",
  xz: "compressed",
  zst: "compressed",
  "7z": "compressed",
  rar: "compressed",
  deb: "compressed",
  rpm: "compressed",
  dmg: "compressed",
  iso: "compressed",
  pkg: "compressed",
  rs: "rust",
  ron: "rust",
  py: "python",
  pyi: "python",
  pyw: "python",
  go: "go",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
  awk: "shell",
  bat: "shell",
  cmd: "shell",
  ps1: "shell",
  nu: "shell",
  c: "c",
  cc: "cplus",
  cpp: "cplus",
  cxx: "cplus",
  "c++": "cplus",
  mm: "cplus",
  h: "h",
  hh: "h",
  hpp: "h",
  hxx: "h",
  cs: "csharp",
  java: "java",
  jar: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  dart: "dart",
  rb: "ruby",
  erb: "ruby",
  php: "php",
  lua: "lua",
  luau: "lua",
  zig: "zig",
  nix: "nix",
  sql: "database",
  db: "database",
  db3: "database",
  sqlite: "database",
  sqlite3: "database",
  mdb: "database",
  graphql: "graphql",
  gql: "graphql",
  proto: "proto",
  tf: "terraform",
  tfvars: "terraform",
  tfstate: "terraform",
  patch: "patch",
  diff: "patch",
  lock: "lock",
  pem: "lock",
  key: "lock",
  pub: "lock",
  crt: "lock",
  cer: "lock",
  exe: "exe",
  bin: "exe",
  out: "exe",
  so: "exe",
  dylib: "exe",
  dll: "exe",
  wasm: "exe",
  node: "node",
};

/** Resolve a Symbols SVG path for a directory entry. */
export function resolveEntryIcon(entry) {
  const lower = String(entry?.name || "").toLowerCase();
  if (entry?.dir) {
    const folder = FOLDER_ICONS[lower] || "folder";
    return `${ICON_BASE}/folders/${folder}.svg`;
  }
  if (FILE_NAMES[lower]) {
    return `${ICON_BASE}/files/${FILE_NAMES[lower]}.svg`;
  }
  const firstDot = lower.indexOf(".");
  if (firstDot > 0) {
    const rest = lower.slice(firstDot + 1);
    for (const multi of Object.keys(MULTI_EXT_ICONS)) {
      if (rest === multi || rest.endsWith(`.${multi}`)) {
        return `${ICON_BASE}/files/${MULTI_EXT_ICONS[multi]}.svg`;
      }
    }
  }
  const lastDot = lower.lastIndexOf(".");
  if (lastDot > 0 && lastDot < lower.length - 1) {
    const ext = lower.slice(lastDot + 1);
    if (EXT_ICONS[ext]) {
      return `${ICON_BASE}/files/${EXT_ICONS[ext]}.svg`;
    }
  }
  return `${ICON_BASE}/files/document.svg`;
}

/** Standard GNU dircolors (LS_COLORS) extension groups mapped to theme ANSI colors. */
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
