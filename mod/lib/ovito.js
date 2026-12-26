// @ts-check
// "Open in OVITO", for the structure files it reads. It fetches a remote file itself: sftp://host/path,
// where host may be an alias of ~/.ssh/config.
import { exec, notify, window } from "herdr";

const READS = /^(?:POSCAR|CONTCAR|XDATCAR|CHGCAR)(?![^.]*\.(?:py|sh|txt|md|json|png)$)|\.(?:xyz|extxyz|vasp|poscar|cif|cube|pdb|gro|lammpstrj|dump|cfg|gsd|xsf|xtc|dcd)(?:\.gz|\.zst)?$/i;

/** @param {string} name */
export const ovitoReads = (name) => READS.test(name);

/** @param {{ host: string | null, path: string }} file */
export function ovitoTarget({ host, path }) {
  return host ? `sftp://${host}${encodeURI(path).replace(/[?#]/g, encodeURIComponent)}` : path;
}

/** Opens a window of its own, and leaves those that are open alone. */
export async function openInOvito(file) {
  const at = ovitoTarget(file);
  try {
    // Herdr ends what an exec started; launchd or a session of its own keeps OVITO.
    const r = window()?.platform === "macos"
      ? await exec("open", ["-n", "-a", "Ovito", "--args", at])
      : await exec("sh", ["-c", 'command -v ovito >/dev/null || { echo "ovito is not installed" >&2; exit 1; }; unset HC_SCOPE; setsid ovito "$1" >/dev/null 2>&1 </dev/null &', "ovito", at]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `open exited with ${r.code}`);
  } catch (error) {
    notify({ title: "Cannot open in OVITO", body: String(error), level: "error" });
  }
}
