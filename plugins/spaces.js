// @ts-check
// The Spaces tab: Herdr's Spaces as it is, with what Tendr adds to it: machines in an order of one's own
// (by dragging their headers), shortcuts that follow that order, and a mark on a space that works or waits.
import { div, svg } from "gpui-kit";
import {
  appHome, checking, nextCommand, readTextFile, run, setShared, shared, spaces, writeTextFile,
} from "herdr";
// @ts-ignore build.rs puts defaults/mods/spaces/main.js here
import HerdrSpaces from "./herdr-spaces.js";

export const MACHINE_ORDER_KEY = "tendr.spaces.machineOrder";
export const LOCAL_MACHINE_KEY = "__local__";
const CLEAR = /** @type {import("gpui-kit").Color} */ ("#00000000");

/** Convert machine name (null for local) to stable persistence key. */
export function machineKey(machine) {
  return machine ? String(machine) : LOCAL_MACHINE_KEY;
}

/** Order discovered machine keys by saved custom order, appending new hosts alphabetically (local first if unsaved). */
export function orderMachineKeys(discovered, savedOrder) {
  const unique = [...new Set(discovered)];
  const saved = Array.isArray(savedOrder) ? savedOrder.filter((k) => unique.includes(k)) : [];
  const rest = unique
    .filter((k) => !saved.includes(k))
    .sort((a, b) => {
      if (a === LOCAL_MACHINE_KEY) return -1;
      if (b === LOCAL_MACHINE_KEY) return 1;
      return a.localeCompare(b);
    });
  return [...saved, ...rest];
}

/** Move `fromKey` to `toKey`'s position in a key array. */
export function reorderMachineKeys(keys, fromKey, toKey) {
  const list = [...keys];
  const from = list.indexOf(fromKey);
  const to = list.indexOf(toKey);
  if (from < 0 || to < 0 || from === to) return list;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return list;
}

/** Return machine keys and spaces flattened in the exact GUI sidebar order. */
export function orderedSpaces(sp, coreMachines, savedOrder) {
  const list = sp ?? [];
  const discovered = [
    LOCAL_MACHINE_KEY,
    ...list.map((s) => machineKey(s.machine)),
    ...(coreMachines ?? []).map((m) => machineKey(m.name)),
  ];
  const machineKeys = orderMachineKeys(discovered, savedOrder);
  const ordered = machineKeys.flatMap((mKey) => list.filter((s) => machineKey(s.machine) === mKey));
  return { machineKeys, spaces: ordered };
}

function mapGlobalSpaceBinding(binding) {
  if (typeof binding === "string") {
    if (binding === "space.next" || binding === "project.next") return "tendr.space.next";
    if (binding === "space.prev" || binding === "project.prev") return "tendr.space.prev";
    const m = /^(?:space|project)\.select:([1-9]\d*)$/.exec(binding);
    if (m) return `tendr.space.select:${m[1]}`;
    return null;
  }
  if (binding && typeof binding === "object" && !Array.isArray(binding)) {
    const cmd = binding.command;
    if (cmd === "space.next" || cmd === "project.next") return "tendr.space.next";
    if (cmd === "space.prev" || cmd === "project.prev") return "tendr.space.prev";
    if ((cmd === "space.select" || cmd === "project.select") && binding.args?.id == null) {
      const idx = binding.args?.index;
      if (Number.isInteger(idx) && idx >= 1) return `tendr.space.select:${idx}`;
    }
  }
  return null;
}

function isManagedTendrSpaceAction(action) {
  return typeof action === "string" && (
    action === "tendr.space.next"
    || action === "tendr.space.prev"
    || /^tendr\.space\.select:[1-9]\d*$/.test(action)
  );
}

/**
 * Mirror global space-navigation bindings (default or user-customized) into `layout:tendr`
 * so `space.select` / `space.next` / `space.prev` follow the GUI order when tendr is active.
 */
export function syncLayoutTendrKeys(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { changed: false, text: rawText };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { changed: false, text: rawText };
  }
  const globalMap = parsed.global && typeof parsed.global === "object" && !Array.isArray(parsed.global)
    ? parsed.global
    : {};
  const desired = new Map();
  for (const [keyCombo, binding] of Object.entries(globalMap)) {
    const mapped = mapGlobalSpaceBinding(binding);
    if (mapped) desired.set(keyCombo, mapped);
  }

  const hasSection = Object.prototype.hasOwnProperty.call(parsed, "layout:tendr");
  const existing = hasSection && parsed["layout:tendr"] && typeof parsed["layout:tendr"] === "object" && !Array.isArray(parsed["layout:tendr"])
    ? parsed["layout:tendr"]
    : {};
  const next = { ...existing };

  for (const [keyCombo, action] of Object.entries(next)) {
    if (isManagedTendrSpaceAction(action) && desired.get(keyCombo) !== action) {
      delete next[keyCombo];
    }
  }
  for (const [keyCombo, action] of desired.entries()) {
    if (!(keyCombo in next)) {
      next[keyCombo] = action;
    }
  }

  const existingKeys = Object.keys(existing);
  const nextKeys = Object.keys(next);
  const sameSection = (hasSection === (nextKeys.length > 0))
    && existingKeys.length === nextKeys.length
    && existingKeys.every((k) => next[k] === existing[k]);
  if (sameSection) return { changed: false, text: rawText };

  if (nextKeys.length === 0) delete parsed["layout:tendr"];
  else parsed["layout:tendr"] = next;
  return { changed: true, text: `${JSON.stringify(parsed, null, 2)}\n` };
}

