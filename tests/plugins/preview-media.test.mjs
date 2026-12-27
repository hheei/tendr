// Runs the media previewer with the real tools of this computer, and checks what Herdr would be given to draw.
//   node tests/preview-media.test.mjs [HOST]    also a video and large pictures on HOST (needs ffmpeg there)
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tendr-media.")));
const host = process.argv[2] ?? null;
const has = (cmd) => { try { execFileSync("sh", ["-c", `command -v ${cmd}`]); return true; } catch { return false; } };

const HERDR = `export const exec = (cmd, args = [], o = {}) => globalThis.herdrExec(cmd, args, o);
export const appHome = () => ${JSON.stringify(`${T}/home`)}; export const machines = () => [];
export const readTextFile = null, writeTextFile = null;
export const window = () => ({ platform: ${JSON.stringify(process.platform === "darwin" ? "macos" : "linux")} });`;
globalThis.herdrExec = (cmd, args, { timeout = 30_000 }) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, killSignal: "SIGKILL" }, (err, stdout, stderr) => {
    if (err?.killed) reject(new Error("too long"));
    else resolve({ code: err ? Number(err.code) || 1 : 0, stdout, stderr });
  });
});
// What `render` asks for: the path given to image().
const KIT = `const el = new Proxy({}, { get: (_t, k) => k === "src" ? globalThis.drawn : () => el });
export const div = () => el; export const image = (p) => { globalThis.drawn = p; return el; };`;

