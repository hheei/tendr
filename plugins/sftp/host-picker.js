// @ts-check
import { div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { hostIcon } from "../lib/host-icons.js";
import { hostLabel } from "../lib/hosts.js";
import { hostKey, orderHosts, reorderHostKeys } from "./ops.js";
import { getHostPrefs, saveHostPrefs } from "./overlays.js";
import { sftpIcon } from "./icons.js";
import { CLEAR, TEXT, field, floating, iconButton, menuRow, row, stop } from "../lib/ui.js";

export function closeHostDropdown(view) {
  view.hostMenuOpen = false;
  view.hostFilter = "";
  view.pressedHost = null;
  view.dragOverHost = null;
  view.hoveredHost = null;
}

export function renderHostDropdown(view, t, onSwitchHost) {
  const rawHosts = view.hosts.length ? view.hosts : [null];
  const prefs = getHostPrefs();
  const hiddenSet = new Set(prefs.hidden);
  const allOrdered = orderHosts(rawHosts, prefs.order, prefs.hidden, prefs.showHidden);
  const allKeys = orderHosts(rawHosts, prefs.order, [], true).map(hostKey);
  const q = String(view.hostFilter || "").trim().toLowerCase();
  const hosts = q ? allOrdered.filter((h) => hostLabel(h).toLowerCase().includes(q)) : allOrdered;
  const current = view.panes.b.host ?? null;
  const hiddenCount = prefs.hidden.filter((k) => allKeys.includes(k)).length;
  const showSearch = allOrdered.length > 6 || Boolean(q);
  const listHeight = Math.min(248, Math.max(1, hosts.length) * 31 + 10);

  return floating(t, v_flex().id("tendr-sftp-host-menu").w(224).mt(4))
    .on_mouse_down_out((_e, context) => {
      if (view.overHostButton) return;
      closeHostDropdown(view);
      view.handle.focus();
      context.notify();
    })
    .on_mouse_up("left", (_e, context) => {
      if (view.pressedHost) {
        view.pressedHost = null;
        view.dragOverHost = null;
        context.notify();
      }
    })
    .on_scroll_wheel((_e, context) => context.stop_propagation())
    .when(showSearch, (el) => el.child(div().p(5).border_b(1).border_color(t.border).child(field(t, "sftp-host-filter", view.hostFilterInput))))
    .child(
      v_flex()
        .id("sftp-host-scroll")
        .w_full().max_h(listHeight).overflow_y_scrollbar().p(5)
        .when(hosts.length === 0, (el) => el.child(
          div().py(10).text_center().text_size(TEXT.small).text_color(t.dim).child("No matching hosts"),
        ))
        .children(hosts.map((host, i) => {
          const key = hostKey(host);
          const active = current === (host ?? null);
          const isHidden = hiddenSet.has(key);
          const isHovered = view.hoveredHost === key;
          const isDragging = view.pressedHost === key && view.dragOverHost && view.dragOverHost !== key;
          const isDropTarget = view.pressedHost && view.pressedHost !== key && view.dragOverHost === key;
          return row(t, `sftp-pick-host-${i}`)
            .h(31).border_1().border_color(isDropTarget ? t.accent : CLEAR)
            .when(isHidden || isDragging, (el) => el.opacity(0.55))
            .on_hover((hovered, context) => {
              const prevHovered = view.hoveredHost;
              const prevDragOver = view.dragOverHost;
              if (hovered) view.hoveredHost = key;
              else if (view.hoveredHost === key) view.hoveredHost = null;
              if (view.pressedHost) {
                view.dragOverHost = hovered ? key : (view.dragOverHost === key ? null : view.dragOverHost);
              }
              if (view.hoveredHost !== prevHovered || view.dragOverHost !== prevDragOver) {
                context.notify();
              }
            })
            .on_mouse_down("left", (_e, context) => {
              context.stop_propagation();
              view.pressedHost = key;
              view.dragOverHost = key;
            })
            .on_mouse_up("left", (_e, context) => {
              context.stop_propagation();
              const from = view.pressedHost;
              view.pressedHost = null;
              view.dragOverHost = null;
              if (from && from !== key) {
                saveHostPrefs({ ...prefs, order: reorderHostKeys(allKeys, from, key) });
                context.notify();
                return;
              }
              closeHostDropdown(view);
              view.handle.focus();
              onSwitchHost(view, "b", host ?? null, context);
            })
            .child(hostIcon(t, host))
            .child(div().flex_1().min_w(0).truncate().child(hostLabel(host)))
            .when(active && !isHovered, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent)))
            .when(host !== null && isHovered && !view.pressedHost, (el) => el.child(
              iconButton(t, `sftp-hide-host-${key}`, sftpIcon(isHidden ? "eye" : "eye-off"), isHidden ? "Unhide host" : "Hide host", (context) => {
                const nextHidden = new Set(prefs.hidden);
                if (nextHidden.has(key)) nextHidden.delete(key);
                else nextHidden.add(key);
                saveHostPrefs({ ...prefs, hidden: [...nextHidden] });
                context.notify();
              }, { size: 20 }).on_mouse_up("left", stop),
            ));
        })),
    )
    .when(hiddenCount > 0 || prefs.showHidden, (el) => el.child(
      div().p(5).border_t(1).border_color(t.border).child(menuRow(t, "sftp-toggle-hidden-hosts",
        prefs.showHidden ? "Hide hidden hosts" : `Show hidden (${hiddenCount})`, (context) => {
          saveHostPrefs({ ...prefs, showHidden: !prefs.showHidden });
          context.notify();
        }, { icon: sftpIcon(prefs.showHidden ? "eye-off" : "eye") })),
    ));
}