/** Dispatch `space.select:<N>` / `space.next` / `space.prev` against GUI-ordered spaces. */
export function executeSpaceCommand(cmd, view) {
  const { spaces: ordered } = orderedSpaces(
    spaces() ?? [],
    view?.machines ?? [],
    shared(MACHINE_ORDER_KEY) ?? null,
  );
  if (ordered.length === 0) return false;
  if (cmd === "space.next" || cmd === "space.prev") {
    const idx = ordered.findIndex((s) => s.active);
    const targetIdx = idx < 0
      ? 0
      : (cmd === "space.next" ? (idx + 1) % ordered.length : (idx + ordered.length - 1) % ordered.length);
    run("space.select", { id: ordered[targetIdx].id });
    return true;
  }
  if (typeof cmd === "string" && cmd.startsWith("space.select:")) {
    const n = Number(cmd.slice("space.select:".length));
    if (Number.isInteger(n) && n >= 1 && n <= ordered.length) {
      run("space.select", { id: ordered[n - 1].id });
    }
    return true;
  }
  return false;
}

async function syncTendrSpaceKeybindings() {
  try {
    const path = `${appHome()}/keys.json`;
    const raw = await readTextFile(path);
    if (raw == null) return;
    const { changed, text } = syncLayoutTendrKeys(raw);
    if (changed) await writeTextFile(path, text, raw);
  } catch {
    // Ignore transient keymap read/write errors (e.g. concurrent user edit).
  }
}

function renderStatusBadge(t, status) {
  if (status === "working") {
    return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  }
  if (status === "blocked" || status === "done") {
    return div().size(6).rounded_full().flex_none().bg(t[status]);
  }
  return null;
}

/** Made with `new`, which also runs Herdr's init(). It looks at git only while `visible`. */
export class Spaces extends /** @type {any} */ (HerdrSpaces) {
  init(props, cx) {
    super.init(props, cx);
    if (checking()) return;
    syncTendrSpaceKeybindings();
    cx.spawn(async (context) => {
      try {
        for (let cmd; (cmd = await nextCommand());) {
          if (executeSpaceCommand(cmd, this)) context.notify();
        }
      } catch {
        // Mod copy closed or command stream ended.
      }
    });
  }

  checkNew(cx) {
    if (this.visible) super.checkNew(cx);
  }

  /** As they were put. Herdr's moves the worktrees of a repository together. */
  ordered() {
    const list = spaces();
    this.shown = new Set(list.map((w) => w.id));
    return list.map((w, i) => ({ w, i, g: this.git[this.at[w.id]] ?? null, tree: null }));
  }

  machineOrder(names) {
    return orderMachineKeys(names.map(machineKey), shared(MACHINE_ORDER_KEY))
      .map((key) => (key === LOCAL_MACHINE_KEY ? null : key));
  }

  machineHead(head, machine, t) {
    const key = machineKey(machine);
    const { from, over } = this.drag ?? {};
    return head.relative()
      .when(Boolean(from) && over === key && from !== key, (el) => el.child(div().absolute().left(0).right(0).top(0).h(2).bg(t.accent)))
      .on_mouse_down("left", () => { this.drag = { from: key, over: key }; })
      .on_mouse_move((_e, cx) => {
        if (!this.drag || this.drag.over === key) return;
        this.drag.over = key;
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const { drag } = this;
        this.drag = null;
        if (!drag || drag.from === key) return; // a click, which folds
        const { machineKeys } = orderedSpaces(spaces(), this.machines, shared(MACHINE_ORDER_KEY));
        setShared(MACHINE_ORDER_KEY, reorderMachineKeys(machineKeys, drag.from, key));
        cx.notify();
      });
  }

  row(item, t) {
    const badge = renderStatusBadge(t, item.w.status);
    const row = super.row(item, t);
    return badge ? row.pr(26).child(div().absolute().right(9).top(0).bottom(0).flex().items_center().child(badge)) : row;
  }

  /** Numbered as the shortcuts count. */
  compact(item, t) {
    const { spaces: list } = orderedSpaces(spaces(), this.machines, shared(MACHINE_ORDER_KEY));
    return super.compact({ ...item, i: list.findIndex((w) => w.id === item.w.id) }, t);
  }

  renderList(folded) {
    // Herdr's has its own background and side margins; the sidebar has them already.
    return div().flex_1().min_h(0).mx(folded ? 0 : -8)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button === "left" || (!this.drag && this.pressed === null)) return;
        this.drag = this.pressed = null;
        cx.notify();
      })
      .child(this.render().bg(CLEAR));
  }
}