try {
  for (const d of ["home", "m", "f"]) fs.mkdirSync(`${T}/${d}`);
  fs.writeFileSync(`${T}/m/herdr.mjs`, HERDR);
  fs.writeFileSync(`${T}/m/gpui-kit.mjs`, KIT);
  for (const f of ["lib/hosts", "preview/error", "preview/scratch", "preview/media"]) {
    fs.writeFileSync(`${T}/m/${path.basename(f)}.mjs`, fs.readFileSync(`${root}/plugins/${f}.js`, "utf8")
      .replace(/from "(?:[./\w-]*\/)?(herdr|gpui-kit|hosts|error|scratch)(?:\.js)?"/g, 'from "./$1.mjs"'));
  }
  const { mediaPreviewer } = await import(`${T}/m/media.mjs`);

  const show = async (h, file) => {
    const freed = [];
    const ref = { host: h, path: file, name: path.basename(file) };
    assert.ok(mediaPreviewer.matches(ref), `${ref.name} is taken`);
    try {
      const body = await mediaPreviewer.open(ref, { onClose: (f) => freed.push(f) });
      body.render();
      return fs.readFileSync(`${T}/home/${globalThis.drawn}`);
    } finally {
      for (const f of freed) f();
      await new Promise((r) => setTimeout(r, 150));
      assert.deepEqual(fs.readdirSync(`${T}/home/layouts/.tendr-preview`), [], "nothing is left behind");
    }
  };
  const ok = (what) => console.log(`ok   ${what}`);

  const png = `${T}/f/it's 圖.png`;
  fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  assert.deepEqual(await show(null, png), fs.readFileSync(png)); ok("png, as it is");
  fs.writeFileSync(`${T}/f/a.svg`, '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
  assert.match(String(await show(null, `${T}/f/a.svg`)), /<svg/); ok("svg");
  fs.writeFileSync(`${T}/f/lfs.png`, "version https://git-lfs.github.com/spec/v1\n");
  await assert.rejects(show(null, `${T}/f/lfs.png`), /cannot be shown/); ok("a text file named .png is refused");
  await assert.rejects(show(null, `${T}/f/none.png`), /no longer/); ok("a missing file says so");

  if (has("ffmpeg")) {
    const mp4 = `${T}/f/it's 影片.mp4`;
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=d=5:s=1920x1080:r=30", "-pix_fmt", "yuv420p", mp4]);
    const isStill = (b) => {
      assert.deepEqual([b.toString("hex", 0, 3), b.toString("hex", b.length - 2)], ["ffd8ff", "ffd9"], "a complete JPEG");
      assert.equal(b.readUInt32BE(b.indexOf(Buffer.from("ffc00011", "hex")) + 5), (720 << 16) + 1280);
    };
    const still = await show(null, mp4);
    isStill(still); ok(`video: its first frame, ${Math.round(still.length / 1024)} KB`);
    fs.writeFileSync(`${T}/f/bad.mp4`, "no video");
    await assert.rejects(show(null, `${T}/f/bad.mp4`), (e) => e.constructor.name === "PreviewError" && e.message.length > 5); ok("a broken video gives a reason");
    if (host) {
      const ssh = (cmd, input) => execFileSync("ssh", ["-o", "BatchMode=yes", host, cmd], { input }).toString().trim();
      const dir = ssh("mktemp -d /tmp/tendr-media.XXXXXX");
      try {
        ssh(`cat >${dir}/v.mp4`, fs.readFileSync(mp4));
        isStill(await show(host, `${dir}/v.mp4`)); ok(`video on ${host}`);

        // Large pictures: smaller where its ffmpeg makes WebP, else as they are.
        const webp = ssh('PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"; ffmpeg -hide_banner -encoders 2>/dev/null | grep -c libwebp_anim || :') === "1";
        const make = (f, src, ...more) => execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", src, ...more, `file:${T}/f/${f}`]);
        const noise = "color=red@0.4:s=2000x1000:r=10,format=rgba,noise=alls=60";
        make("p.png", noise, "-frames:v", "1");
        fs.renameSync(`${T}/f/p.png`, `${T}/f/100%d.png`); // ffmpeg would take %d for a number
        make("p.jpg", noise, "-frames:v", "1", "-q:v", "1", "-pix_fmt", "yuvj444p");
        make("t.tiff", noise, "-frames:v", "1");
        make("g.GIF", "testsrc2=s=2000x1000:r=10,noise=alls=30", "-frames:v", "4");
        fs.writeFileSync(`${T}/f/broken.png`, Buffer.concat([Buffer.from("89504e47", "hex"), Buffer.alloc(2 << 20, 7)]));
        const names = ["100%d.png", "p.jpg", "t.tiff", "g.GIF", "broken.png"];
        ssh(`cd ${dir} && tar -xf -`, execFileSync("tar", ["-C", `${T}/f`, "-cf", "-", ...names], { maxBuffer: 1 << 28 }));
        for (const f of names) {
          const was = fs.readFileSync(`${T}/f/${f}`), got = await show(host, `${dir}/${f}`);
          if (!webp || f === "broken.png") { assert.ok(got.equals(was)); ok(`${f} on ${host}: as it is`); continue; }
          assert.ok(was.length > 1 << 20, `${f} is large`);
          assert.equal(got.toString("latin1", 8, 12), "WEBP");
          assert.ok(got.length < was.length / 2, `${f}: ${was.length} -> ${got.length}`);
          if (f.endsWith(".png")) assert.ok(got.includes("ALPH"), "still transparent");
          if (f === "g.GIF") assert.equal(got.toString("latin1").split("ANMF").length - 1, 4, "still moves");
          ok(`${f} on ${host}: ${Math.round(was.length / 1024)} KB, sent as ${Math.round(got.length / 1024)} KB`);
        }
      } finally { ssh(`rm -rf ${dir}`); }
    }
  } else console.log("skip video: no ffmpeg");

  if (process.platform === "darwin") {
    execFileSync("sips", ["-s", "format", "pdf", "-z", "300", "200", png, "--out", `${T}/f/a.pdf`], { stdio: "ignore" });
    execFileSync("sips", ["-s", "format", "heic", "-z", "64", "64", png, "--out", `${T}/f/a.heic`], { stdio: "ignore" });
    for (const f of ["a.pdf", "a.heic"]) { assert.equal((await show(null, `${T}/f/${f}`)).toString("latin1", 1, 4), "PNG"); ok(`${f} through Quick Look`); }
  } else console.log("skip Quick Look: not macOS");
  console.log("PASS");
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}
