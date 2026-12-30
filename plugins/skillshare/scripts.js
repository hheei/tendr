// @ts-check

const DETACH = 'unset HC_SCOPE CDPATH; if command -v setsid >/dev/null 2>&1; then bg() { exec setsid "$@"; }; else set -m; bg() { exec "$@"; }; fi';
const TEMP = 'd=$(mktemp -d "${TMPDIR:-/tmp}/skillshare-panel.XXXXXX")';
const READY = 'i=0; while [ ! -s "$d/pid" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done; command -v cygpath >/dev/null 2>&1 && d=$(cygpath -m "$d"); printf %s "$d"';

export const START = `${DETACH}; ${TEMP}; dir=$1; shift
bg sh -c 'echo $$ >"$2/pid"; cd "$1" 2>/dev/null || cd; d=$2; shift 2; skillshare "$@" >"$d/out" 2>"$d/err" </dev/null; echo $? >"$d/code"' job "$dir" "$d" "$@" >/dev/null 2>&1 </dev/null &
${READY}`;

export const START_SCRIPT = `${DETACH}; ${TEMP}; dir=$1; script=$2; shift 2
bg sh -c 'echo $$ >"$1/pid"; d=$1; script=$2; shift 2; sh -c "$script" snapshot "$@" >"$d/out" 2>"$d/err" </dev/null; echo $? >"$d/code"' job "$d" "$script" "$dir" "$@" >/dev/null 2>&1 </dev/null &
${READY}`;

export const ALIVE = '[ -s "$1/code" ] || { p=$(cat "$1/pid" 2>/dev/null); kill -0 "$p" 2>/dev/null && ! ps -o stat= -p "$p" 2>/dev/null | grep -q Z; } || [ -s "$1/code" ]';

export const JOB_MINUTES = 15;

export const NOT_RUN = -1;

export const SWEEP = `for d in "\${TMPDIR:-/tmp}"/skillshare-panel.*; do
  [ -d "$d" ] && [ -n "$(find "$d" -prune -mmin +${JOB_MINUTES})" ] || continue
  [ ! -s "$d/code" ] && sh -c '${ALIVE}' alive "$d" && continue
  rm -rf "$d"
done; exit 0`;

export const GIT_STATUS = `cd "$1" 2>/dev/null || { echo norepo; exit 0; }
top=$(git rev-parse --show-toplevel 2>/dev/null) || { echo norepo; exit 0; }
cd "$top"
[ "$2" = fetch ] && git fetch -q 2>/dev/null
echo "top $top"
git status --porcelain=v1 --branch --untracked-files=all`;

export const PROJECT = '[ -f "$1/.skillshare/config.yaml" ] || [ -f "$1/skillshare/config.yaml" ] && printf "%s" "$1"';

export const DISCOVER = `${TEMP}
GIT_TERMINAL_PROMPT=0 git clone -q --depth 1 \${4:+-b "$4"} "$3" "$d/r" >/dev/null 2>"$d/err" || { tail -n 1 "$d/err" >&2; rm -rf "$d"; exit 1; }
echo "@dir $d"
cd "$1" 2>/dev/null || cd
skillshare install "$2" --dry-run --json --kind skill "$5"`;

export const AUDIT = `cd "$1" 2>/dev/null || cd; dir=$2; fl=$3; shift 3
for p; do echo "@@ $p"; skillshare audit "$dir/r/$p" --json "$fl" 2>/dev/null; echo; done`;

export const PREVIEW = `cd "$1" || exit 1; shift
for p; do
  for side in local remote; do
    if [ $side = local ]; then rev=HEAD; else rev='@{u}'; fi
    printf '@@%s %s\\n' "$side" "$p"
    if git cat-file -e "$rev:$p" 2>/dev/null; then git show "$rev:$p" | head -n 2000; else echo "@@gone"; fi
  done
done`;

export const CONFLICTS = `cd "$1" || exit 1
git merge --abort 2>/dev/null || true
git merge --no-ff --no-commit @{u} >/dev/null 2>&1 || true
git -c core.quotePath=false diff --name-only --diff-filter=U`;

export const RESOLVE = `set -e
cd "$1"; shift
for c in "$@"; do
  p=\${c%=*}; side=\${c##*=}
  if [ "$side" = remote ]; then flag=--theirs; else flag=--ours; fi
  git checkout "$flag" -- "$p" 2>/dev/null && git add -- "$p" || git rm -q -- "$p"
done
if [ -n "$(git diff --name-only --diff-filter=U)" ]; then echo "unchosen conflicts remain" >&2; exit 1; fi
git commit -q --no-edit`;

export const METADATA_STAGES = `cd "$1" || exit 1
for n in 1 2 3; do echo "@@stage $n"; git show ":$n:$2" 2>/dev/null; done`;

export const METADATA_WRITE = `cd "$1" && printf '%s' "$3" > "$2" && git add -- "$2"`;

export const ABORT = 'cd "$1" && git merge --abort 2>/dev/null; true';

export const READ_SKILL = `cd "$1" 2>/dev/null || exit 3
find . -type f -not -path './.git/*' | sed 's|^\\./||' | LC_ALL=C sort | head -40
echo @@
head -c 60000 SKILL.md 2>/dev/null`;

