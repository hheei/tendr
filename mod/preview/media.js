// @ts-check
// Pictures, video and PDF. Nothing is decoded here: Herdr draws the usual picture formats itself, ffmpeg
// takes the first frame of a video, and macOS's Quick Look makes a picture of the rest.
import { div, image } from "gpui-kit";
import { appHome, exec, window } from "herdr";
import { bringFile, runToFile } from "../lib/hosts.js";
import { PreviewError } from "./error.js";

// Herdr draws only files in its own folder, so what it shows is put there meanwhile. In layouts/,
// because Herdr watches that: seeing the file go is what makes it drop the decoded picture (4 bytes a
// pixel) from memory. The dot keeps it out of the list of layouts.
const FOLDER = "layouts/.tendr-preview";
const LIMIT = 16 * 1024 * 1024; // Herdr's own, for one picture
const COPY_LIMIT = 64 * 1024 * 1024; // for what Quick Look turns into a picture

const DRAWN = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|svg)$/i;
const SHRINKS = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i; // what ffmpeg can make smaller
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|mpe?g|wmv|flv|3gp|ogv)$/i;
const QUICK_LOOK = /\.(heic|heif|avif|psd|pdf)$/i;

// How the drawn formats begin, in hex. A name can be wrong, as with Git LFS pointers, and Herdr would show nothing.
const BEGINS = /^(89504e47|ffd8ff|47494638|52494646.{8}57454250|424d|00000100|49492a00|4d4d002a)/;

// STILL <file>: the first frame as a JPEG. Runs where the video is, so only the picture travels.
const STILL = `[ -f "$1" ] || exit 3
[ -r "$1" ] || exit 5
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
command -v ffmpeg >/dev/null || exit 6
exec ffmpeg -nostdin -loglevel error -i "file:$1" -an -sn -frames:v 1 -vf "scale=w='min(1280,iw)':h=-2,format=yuvj420p" \\
  -c:v mjpeg -q:v 4 -f image2pipe pipe:1`;

// SMALLER <file> <most bytes>: a picture for a slow way home. Over 1 MiB it becomes a WebP of at most 1600
// pixels, which keeps transparency and movement. As it is when that cannot be done: no ffmpeg, one without
// WebP, or a picture it cannot read (a moving WebP). ffmpeg writes a WebP only once it is complete, so
// nothing has been sent when it fails.
const SMALLER = `[ -f "$1" ] || exit 3
[ -r "$1" ] || exit 5
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
size=$(($(wc -c <"$1")))
case $1 in *.[gG][iI][fF]) as= ;; *) as="-f image2 -pattern_type none" ;; esac
[ "$size" -gt 1048576 ] && ffmpeg -nostdin -loglevel error -abort_on empty_output $as -i "file:$1" \\
  -vf "scale=w='min(1600,iw)':h='min(1600,ih)':force_original_aspect_ratio=decrease" \\
  -c:v libwebp_anim -loop 0 -quality 75 -compression_level 2 -f webp pipe:1 2>/dev/null && exit 0
[ "$size" -le "$2" ] || exit 4
exec cat "$1"`;

const WHY = {
  3: "This file is no longer available",
  4: "This file is too large to preview",
  5: "You may not read this file",
  6: "Install ffmpeg on that computer to preview videos",
};

/** @type {import("./index.js").Previewer} */
export const mediaPreviewer = {
  id: "media",
  matches: ({ name }) => DRAWN.test(name) || VIDEO.test(name) || (window()?.platform === "macos" && QUICK_LOOK.test(name)),
  async open(file, { onClose }) {
    // A new name each time, or Herdr shows the picture it remembers under the old one. Quick Look needs the ending.
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}${/\.[^.]+$/.exec(file.name)[0]}`;
    const folder = `${appHome()}/${FOLDER}`;
    const full = `${folder}/${name}`;
    // Also removes what a crash left behind.
    await exec("sh", ["-c", 'mkdir -p "$1" && find "$1" ! -type d -mmin +1440 -exec rm -f {} +', "preview", folder]);
    onClose(() => { exec("rm", ["-f", full, `${full}.png`]).catch(() => {}); });

    let shown = `${FOLDER}/${name}`;
    if (VIDEO.test(file.name)) {
      fail(await runToFile(file.host, full, STILL, "still", [file.path], { timeout: 60_000 }));
    } else if (QUICK_LOOK.test(file.name)) {
      fail(await bringFile(file.host, file.path, full, COPY_LIMIT));
      // It never returns for what it cannot draw.
      await exec("qlmanage", ["-t", "-s", "1600", "-o", folder, full], { timeout: 10_000 }).catch(() => {});
      shown += ".png";
    } else if (file.host && SHRINKS.test(file.name)) {
      fail(await runToFile(file.host, full, SMALLER, "smaller", [file.path, String(LIMIT)], { timeout: 120_000 }));
    } else {
      fail(await bringFile(file.host, file.path, full, LIMIT));
    }
    const real = /\.svg$/i.test(shown)
      ? (await exec("grep", ["-qi", "<svg", full])).code === 0
      : BEGINS.test((await exec("od", ["-An", "-tx1", "-N12", `${appHome()}/${shown}`])).stdout.replace(/\s/g, ""));
    if (!real) throw new PreviewError("This file cannot be shown as a picture");
    return {
      // No larger than it is, and never cropped.
      render: () => div().size_full().p(12).flex().items_center().justify_center()
        .child(image(shown).max_w_full().max_h_full()),
    };
  },
};

function fail(r) {
  if (r.code !== 0) throw new PreviewError(WHY[r.code] ?? (r.stderr.trim().split("\n").pop() || "This file cannot be previewed"));
}
