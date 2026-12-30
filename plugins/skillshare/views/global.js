// @ts-nocheck
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  KINDS, filterItems, rowState, targetList, waitsForSync, needsLook, resourceProgress,
} from "../model.js";
import { dualSurfaces } from "../../lib/surfaces.js";
import {
  RADIUS, TEXT, dot, field, segments, spinner, stop, toggle,
  separatedRows, surfaceCard, surfaceGroup, sectionAction,
} from "../../lib/ui.js";
import { agentIcon, glyphPath, skeleton, note } from "../shared-ui.js";

export function createGlobalMethods({ request }) {
  return {
    renderGlobal(t, ctx, s = dualSurfaces(t), refreshNow = null) {
      if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
      if (!this._selectGlobalBase) this.initSelectors();
      const g = this.raw?.global, ps = this.projects ?? [], gh = this.globalHarness ?? "all";
      const { gv, kc } = this._selectGlobalBase(g, this.items, ps, gh);
      const gl = this.kind === "skills" ? this._selectGlobalSkills(g, this.items, ps, this.query, this.descriptions) : null;
      const listed = this.kind === "skills" ? [] : filterItems(gv.items, { scope: "global", kind: this.kind, query: this.query }).sort((a, b) => a.label.localeCompare(b.label));
      const progress = resourceProgress(gv.raw, "global");
      const waits = gv.items.filter(waitsForSync), due = waits.length || targetList(gv.raw, "global").scopes.length;
      const sync = () => request({ op: "sync", on: ctx.on, project: null, scopes: ["global"], plugins: waits.some((i) => i.kind === "plugins") });
      const globalBusy = this.busyAt(ctx.on);
      const globalReady = Object.keys(gv.raw).length > 0 && !progress.incomplete;
      const globalSyncPrimary = Boolean(due) && globalReady && !globalBusy;
      const openGlobalImport = () => this.openInstall(ctx, {
        dest: { kind: "global", label: "Global", harnesses: gv.harnesses, activeHarnesses: gv.activeHarnesses },
      });
      const addGlobalAction = sectionAction(t, "global-import", "Add", openGlobalImport, { icon: glyphPath("plus-circle") });
      const syncGlobalAction = sectionAction(
        t,
        globalBusy ? "gsync-busy" : globalReady ? "sync-global" : "gsync-wait",
        !globalReady ? (progress.incomplete ? "Unconfirmed" : "Sync") : globalBusy ? "Working…" : "Sync",
        globalReady && !globalBusy ? sync : () => {},
        { icon: globalBusy ? spinner(t.muted) : glyphPath("sync"), color: globalSyncPrimary ? t.accent : t.muted, disabled: !globalReady || globalBusy },
      );
      const globalToolbar = h_flex().flex_none().gap(8).items_center()
        .child(addGlobalAction)
        .child(syncGlobalAction);
      const header = this.pageHeader(t, "Global", {
        s,
        right: this.kind !== "skills" ? [globalToolbar] : [],
        refreshNow,
      });
      const controls = v_flex().flex_none().px(24).pb(12).gap(10)
        .child(h_flex().gap(8).items_center()
          .child(segments(t, "gkind", KINDS.map(([k, label]) => [k, `${label} ${progress.unknown.has(k) ? "…" : kc[k]}`]), this.kind, (k, cx) => { this.kind = k; cx.notify(); }, { pill: true }))
          .child(div().flex_1()))
        .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

      const filters = this.raw?.global?.targetFilters ?? {};
      const toggleGlobalTargets = (it, targets, enable, cx) => {
        if (!targets.length) return;
        if (enable) {
          const clearExcludeStar = targets.filter((h) => (filters[h]?.exclude ?? []).includes("*") && !(filters[h]?.include ?? []).length);
          this.enqueueOrRun({ op: "globalEditSkills", on: ctx.on, targets, add: [it.name], remove: [], clearExcludeStar }, cx);
        } else {
          const viaGlob = targets.some((h) => {
            const f = filters[h];
            return Boolean(f && !(f.include ?? []).includes(it.name) && (f.include ?? []).length > 0);
          });
          const addExcludeStar = targets.filter((h) => {
            const inc = filters[h]?.include ?? [];
            return inc.length === 1 && inc[0] === it.name && !(filters[h]?.exclude ?? []).includes("*");
          });
          this.enqueueOrRun({ op: "globalEditSkills", on: ctx.on, targets, add: [], remove: [{ name: it.name, viaGlob }], addExcludeStar }, cx);
        }
      };

      let list;
      if (!this.loadedAt && !progress.available && !this.error) list = v_flex().px(24).child(skeleton(t, 6));
      else if (this.kind === "skills") {
        if (!gl.rows.length) {
          list = v_flex().px(24).pb(24)
            .child(surfaceGroup(s, t, "Skills", "0 in Library", surfaceCard(s, [div().p(14).child(note(t, this.query ? "Nothing matches the filter." : "No skills in Library yet. Click Add to install one."))]), globalToolbar));
        } else {
          const orderedGlobal = this.stableOrder("global", gl.rows);
          const activeCount = orderedGlobal.filter((r) => r.enabled).length;
          const cardRows = orderedGlobal.map(({ item: it, enabled, activeSet, description, version }) => {
            const statusColor = enabled && (needsLook(it) || it.diagnostic) ? t.blocked
              : enabled ? ({ update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[it.state] ?? null) : null;
            const harnessIcons = gl.harnesses.map((h) => {
              const on = activeSet.has(h);
              return div().id(`gh-${it.key}-${h}`).size(24).flex_none().flex().items_center().justify_center()
                .rounded(RADIUS.mark).cursor_pointer()
                .hover((st) => st.bg(s.rowHover))
                .tooltip(h)
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => { cx.stop_propagation(); toggleGlobalTargets(it, [h], !on, cx); })
                .child(agentIcon(t, h, 15, { active: on }));
            });
            return h_flex().id(`grow-${it.key}`).px(12).py(10).gap(12).items_center()
              .cursor_pointer().hover((st) => st.bg(s.rowHover))
              .on_mouse_down("left", stop)
              .on_click(() => this.openPreview(it, ctx))
              .child(v_flex().flex_1().min_w(0).gap(3)
                .child(h_flex().min_w(0).gap(6).items_center()
                  .when(Boolean(statusColor), (el) => el.child(dot(statusColor, 6, it.state === "missing" || it.state === "off")))
                  .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(enabled ? t.foreground : t.muted).child(it.label))
                  .when(Boolean(version), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(version))))
                .child(div().text_size(TEXT.small).line_height("17px").max_h(34).overflow_hidden().text_color(enabled ? t.muted : t.dim)
                  .child(description || rowState(it, false))))
              .child(h_flex().flex_none().gap(10).items_center()
                .child(h_flex().flex_none().gap(2).items_center().children(harnessIcons))
                .child(toggle(t, `gtog-${it.key}`, enabled, (cx) => {
                  const targets = enabled ? [...activeSet] : gl.harnesses;
                  toggleGlobalTargets(it, targets, !enabled, cx);
                })));
          });
          list = v_flex().px(24).pb(24)
            .child(surfaceGroup(s, t, "Skills", `${activeCount} active · ${orderedGlobal.length} in Library`, surfaceCard(s, separatedRows(s, cardRows), "glist-skills"), globalToolbar));
        }
      } else if (!listed.length) {
        list = v_flex().px(24).py(12).child(note(t, this.query ? "Nothing matches the filter." : `No ${KINDS.find(([k]) => k === this.kind)[1].toLowerCase()} in Global yet.`));
      } else {
        list = v_flex().px(24).pb(24).child(surfaceCard(s, separatedRows(s, listed.map((it) => this.readFirstRow(t, it, ctx, null, "g", null)))));
      }
      return v_flex().flex_1().min_h(0).child(header).child(controls)
        .child(div().id("global-list").flex_1().min_h(0).overflow_y_scrollbar().child(list));
    },
  };
}
