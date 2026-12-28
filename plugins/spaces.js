// @ts-check
// The Spaces tab: computers, their spaces, and what runs in each. Computers and spaces are put in order by
// dragging, and the shortcuts follow that order. What it knows of the computers comes from Herdr's Spaces.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  appHome, checking, exec, nextCommand, panes, readTextFile, run, setShared, shared, spaces, theme, window, writeTextFile,
} from "herdr";
import { hostIcon, openHostMenu } from "./host-icon.js";
import { shortPath } from "./lib/folder.js";
import { openPointerPopup } from "./lib/popup.js";
// @ts-ignore build.rs puts defaults/mods/spaces/main.js here
import HerdrSpaces from "./herdr-spaces.js";

export const MACHINE_ORDER_KEY = "tendr.spaces.machineOrder";
export const LOCAL_MACHINE_KEY = "__local__";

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

const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

/** The color given in its menu, else one that stays the same for this space. */
function spaceColor(t, id) {
  const own = [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % PALETTE.length;
  const color = shared("space.colors")?.[id] ?? PALETTE[own];
  return t[color] ?? color;
}

function osIcon(os) {
  return os === "Darwin" || os === "macos" ? "mods/tendr/icons/apple.svg"
    : os === "Linux" || os === "linux" ? "mods/tendr/icons/linux.svg"
    : "mods/workspace-chrome/server.svg";
}

/** What runs in a tab, and its name: the one it was given, else what its agent is on, a shell's folder, or the program. */
function tabInfo(tab) {
  const inside = panes().filter((p) => p.tab === tab.id);
  const pane = inside.find((p) => p.program?.agent) ?? inside[0];
  const program = pane?.program;
  // Agents put a mark or a spinner before their title.
  const title = program?.agent ? pane.title?.replace(/^\p{S}+\s+/u, "") : program?.shell ? shortPath(pane.cwd) : "";
  return { program, name: tab.named ? tab.name : title || program?.name || "Terminal" };
}

function ago(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  return minutes < 1 ? "now" : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

function tabState(t, { status, changed_at }) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  if (status === "blocked" || status === "done") return div().size(6).rounded_full().flex_none().bg(t[status]);
  return changed_at ? div().flex_none().text_size(11).text_color(t.dim).child(ago(changed_at)) : null;
}

/** Made with `new`, which also runs Herdr's init(): machines, folding, reconnecting and menus are Herdr's. */
export class Spaces extends /** @type {any} */ (HerdrSpaces) {
  init(props, cx) {
    super.init(props, cx);
    this.drag = null; // { kind, from, over }
    this.hovered = null; // the machine under the pointer
    this.os = {}; // machine -> what `uname -s` says there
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

  /** Herdr's asks git about every space here; this list shows none of it. */
  checkNew() {}

  osOf(machine, connected, cx) {
    if (!machine) return window()?.platform;
    if (connected && !(machine in this.os)) {
      this.os[machine] = null;
      cx.spawn(async (context) => {
        const result = await exec("uname", ["-s"], { on: machine, timeout: 5000 }).catch(() => null);
        if (result?.code !== 0) return;
        this.os[machine] = result.stdout.trim();
        context.notify();
      });
    }
    return this.os[machine];
  }

  /** Click, or drag onto another of the same `kind`. `index` is its place, for the side the line is drawn on. */
  grip(el, t, { kind, key, index, click, drop }) {
    const drag = this.drag?.kind === kind ? this.drag : null;
    return el.relative()
      .when(Boolean(drag) && drag?.over === key && drag?.from !== key, (row) => {
        const line = div().absolute().left(0).right(0).h(2).bg(t.accent);
        return row.child(drag.index < index ? line.bottom(0) : line.top(0));
      })
      .on_mouse_down("left", () => { this.drag = { kind, from: key, over: key, index }; })
      .on_mouse_move((_e, cx) => {
        if (this.drag?.kind !== kind || this.drag.over === key) return;
        this.drag.over = key;
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.drag?.kind === kind ? this.drag.from : null;
        this.drag = null;
        if (from === key) click();
        else if (from !== null) drop(from);
        cx.notify();
      });
  }

  machineRow(machine, index, keys, t, cx) {
    const key = machineKey(machine);
    const info = this.machines.find((m) => m.name === machine) ?? this.reconnecting[machine]?.machine;
    const connected = !machine || info?.state === "connected";
    const rebuilt = this.rebuilt(info) || Boolean(this.reconnecting[machine]);
    const asks = rebuilt || info?.state === "needs_login";
    const row = h_flex().id(`machine-${machine ?? "local"}`).h(32).flex_none().px(8).gap(9).items_center().rounded(8).cursor_pointer()
      .on_hover((hovered, context) => {
        if (hovered) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        context.notify();
      })
      .on_mouse_down("right", (e) => openHostMenu(key, e))
      .child(hostIcon(t, key, osIcon(this.osOf(machine, connected, cx))))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(machine ?? "This computer"))
      .when(connected && this.hovered === key, (el) => el.child(
        div().id(`machine-add-${machine ?? "local"}`).size(20).flex_none().flex().items_center().justify_center().rounded(5)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("New space")
          .on_mouse_down("left", (_e, context) => context.stop_propagation())
          .on_click(() => run("space.new", { machine: machine ?? "" }))
          .child(svg("mods/workspace-chrome/plus.svg").size(13)),
      ))
      .when(Boolean(machine), (el) => el.child(
        div().id(`machine-state-${machine}`).size(20).mr(-6).flex_none().flex().items_center().justify_center()
          .tooltip(rebuilt ? "Rebuilt or replaced. Click to connect to the new one." : (info?.state ?? "asleep").replace(/_/g, " "))
          .on_mouse_down("left", (_e, context) => context.stop_propagation())
          .on_click((_e, context) => (rebuilt ? this.reconnect(info, context) : run("app.settings", { section: "machines" })))
          .child(div().size(7).rounded_full().bg(connected ? t.ansi2 : asks ? t.blocked : t.dim)),
      ));
    return this.grip(row, t, {
      kind: "machine", key, index,
      click: () => {
        if (!this.folded.delete(machine)) this.folded.add(machine);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
      },
      drop: (from) => setShared(MACHINE_ORDER_KEY, reorderMachineKeys(keys, from, key)),
    });
  }

  /** With one terminal in it the row stands for that too; more are listed below it. */
  spaceRow(space, tabs, index, t) {
    const on = space.active && tabs.length < 2;
    const state = tabs.length === 1 ? tabState(t, tabs[0]) : null;
    const row = h_flex().id(`space-${space.id}`).h(30).flex_none().px(8).gap(9).items_center().rounded(8).cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("right", () => this.menu(space))
      .child(div().size(9).mx(3).flex_none().rounded(3).bg(spaceColor(t, space.id)))
      .child(div().flex_1().min_w(0).truncate().child(space.name))
      .when(Boolean(state), (el) => el.child(state));
    return this.grip(row, t, {
      kind: `space:${machineKey(space.machine)}`, key: space.id, index,
      click: () => run("space.select", { id: space.id }),
      drop: (from) => run("space.move", { id: from, index: spaces().findIndex((s) => s.id === space.id) + 1 }),
    });
  }

  tabRow(space, tab, t) {
    const on = space.active && tab.active;
    const { program, name } = tabInfo(tab);
    const icon = program?.icon ?? "mods/workspace-chrome/terminal.svg";
    const state = tabState(t, tab);
    return h_flex().id(`space-tab-${tab.id}`).h(30).flex_none().pl(32).pr(8).gap(9).items_center().rounded(8).cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("tab.select", { id: tab.id }))
      .on_mouse_down("right", (e) => openPointerPopup({ mod: "menu", width: 200, props: { tab: "tab", target: { id: tab.id, space: space.id } } }, e))
      .child(program?.icon && !program.tint ? image(icon).size(14).flex_none() : svg(icon).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(Boolean(state), (el) => el.child(state));
  }

  renderList(folded, cx) {
    const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
    const known = [...this.machines, ...Object.keys(this.reconnecting).map((name) => ({ name }))];
    const { machineKeys, spaces: list } = orderedSpaces(spaces(), known, shared(MACHINE_ORDER_KEY));
    const rows = [];
    let at = -1; // the active row's place in the list
    machineKeys.forEach((key, n) => {
      const machine = key === LOCAL_MACHINE_KEY ? null : key;
      if (folded && !list.some((s) => machineKey(s.machine) === key)) return;
      if (rows.length > 0) rows.push(div().h(1).my(6).flex_none().bg(t.border));
      if (!folded) rows.push(this.machineRow(machine, n, machineKeys, t, cx));
      if (!folded && this.folded.has(machine)) return;
      list.forEach((space, i) => {
        if (machineKey(space.machine) !== key) return;
        if (space.active) at = rows.length;
        if (folded) { // the numbers of the shortcuts
          rows.push(this.compact({ w: space, i }, t));
          return;
        }
        const tabs = space.tabs.filter((tab) => tab.active || !tab.settled);
        rows.push(this.spaceRow(space, tabs, i, t));
        if (tabs.length < 2) return;
        for (const tab of tabs) {
          if (space.active && tab.active) at = rows.length;
          rows.push(this.tabRow(space, tab, t));
        }
      });
    });
    const active = list.find((s) => s.active);
    const shown = `${active?.id} ${active?.tabs.find((tab) => tab.active)?.id} ${at}`;
    if (shown !== this.revealed) {
      this.revealed = shown;
      if (at >= 0) this.scroll.scroll_to_item(at);
    }
    return v_flex().id("tendr-spaces").flex_1().min_h(0).gap(1).pb(8).overflow_y_scrollbar().track_scroll(this.scroll)
      .on_window_mouse_move((e, context) => {
        if (e.pressed_button === "left" || !this.drag) return;
        this.drag = null;
        context.notify();
      })
      .children(rows);
  }
}
