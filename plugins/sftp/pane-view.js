// @ts-check
import { div, svg } from "gpui-kit";
import { Popup, Scrollbar, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { hostIcon } from "../lib/host-icons.js";
import { hostLabel, joinPath, parentPath } from "../lib/hosts.js";
import { getTendrPrefs, setTendrPrefs } from "../lib/prefs.js";
import { CLEAR, RADIUS, TEXT, button, dot, field, floating, iconButton, stop, tint } from "../lib/ui.js";
import { SFTP_CLOSE_ICON, formatFileSize, lsColorForEntry, sftpCopyLabel, sftpIcon } from "./icons.js";
import { closeHostDropdown, renderHostDropdown } from "./host-picker.js";
import { hostKey, pathBreadcrumbs } from "./ops.js";
import { showHiddenFor } from "./overlays.js";
import { PAD, ROW, cancel, dropTarget, isSelected, marqueeBox, press, visibleEntries } from "./pointer.js";

function copyStatus(job) {
  const label = sftpCopyLabel(job);
  const to = hostLabel(job.dst.host);
  if (job.stopping) return [`Stopping ${label}…`];
  if (job.state === "checking") return [`Comparing ${label}…`];
  if (job.state === "verifying") return [`Checking ${label}…`];
  if (job.state === "asking") return [job.differ === 1 ? "1 file is different" : `${job.differ} files are different`, `in ${to}:${job.dst.dir}`];
  if (job.state === "failed") return ["Copy stopped", job.error];
  return [
    `Copying ${label} to ${to}`,
    [
      job.total ? `${formatFileSize(job.done)} of ${formatFileSize(job.total)}` : "",
      job.speed ? `${formatFileSize(Math.round(job.speed))}/s` : "",
      job.route === "relay" ? "via Local" : "",
    ].filter(Boolean).join(" · "),
  ];
}

export function renderActionBar(view, t, ops) {
  const job = view.copy;
  const [text, detail] = copyStatus(job);
  const share = job.state === "copying" && job.total ? Math.min(1, job.done / job.total) : null;
  const bar = floating(t, h_flex().id("sftp-floating-bar").max_w_full().h(38).px(4).gap(4).items_center().text_size(TEXT.small))
    .child(dot(job.state === "failed" ? t.blocked : job.state === "asking" ? t.ansi3 : t.accent).ml(8).mr(4))
    .child(h_flex().id("sftp-copy-status").min_w(0).pr(4).gap(8).items_center()
      .when(job.state === "failed", (el) => el.tooltip(job.error))
      .child(div().min_w(0).truncate().text_color(t.foreground).child(text))
      .when(Boolean(detail), (el) => el.child(div().min_w(0).truncate().text_color(t.muted).child(detail))))
    .when(share !== null, (b) => b.child(
      div().id("sftp-copy-progress").w(72).h(3).mr(4).flex_none().rounded_full().overflow_hidden().bg(t.selected)
        .child(div().id("sftp-copy-progress-fill").h(3).w(Math.round(72 * share)).rounded_full().bg(t.accent)
          .transition("width", { duration: 120, easing: "ease-out" }))))
    .when(job.state === "asking", (b) => b
      .child(button(t, "sftp-copy-replace", "Replace", (context) => ops.answerCopy(view, "replace", context)))
      .child(button(t, "sftp-copy-keep", "Keep those", (context) => ops.answerCopy(view, "keep", context))))
    .when(job.state === "failed", (b) => b
      .child(button(t, "sftp-copy-retry", "Continue", (context) => ops.startCopies(view, [job, ...job.next], context)))
      .child(iconButton(t, "sftp-copy-cancel", SFTP_CLOSE_ICON, "Close", (context) => ops.stopCopy(view, context))))
    .when(job.state !== "failed" && !job.stopping, (b) => b
      .child(button(t, "sftp-copy-cancel", "Cancel", (context) => ops.stopCopy(view, context))));

  return div()
    .absolute().bottom(12).left_0().right_0().px(14)
    .flex().justify_center()
    .child(bar);
}

export function renderDragged({ from, names, at }, t, view) {
  const folders = new Set(view.panes[from].entries.filter((e) => e.dir).map((e) => e.name));
  return v_flex().id("sftp-dragged").absolute().left(at.x + 22).top(at.y + 10).gap(3)
    .children(names.slice(0, 5).map((name) => h_flex().gap(5).items_center()
      .child(svg(`mods/files/${folders.has(name) ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().max_w(220).px(7).py(1).rounded_full().truncate().bg(t.accent).text_color(t.background).text_size(TEXT.small).child(name))))
    .when(names.length > 1, (el) => el.child(h_flex().absolute().left(-9).top(-9).h(16).min_w(16).px(4)
      .items_center().justify_center().rounded_full().bg(t.blocked).text_color(t.background).text_size(TEXT.tiny).child(String(names.length))));
}

function yaziLinemode(view, slot, entry, prefs, showHidden) {
  const p = view.panes[slot];
  if (entry.dir) {
    if (!prefs.sftpDirCounts) return "";
    const abs = joinPath(p.root, entry.name);
    const cached = view.dirCounts.get(`${hostKey(p.host)}:${abs}`);
    if (!cached) return "";
    return String(showHidden ? cached.total : cached.nonHidden);
  }
  return formatFileSize(entry.size);
}

function renderRowItem(view, slot, list, idx, t, prefs, target, showHidden, ops) {
  const p = view.panes[slot];
  const entry = list[idx];
  const abs = joinPath(p.root, entry.name);
  const isHovered = view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name;
  const selected = isSelected(view, slot, entry.name);
  const prevSelected = idx > 0 && isSelected(view, slot, list[idx - 1].name);
  const nextSelected = idx + 1 < list.length && isSelected(view, slot, list[idx + 1].name);
  const topRadius = selected && prevSelected ? 0 : RADIUS.control;
  const bottomRadius = selected && nextSelected ? 0 : RADIUS.control;
  const isRenaming = Boolean(view.renaming?.slot === slot && view.renaming?.name === entry.name);
  const isDropHere = target?.slot === slot && target.dir === abs;
  const showHoverActions = isHovered && !isRenaming && !view.drag && !view.press?.marquee;

  const itemCore = isRenaming
    ? field(t, `sftp-rename-input-${slot}-${entry.name}`, view.renameInput, { small: true, on: true })
      .flex_1()
      .on_mouse_up("left", stop)
      .on_mouse_down_out((_e, context) => {
        if (view.renaming) {
          view.renaming = null;
          view.handle.focus();
          context.notify();
        }
      })
    : h_flex()
      .id(`sftp-item-${slot}-${entry.name}`)
      .h_full().gap(7).min_w(0).items_center()
      .on_mouse_down("left", () => { view.onText = true; })
      .on_mouse_down("right", (e, context) => {
        context.stop_propagation();
        ops.openItemMenu(view, slot, entry, e);
      })
      .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().min_w(0).truncate().text_color(prefs.sftpColorNames ? lsColorForEntry(entry, t) : t.foreground).child(entry.name));

  return h_flex()
    .id(`sftp-${slot}-${entry.name}`)
    .h(ROW).w_full().flex_none().px(8).gap(4)
    .items_center().rounded_t(topRadius).rounded_b(bottomRadius)
    .when(selected, (el) => el.bg(t.selected))
    .when(isDropHere, (el) => el.bg(tint(t.accent, "38")))
    .when(!selected && !view.drag && !view.press?.marquee, (el) => el.hover((s) => s.bg(t.hover)))
    .on_hover((hovered, context) => {
      if (hovered) view.hoveredRow = { slot, name: entry.name };
      else if (view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name) {
        view.hoveredRow = null;
      }
      context.notify();
    })
    .on_mouse_down("left", (e, context) => {
      context.stop_propagation();
      const onText = view.onText;
      view.onText = false;
      if (isRenaming) return;
      view.handle.focus();
      if (e.click_count >= 2) {
        cancel(view);
        ops.openEntry(view, slot, entry, context);
        return;
      }
      press(view, slot, entry.name, e, onText);
      context.notify();
    })
    .on_mouse_up("left", (_e, context) => {
      if (!isRenaming) ops.finishDrag(view, slot, entry.dir ? abs : p.root, context);
    })
    .on_drop((e, context) => {
      if (!e?.paths?.length || !p.root || p.error) return;
      ops.runTransfer(view, null, e.paths, p.host, entry.dir ? abs : p.root, slot, context);
    })
    .child(itemCore)
    .when(!isRenaming, (el) => el.child(div()
      .id(`sftp-space-${slot}-${entry.name}`)
      .flex_1().h_full().min_w(8)
      .on_mouse_down("right", (e, context) => {
        context.stop_propagation();
        ops.openDirMenu(slot, e);
      })))
    .when(!isRenaming, (el) => {
      const meta = showHoverActions ? "" : yaziLinemode(view, slot, entry, prefs, showHidden);
      return el.child(h_flex().id(`sftp-trail-${slot}-${entry.name}`).w(44).h_full().flex_none().justify_end().items_center().gap(2)
        .children(showHoverActions
          ? [
            ...(entry.dir ? [] : [iconButton(t, `sftp-preview-${slot}-${entry.name}`, sftpIcon("eye"), "Preview", (context) => ops.openEntry(view, slot, entry, context), { size: 20 })]),
            iconButton(t, `sftp-dl-${slot}-${entry.name}`, sftpIcon("download"), "Download", (context) => ops.downloadItems(view, p.host, [abs], context), { size: 20 }),
          ].map((action) => action.on_mouse_up("left", stop))
          : meta
            ? [div().id(`sftp-meta-${slot}-${entry.name}`).truncate().text_size(TEXT.tiny).text_color(t.dim)
              .on_mouse_down("left", () => { view.onText = true; }).child(meta)]
            : []));
    });
}

function renderBreadcrumbs(view, slot, p, t, ops) {
  const all = pathBreadcrumbs(p.root || "/");
  const collapsed = all.length > 4 && !p.crumbsExpanded;
  const shown = collapsed
    ? [all[0], { label: "…", path: "__ellipsis__" }, ...all.slice(-2)]
    : all;
  const items = [];
  shown.forEach((crumb, idx) => {
    const isLast = idx === shown.length - 1;
    if (idx > 0) {
      items.push(svg("mods/files/chevron-right.svg").size(10).flex_none().text_color(t.dim));
    }
    if (crumb.path === "/") {
      items.push(div().id(`sftp-crumb-${slot}-${idx}`).px(2).py(1).flex_none().text_size(TEXT.small).text_color(t.dim).child("/"));
      return;
    }
    if (crumb.path === "__ellipsis__") {
      items.push(
        div()
          .id(`sftp-crumb-more-${slot}`)
          .px(4).py(1).rounded(RADIUS.mark).flex_none().cursor_pointer()
          .text_size(TEXT.small).text_color(t.muted)
          .tooltip("Expand full path")
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, context) => {
            context.stop_propagation();
            p.crumbsExpanded = true;
            context.notify();
          })
          .child("…"),
      );
      return;
    }
    items.push(
      div()
        .id(`sftp-crumb-${slot}-${idx}`)
        .px(3).py(1).rounded(RADIUS.mark).flex_none().cursor_pointer()
        .text_size(TEXT.small)
        .text_color(isLast ? t.foreground : t.muted)
        .when(isLast, (el) => el.font_medium())
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .on_mouse_down("left", stop)
        .on_click((_e, context) => {
          context.stop_propagation();
          if (crumb.path !== p.root) ops.navigatePane(view, slot, crumb.path, context);
        })
        .child(crumb.label),
    );
  });
  return items;
}

export function renderHostPane(view, slot, t, ops, actions = [], macNative = false) {
  const p = view.panes[slot];
  const scrollId = `sftp-tree-${slot}`;
  const target = dropTarget(view);
  const isDropPane = target?.slot === slot && target.dir === p.root;
  const shownEntries = visibleEntries(p);
  const prefs = getTendrPrefs();
  const showHidden = showHiddenFor(slot);

  const crumbStrip = h_flex()
    .id(`sftp-crumbs-${slot}`)
    .flex_1().min_w(0).h_full().items_center().gap(2)
    .when(p.crumbsExpanded, (el) => el.overflow_x_scroll())
    .when(!p.crumbsExpanded, (el) => el.overflow_hidden())
    .children(renderBreadcrumbs(view, slot, p, t, ops));

  const pathButton = (id, icon, tip, go) => iconButton(t, `sftp-${id}-${slot}`, sftpIcon(icon), tip, go, { size: 20 });
  const pathBox = p.editingPath
    ? field(t, `sftp-path-input-${slot}`, p.pathInput, { small: true, on: true })
      .flex_1()
      .on_mouse_down_out((_e, context) => {
        if (p.editingPath) {
          p.editingPath = false;
          view.handle.focus();
          context.notify();
        }
      })
    : h_flex()
      .id(`sftp-path-${slot}`)
      .flex_1().min_w(0).h(24).pl(4).pr(3).gap(2).items_center()
      .rounded(RADIUS.control).cursor_text()
      .hover((s) => s.bg(t.hover))
      .on_hover((hovered, context) => {
        let changed = false;
        if (p.pathHovered !== hovered) {
          p.pathHovered = hovered;
          changed = true;
        }
        if (!hovered && p.crumbsExpanded) {
          p.crumbsExpanded = false;
          changed = true;
        }
        if (changed) context.notify();
      })
      .on_mouse_down_out((_e, context) => {
        if (p.crumbsExpanded) {
          p.crumbsExpanded = false;
          context.notify();
        }
      })
      .on_click((_e, context) => {
        p.editingPath = true;
        p.pathHovered = false;
        p.pathInput.set_value(p.root || "/");
        p.pathInput.focus();
        context.notify();
      })
      .child(crumbStrip)
      .child(h_flex().id(`sftp-path-nav-${slot}`).w(64).flex_none().justify_end().items_center().gap(2)
        .opacity(p.pathHovered ? 1 : 0).transition("opacity", { duration: 100, easing: "ease-out" })
        .when(p.pathHovered, (el) => el.children([
          p.history.length > 0 && pathButton("back", "arrow-left", "Back", (context) => ops.goBack(view, slot, context)),
          pathButton("home", "home", "Home directory", (context) => ops.navigatePane(view, slot, "~", context)),
          Boolean(p.root && p.root !== "/")
            && pathButton("up", "arrow-up", "Parent directory", (context) => ops.navigatePane(view, slot, parentPath(p.root), context)),
        ].filter(Boolean))));

  const followTerminal = prefs.sftpFollowTerminal;
  const hostBadge = slot === "a"
    ? button(t, "sftp-host-a", hostLabel(p.host), (context) => {
      setTendrPrefs({ sftpFollowTerminal: !followTerminal });
      context.notify();
    }, { kind: "quiet", small: true, icon: hostIcon(t, p.host), color: followTerminal ? t.foreground : t.muted })
      .font_medium()
      .tooltip(followTerminal ? "Following terminal" : "Pinned")
      .child(dot(followTerminal ? t.accent : t.dim, 5, !followTerminal))
    : Popup.new(
      "sftp-host-b-popup",
      button(t, "sftp-host-b", hostLabel(p.host), (context) => {
        if (view.hostMenuOpen) {
          closeHostDropdown(view);
          view.handle.focus();
        } else {
          view.hostMenuOpen = true;
          view.hostFilter = "";
          view.hostFilterInput.set_value("");
          if (view.hosts.length > 6) view.hostFilterInput.focus();
        }
        context.notify();
      }, { kind: "quiet", small: true, icon: hostIcon(t, p.host), color: t.foreground })
        .font_medium()
        .tooltip("Switch Host B")
        .on_hover((hovered) => { view.overHostButton = hovered; })
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim)),
    ).when(view.hostMenuOpen, (el) => el.content(renderHostDropdown(view, t, ops.switchPaneHost)));

  const paneHeader = h_flex()
    .id(`sftp-pane-header-${slot}`)
    .h(40).flex_none().px(8).gap(6).items_center()
    .when(macNative && slot === "a", (el) => el.child(div().w(66).h(12).flex_none()))
    .child(hostBadge)
    .child(pathBox)
    .children(actions);

  const box = marqueeBox(view, slot);
  const hasRows = shownEntries.length > 0 && !p.error;
  const body = div()
    .id(`sftp-drop-${slot}`)
    .flex_1().min_h(0).relative().overflow_hidden()
    .border_1().border_color(isDropPane ? tint(t.accent, "70") : CLEAR)
    .on_hover((hovered, context) => {
      if (hovered) view.overPane = slot;
      else if (view.overPane === slot) view.overPane = null;
      if (view.drag) context.notify();
    })
    .on_mouse_down("left", (e, context) => {
      context.stop_propagation();
      view.handle.focus();
      press(view, slot, null, e);
      context.notify();
    })
    .on_mouse_down("right", (e, context) => {
      context.stop_propagation();
      ops.openDirMenu(slot, e);
    })
    .on_mouse_up("left", (_e, context) => {
      ops.finishDrag(view, slot, p.root, context);
    })
    .on_drop((e, context) => {
      if (!e?.paths?.length || !p.root || p.error) return;
      ops.runTransfer(view, null, e.paths, p.host, p.root, slot, context);
    })
    .child(hasRows
      ? div().absolute().inset_0().px(PAD).pb(view.copy ? 56 : 10)
        .child(v_virtual_list(
          scrollId,
          shownEntries.length,
          ROW,
          (i) => shownEntries[i].name,
          (range) => {
            const out = [];
            for (let i = range.start; i < range.end; i++) {
              out.push(renderRowItem(view, slot, shownEntries, i, t, prefs, target, showHidden, ops));
            }
            return out;
          },
        ).track_scroll(p.scroll).size_full())
      : div().id(scrollId).absolute().inset_0().px(PAD).p(8).text_size(TEXT.small).text_color(t.dim)
        .child(p.error || (p.loading ? "Loading…" : "Empty directory")))
    .when(hasRows, (el) => el.child(Scrollbar.vertical(scrollId).viewport_from_layout().absolute().inset_0()))
    .children(box ? [div().id("sftp-marquee").absolute().left(box.left).top(box.top).w(box.width).h(box.height)
      .border_1().border_color(tint(t.accent, "b0")).bg(tint(t.accent, "28"))] : []);

  return v_flex()
    .id(`sftp-pane-${slot}`)
    .flex_1().h_full().min_w(0).min_h(0)
    .child(paneHeader)
    .child(body);
}
