// @ts-check
// Files made for a preview. Herdr draws only files in its own folder, so what it shows is put there
// meanwhile. In layouts/, because Herdr watches that: seeing the file go is what makes it drop the decoded
// picture (4 bytes a pixel) from memory. The dot keeps it out of the list of layouts.
import { appHome, exec } from "herdr";

const FOLDER = "layouts/.tendr-preview";

/**
 * A new name each time, or Herdr shows the picture it remembers under the old one. Everything that begins
 * with it is removed on close. `shown` is for `image()`, `full` for programs.
 * @param {(free: () => void) => void} onClose
 */
export async function scratchName(onClose) {
  const name = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const folder = `${appHome()}/${FOLDER}`;
  // Also removes what a crash left behind.
  await exec("sh", ["-c", 'mkdir -p "$1" && find "$1" ! -type d -mmin +1440 -exec rm -f {} +', "preview", folder]);
  onClose(() => { exec("sh", ["-c", 'rm -f "$1"*', "preview-free", `${folder}/${name}`]).catch(() => {}); });
  return { folder, full: `${folder}/${name}`, shown: `${FOLDER}/${name}` };
}
