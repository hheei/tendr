// @ts-nocheck
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared } from "herdr";
import {
  KINDS, filterItems, groupItems, sourceGroups, counts,
  targetList, waitsForSync, needsLook, syncScopes, resourceProgress,
} from "../model.js";
import { dualSurfaces } from "../../lib/surfaces.js";
import { TEXT, button, field, row, segments, spinner, sectionAction } from "../../lib/ui.js";
import { glyphPath, icon, skeleton, note } from "../shared-ui.js";

export function createLibraryMethods({ request, IN_SYNC_VIEW }) {
  return {
    renderLibrary(t, ctx, s = dualSurfaces(t), refreshNow = null) {
      if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
      const scope = this.project ? this.scope : "global", raw = this.raw, all = this.items, showScope = Boolean(this.project) && scope === "all";
      const kc = counts(filterItems(all, { scope, kind: null, query: "" }));
      const listed = filterItems(all, { scope, kind: this.kind, query: this.query });
      const groups = groupItems(listed), notices = listed.filter(needsLook), unknown = listed.filter((i) => !i.notice && i.state === "unknown");
      const live = groups.ok.filter((i) => i.state !== "off"), off = groups.ok.filter((i) => i.state === "off");

      const progress = resourceProgress(raw, scope);
      const waits = filterItems(all, { scope, kind: null, query: "" }).filter(waitsForSync), due = waits.length || targetList(raw, scope).scopes.length;
      const sync = () => request({ op: "sync", on: ctx.on, project: this.project, scopes: syncScopes(all, raw, scope), plugins: waits.some((i) => i.kind === "plugins") });
      const libBusy = this.busyAt(ctx.on);
      const libReady = Object.keys(raw).length > 0 && !progress.incomplete;
      const libSyncPrimary = Boolean(due) && libReady && !libBusy;
      const libToolbar = h_flex().flex_none().gap(8).items_center()
        .child(sectionAction(t, "install", "Add", () => this.openInstall(ctx), { icon: glyphPath("plus-circle") }))
        .child(sectionAction(
          t,
          libBusy ? "sync-busy" : libReady ? "sync-library" : "sync-wait",
          !libReady ? (progress.incomplete ? "Unconfirmed" : "Sync") : libBusy ? "Working…" : "Sync",
          libReady && !libBusy ? sync : () => {},
          { icon: libBusy ? spinner(t.muted) : glyphPath("sync"), color: libSyncPrimary ? t.accent : t.muted, disabled: !libReady || libBusy },
        ));
      const header = this.pageHeader(t, "Library", {
        s,
        right: [
          Boolean(this.project) ? this.scopeSwitch(t) : null,
          libToolbar,
        ],
        refreshNow,
      });
      const controls = v_flex().flex_none().px(24).pb(10).gap(10)
        .child(h_flex().child(segments(t, "kind", KINDS.map(([k, label]) => [k, `${label} ${progress.unknown.has(k) ? "…" : kc[k]}`]), this.kind, (k, cx) => { this.kind = k; cx.notify(); }, { pill: true })))
        .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

      let list;
      if (!this.loadedAt && !progress.available && !this.error) list = skeleton(t, 6);
      else if (this.error && !all.length) {
        list = v_flex().p(16).gap(8).child(h_flex().gap(7).items_center().text_color(t.ansi1).child(icon("alert", 14, t.ansi1)).child("skillshare could not be read")).child(note(t, this.error));
      } else {
        const rows = (items) => items.map((i) => this.row(t, i, showScope, ctx));
        const sections = [...rows(unknown)];
        if (notices.length) sections.push(this.groupHeader(t, "notices", `NEED A LOOK · ${notices.length}`, t.muted, null), ...rows(notices));
        if (groups.sync.length) sections.push(this.groupHeader(t, "sync", `NEEDS SYNC · ${groups.sync.length}`, t.blocked, null), ...rows(groups.sync));
        if (groups.update.length) {
          const remaining = groups.update.filter((i) => !i.doing);
          sections.push(this.groupHeader(t, "update", `UPDATE AVAILABLE · ${groups.update.length}`, t.accent,
            remaining.length > 1 ? button(t, "update-all", "Update all", (cx) => this.updateAll(remaining, ctx, cx), { small: true }) : null, true), ...rows(groups.update));
        }
        const groupable = this.kind === "skills" || this.kind === "agents", bySource = groupable && shared(IN_SYNC_VIEW) !== "list";
        if (live.length) sections.push(this.groupHeader(t, "ok", `IN SYNC · ${live.length}`, t.muted, null).when(groupable, (el) => el.child(this.viewSwitch(t, bySource))));
        if (bySource) {
          const { groups: sources, rows: single } = sourceGroups(live);
          for (const g of sources) {
            const open = Boolean(this.query) || this.expanded.has(g.key);
            sections.push(this.sourceNode(t, g, open));
            if (open) sections.push(...g.items.map((i) => div().pl(16).child(this.row(t, i, showScope, ctx))));
          }
          sections.push(...rows(single));
        } else sections.push(...rows(live));
        if (off.length) sections.push(this.groupHeader(t, "off", `OFF · ${off.length}`, t.muted, null), ...rows(off));
        if (groups.notes.length) sections.push(this.groupHeader(t, "notes", `MEMORY NOTES · ${groups.notes.length}`, t.muted, null), ...rows(groups.notes));
        if (!listed.length) sections.push(div().px(18).py(14).child(note(t, progress.unknown.has(this.kind) ? "This inventory is not confirmed yet." : this.query ? "Nothing matches the filter." : `No ${KINDS.find(([k]) => k === this.kind)[1].toLowerCase()} here yet.`)));
        list = v_flex().px(10).pb(20).children(sections);
      }
      return v_flex().flex_1().min_h(0).child(header).child(controls)
        .children(progress.pending.length ? [div().px(24).py(6).child(note(t, `Still reading ${progress.pending.join(", ")}…`))] : [])
        .children(progress.errors.map((message) => div().px(24).py(6).child(note(t, message, t.ansi1))))
        .child(div().id("list").flex_1().min_h(0).overflow_y_scrollbar().child(list));
    },

    groupHeader(t, id, label, color, action, allowWhileBusy = false) {
      return h_flex().id(`group-${id}`).min_h(24).px(18).pt(14).pb(4).gap(8).items_center()
        .child(div().flex_1().text_size(TEXT.tiny).font_semibold().text_color(color).child(label))
        .when(Boolean(action), (el) => el.child(!allowWhileBusy && this.busyAt(this.ctx?.on) ? button(t, `${id}-busy`, "Working…", null, { small: true, disabled: true }) : action));
    },

    viewSwitch(t, bySource) {
      return segments(t, "in-sync-view", [["list", "List"], ["source", "By source"]], bySource ? "source" : "list",
        (k, cx) => { setShared(IN_SYNC_VIEW, k === "list" ? "list" : null); cx.notify(); });
    },

    sourceNode(t, group, open) {
      return row(t, `src-${group.key}`).mx(8)
        .on_click((_e, cx) => { if (this.expanded.has(group.key)) this.expanded.delete(group.key); else this.expanded.add(group.key); cx.notify(); })
        .child(icon(open ? "chevron-down" : "chevron-right", 14, t.muted))
        .child(icon(group.repo ? "git" : "folder", 13, t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_medium().child(group.label))
        .child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(group.items.length)));
    },
  };
}