export const READ_EXTRA = `cd "$1" 2>/dev/null || exit 3
find . -type d -name .git -prune -o -type f ! -name .metadata.json -print | sed 's|^\\./||' | LC_ALL=C sort | head -41
echo @@
head -c 60000 SKILL.md 2>/dev/null`;

export const READ_FILE = 'head -c 60000 "$1" 2>/dev/null';

/** Display metadata for external project sources detected on a host.
 * @type {Record<string, { label: string }>} */
export const DETECTED_SOURCES = {
  kettu: { label: "Kettu" },
  t3: { label: "T3" },
};

export const DETECTED_PROJECTS_SCRIPT = `python3 - <<'PY' 2>/dev/null || echo '[]'
import json, os, sqlite3

home = os.path.expanduser("~")
t3_dir = os.path.normpath(os.path.join(home, ".t3"))
xdg_data = os.path.expanduser(os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share"))
xdg_cfg = os.path.expanduser(os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config"))

kettu_roots = [
    os.path.join(xdg_data, "kettu"),
    os.path.join(home, "Library", "Application Support", "Kettu"),
    os.path.join(home, "Library", "Application Support", "kettu"),
    os.path.join(xdg_cfg, "Kettu"),
    os.path.join(xdg_cfg, "kettu"),
]
ignored_prefixes = [t3_dir] + [os.path.normpath(r) for r in kettu_roots]

def valid_dir(raw):
    if not raw or not isinstance(raw, str):
        return None
    p = os.path.normpath(os.path.expanduser(raw))
    if p == home or not os.path.isdir(p):
        return None
    for pref in ignored_prefixes:
        if p == pref or p.startswith(pref + os.sep):
            return None
    return p

def read_kettu_projects():
    items, seen_files = [], set()
    for root in kettu_roots:
        f = os.path.join(root, "state", "projects.json")
        if not os.path.isfile(f):
            continue
        rf = os.path.realpath(f)
        if rf in seen_files:
            continue
        seen_files.add(rf)
        try:
            data = json.load(open(f, "r", encoding="utf-8"))
            projs = data.get("projects") if isinstance(data, dict) else None
            if not isinstance(projs, list):
                continue
            active = [x for x in projs if isinstance(x, dict) and x.get("archivedAt") is None]
            active.sort(key=lambda x: x.get("lastOpenedAt") or x.get("addedAt") or 0, reverse=True)
            for item in active:
                items.append((item.get("name"), item.get("path")))
        except Exception:
            pass
    return items

def read_t3_projects():
    db = os.path.join(t3_dir, "userdata", "statev2.sqlite")
    if not os.path.isfile(db):
        return []
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        return con.execute(
            "SELECT title, workspace_root FROM projection_projects WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC"
        ).fetchall()
    except Exception:
        return []

READERS = [
    ("kettu", read_kettu_projects),
    ("t3", read_t3_projects),
]

out, by_path = [], {}
for source, reader in READERS:
    for title, raw_path in reader():
        p = valid_dir(raw_path)
        if not p:
            continue
        if p in by_path:
            entry = by_path[p]
            if source not in entry["sources"]:
                entry["sources"].append(source)
            continue
        entry = {"title": (title or os.path.basename(p)), "path": p, "source": source, "sources": [source]}
        by_path[p] = entry
        out.append(entry)

print(json.dumps(out))
PY`;
export const T3_PROJECTS_SCRIPT = DETECTED_PROJECTS_SCRIPT;

export const SKILL_DESCRIPTIONS_SCRIPT = `python3 - "$1" <<'PY' 2>/dev/null || echo '{}'
import json, os, re, sys
src = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else "~/.config/skillshare/skills")
out = {}
if os.path.isdir(src):
    for root, dirs, files in os.walk(src, followlinks=True):
        dirs[:] = [d for d in dirs if d != ".git" and d != "node_modules"]
        if "SKILL.md" in files:
            rel = os.path.relpath(root, src).replace("\\\\", "/")
            try:
                with open(os.path.join(root, "SKILL.md"), "r", encoding="utf-8", errors="ignore") as f:
                    head = f.read(2048)
                m = re.match(r"^---\\s*\\n(.*?)\\n---", head, re.S)
                if m:
                    fm = m.group(1)
                    desc = ""
                    dm = re.search(r"^description:\\s*(.+)$", fm, re.M)
                    if dm:
                        val = dm.group(1).strip().strip('"').strip("'")
                        if val in (">", "|", ">-", "|-"):
                            lines = []
                            for line in fm[dm.end():].splitlines():
                                if not line.strip(): continue
                                if line.startswith(" ") or line.startswith("\\t"): lines.append(line.strip())
                                else: break
                            val = " ".join(lines)
                        desc = val
                    ver = ""
                    vm = re.search(r"^(?:\\s+)?version:\\s*(.+)$", fm, re.M)
                    if vm:
                        ver = vm.group(1).strip().strip('"').strip("'")
                    if desc or ver:
                        out[rel] = {"description": desc, "version": ver}
            except Exception:
                pass
print(json.dumps(out))
PY`;
