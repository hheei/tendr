// @ts-nocheck
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import {
  KINDS,
  filterItems, counts, targetList, resourceProgress, overviewAnswer,
  mapLanes, needsLook, syncScopes,
} from "../model.js";
import { opPolicy } from "../project-model.js";
import { dualSurfaces } from "../../lib/surfaces.js";
import {
  RADIUS, TEXT, button, dot, floating, spinner, stop, tag,
  separatedRows, surfaceCard, surfaceGroup,
} from "../../lib/ui.js";
import {
  PULSE, MAP_INSET, agentIcon, icon, navIcon, syncLine, mapLane, line, skeleton, note, plural,
} from "../shared-ui.js";

export function createOverviewMethods({ channel, request }) {
  return {
    renderOverview(t, ctx, s = dualSurfaces(t), refreshNow = null) {
      if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
      const scope = this.project ? this.scope : "global", raw = this.raw, items = this.items, showScope = Boolean(this.project) && scope === "all";
      const all = filterItems(items, { scope, kind: null, query: "" }), kc = counts(all);
      const progress = resourceProgress(raw, scope);
      const loading = !this.loadedAt && !progress.available && !this.error && !progress.errors.length;
      const failed = Boolean(this.error || progress.errors.length) && !progress.available && !progress.pending.length;
      const byLabel = (a, b) => a.label.localeCompare(b.label);
      const waiting = all.filter((i) => !i.notice && (i.state === "sync" || i.state === "missing")).sort(byLabel);
      const updates = all.filter((i) => !i.notice && i.state === "update").sort(byLabel), notices = all.filter(needsLook);
      const pending = [...waiting, ...notices.filter((i) => i.pending)];
      const targets = targetList(raw, scope, items), lag = targets.list.filter((x) => x.n);
      const activeOp = this.activeOpAt(ctx.on);
      const busy = this.busyAt(ctx.on) && activeOp?.op !== "update";
      const moving = Boolean(busy) && (opPolicy(activeOp?.op).phase === "sync" || /^Sync/.test(channel.textAt(ctx.on) ?? ""));
      const { kind: answer, headline, sub } = overviewAnswer({ loading, failed, error: this.error, moving, reading: progress.pending, incomplete: progress.incomplete, pending: pending.length, lag, total: kc.all, targets: targets.list.length, broken: all.filter((i) => i.state === "broken").length });
      const hot = new Set(pending.map((x) => x.kind));
      const sync = () => request({ op: "sync", on: ctx.on, project: this.project, scopes: syncScopes(items, raw, scope), plugins: waiting.some((i) => i.kind === "plugins") });
      const matrix = loading ? null : this.overviewData();
      const useMatrix = Boolean(matrix && (matrix.global || (matrix.projects.length && matrix.projectHarnesses.length)));
      const libParts = KINDS
        .filter(([k]) => !progress.unknown.has(k) && kc[k] > 0)
        .map(([k, label]) => `${kc[k]} ${label.toLowerCase()}`);
      const heroSub = useMatrix && libParts.length
        ? (answer === "ok"
          ? `${libParts.join(" · ")} in Library · ${plural(targets.list.length, "target")}`
          : [sub, `${libParts.join(" · ")} in Library`].filter(Boolean).join(" · "))
        : sub;
      const syncNeeded = (pending.length || lag.length) && !loading;
      const syncBtn = syncNeeded
        ? (busy || progress.incomplete
          ? button(t, "sync-busy", busy ? "Working…" : "Unconfirmed", null, { disabled: true, pill: true })
          : button(t, "sync-all", "Sync", sync, { kind: "primary", pill: true }))
        : null;

      const statusOrb = answer === "loading" || answer === "moving"
        ? h_flex().size(32).flex_none().justify_center().items_center().rounded_full().bg(t.raised).child(spinner(answer === "moving" ? t.blocked : t.muted, 16))
        : navIcon(answer === "ok" ? "nav-overview-ok" : "nav-overview-warn", 32);

      const statusCard = surfaceCard(s, [
        h_flex().w_full().px(14).py(12).gap(12).items_center()
          .child(statusOrb)
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(headline))
            .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(heroSub)))
          .when(Boolean(syncBtn), (el) => el.child(syncBtn)),
      ], "overview-status");

      const renderGlobalSummary = () => {
        const g = matrix.global;
        const openGlobal = (_e, cx) => {
          this.skillOrder?.clear();
          this.globalHarness = "all";
          this.view = "global";
          cx.notify();
        };
        const card = g.harnesses.length
          ? surfaceCard(s, [
            h_flex().w_full().children(g.harnesses.map((h, idx) => {
              const c = g.cells[h];
              const status = progress.incomplete
                ? div().text_size(TEXT.tiny).text_color(t.muted).child("…")
                : c?.wait > 0
                  ? div().flex_none().text_size(TEXT.tiny).font_semibold().text_color(t.blocked).child(`${c.wait} to sync`)
                  : icon("check", 12, t.muted);
              return h_flex().id(`ov-gh-${h}`).flex_1().min_w(0).px(12).py(11).gap(10).items_center()
                .when(idx > 0, (el) => el.border_l(1).border_color(s.border))
                .cursor_pointer().hover((st) => st.bg(s.rowHover))
                .on_mouse_down("left", stop)
                .on_click(openGlobal)
                .child(agentIcon(t, h, 18))
                .child(v_flex().flex_1().min_w(0).gap(2)
                  .child(h_flex().gap(6).items_center()
                    .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).font_medium().text_color(t.foreground).child(h))
                    .child(status))
                  .child(div().truncate().text_size(TEXT.tiny).text_color(t.muted).child(plural(c?.count ?? g.skillCount, "skill"))));
            })),
          ], "overview-global")
          : surfaceCard(s, [
            h_flex().h(42).px(12).gap(8).items_center().cursor_pointer().hover((st) => st.bg(s.rowHover))
              .on_mouse_down("left", stop).on_click(openGlobal)
              .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child("Global"))
              .child(div().text_size(TEXT.small).text_color(t.muted).child(`${plural(g.skillCount, "skill")} · no targets configured`)),
          ], "overview-global");
        return surfaceGroup(s, t, "Global", plural(g.skillCount, "skill"), card);
      };

      const renderProjectsMatrix = () => {
        const colW = 56;
        const hdr = h_flex().h(34).px(12).gap(6).items_center()
          .child(div().flex_1().min_w(0).text_size(TEXT.tiny).font_medium().text_color(t.muted).child("Name"))
          .child(div().w(44).flex_none().flex().justify_end().text_size(TEXT.tiny).font_medium().text_color(t.muted).child("Skills"))
          .children(matrix.projectHarnesses.map((h) => h_flex().id(`mx-h-${h}`).w(colW).flex_none().justify_center().items_center()
            .tooltip(h)
            .child(agentIcon(t, h, 16))));
        const rows = matrix.projects.map((r) => h_flex()
          .id(`mx-${r.id}`).min_h(40).px(12).py(6).gap(6).items_center()
          .cursor_pointer().hover((st) => st.bg(s.rowHover)).on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.skillOrder?.clear();
            this.selectedDetected = null;
            this.selectedProject = r.name;
            this.view = "projects";
            cx.notify();
          })
          .child(h_flex().flex_1().min_w(0).gap(6).items_center()
            .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(r.missing ? t.muted : t.foreground).child(r.name))
            .when(r.current, (el) => el.child(dot(t.accent)))
            .when(Boolean(r.origin), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(r.origin)))
            .when(Boolean(r.missing), (el) => el.child(tag(t.muted, "missing"))))
          .child(div().w(44).flex_none().flex().justify_end().text_size(TEXT.small).text_color(t.muted).child(String(r.skillCount)))
          .children(matrix.projectHarnesses.map((h) => {
            const c = r.cells[h];
            const content = !c?.enabled
              ? div().text_size(TEXT.tiny).text_color(t.dim ?? t.muted).child("—")
              : progress.incomplete
                ? div().text_size(TEXT.tiny).text_color(t.muted).child("…")
                : c.wait > 0
                  ? div().text_size(TEXT.tiny).font_semibold().text_color(t.blocked).child(`${c.wait} to sync`)
                  : icon("check", 13, t.muted);
            return h_flex().w(colW).flex_none().justify_center().items_center().child(content);
          })));
        return surfaceGroup(s, t, "Projects", String(matrix.projects.length), surfaceCard(s, separatedRows(s, [hdr, ...rows]), "overview-matrix"));
      };

      const header = this.pageHeader(t, "Overview", {
        s,
        right: [Boolean(this.project) ? this.scopeSwitch(t) : null],
        refreshNow,
      });

      let body;
      if (loading) body = v_flex().px(24).pb(20).gap(20).child(statusCard).child(skeleton(t, 4));
      else if (failed) body = v_flex().px(24).pb(20).gap(20).child(statusCard);
      else {
        const sections = [statusCard];
        if (!useMatrix && (progress.available || targets.known)) {
          sections.push(this.syncMap(t, targets.list, kc, moving, loading, hot, progress));
        }
        if (useMatrix && matrix.global) sections.push(renderGlobalSummary());
        if (useMatrix && matrix.projects.length && matrix.projectHarnesses.length) sections.push(renderProjectsMatrix());
        const group = (id, label, rows) => {
          if (rows.length) sections.push(surfaceGroup(s, t, label, String(rows.length), surfaceCard(s, separatedRows(s, rows), `group-${id}`)));
        };
        const unconfirmed = all.filter((i) => i.state === "unknown" && ["sync", "missing", "update", "broken"].includes(i.cachedState)).sort(byLabel);
        group("unconfirmed", "Sync status unconfirmed", unconfirmed.map((i) => this.row(t, i, showScope, ctx)));
        group("waiting", "Waiting to sync", waiting.map((i) => this.row(t, i, showScope, ctx)));
        group("update", "Update available", updates.map((i) => this.row(t, i, showScope, ctx)));
        group("notices", "Need a look", notices.map((i) => this.row(t, i, showScope, ctx)));
        const behind = Object.values(this.machines).filter((m) => !m.checking && !m.error && !m.missing && !m.unavailable && (m.git?.behind || m.drift > 0));
        group("machines", "Machines", behind.map((m) => line(t, `machine-${m.label}`, dot(t.blocked), m.label,
          [m.git?.behind ? `${m.git.behind} behind` : null, m.drift > 0 ? `${m.drift} to sync` : null].filter(Boolean).join(" · "),
          (_e, cx) => { this.view = "machines"; this.machinesAt = 0; cx.notify(); })));
        body = v_flex().px(24).pt(4).pb(24).gap(22).children(sections);
      }
      return v_flex().flex_1().min_h(0)
        .child(header)
        .children(progress.errors.map((message) => div().px(24).pb(6).child(note(t, message, t.ansi1))))
        .child(div().id("overview").flex_1().min_h(0).overflow_y_scrollbar().child(body));
    },

    syncMap(t, targets, kc, moving, loading, hot = new Set(), progress = { unknown: new Set(), incomplete: false }) {
      const small = (text, color) => div().flex_none().text_size(TEXT.tiny).text_color(color).child(text);
      const lane = (last, ln, rest) => mapLane(t, last, t.popover, ln, rest);
      const frame = (cells, lanes) => v_flex().id("sync-map").flex_none()
        .child(h_flex().flex_none().rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.border).bg(t.popover).children(cells))
        .child(div().ml(MAP_INSET).w(2).h(10).flex_none().bg(t.border)).children(lanes);
      const cell = (i, el) => el.flex_1().min_w(0).h(58).gap(3).items_center().justify_center().when(i > 0, (x) => x.border_l(1).border_color(t.border));
      if (loading) {
        return frame(KINDS.map((_k, i) => cell(i, v_flex()).child(div().w(22).h(13).rounded(RADIUS.mark).bg(t.raised)).child(div().w(36).h(8).rounded(RADIUS.mark).bg(t.raised))),
          [84, 60, 72, 66].map((w, i) => lane(i === 3, div().w(40).h(2).flex_none().bg(t.border), [dot(t.border), div().w(w).h(9).rounded(RADIUS.mark).bg(t.raised)])))
          .loop("opacity", PULSE);
      }
      const state = moving ? "flow" : "wait";
      const say = (r) => (r.wait
        ? { name: r.name ?? `+${r.more} more`, text: moving ? "syncing" : r.name ? `${r.n} to sync` : "to sync", wait: true, quiet: !r.name, rest: r.rest }
        : { name: r.name ?? plural(r.more, "other"), text: r.name ? null : "in sync", quiet: !r.name, rest: r.rest });
      const rows = mapLanes(targets).map(say);
      const cells = (r) => [dot(progress.incomplete ? t.muted : r.wait ? t.blocked : t.ansi2), r.quiet ? null : agentIcon(t, r.name, 16),
        div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(r.quiet ? t.muted : t.foreground).child(r.name),
        progress.incomplete ? small("unconfirmed", t.muted) : r.text ? small(r.text, r.wait ? t.blocked : t.muted) : icon("check", 13, t.muted)].filter(Boolean);
      const others = (r, el) => HoverCard.new(`map-rest-${r.wait ? "wait" : "ok"}`).anchor("top_left").open_delay(250).trigger(el)
        .content(div().pl(MAP_INSET + 54 + 9 - 13).child(floating(t, v_flex().w(220).py(6))
          .children(r.rest.map((x) => h_flex().h(28).px(12).gap(9).items_center().children(cells(say({ ...x, wait: Boolean(x.n) })))))));
      return frame(KINDS.map(([k, label], i) => cell(i, v_flex().id(`have-${k}`)).cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
        .on_mouse_down("left", stop).on_click((_e, cx) => { this.view = "library"; this.kind = k; cx.notify(); })
        .child(div().text_size(TEXT.title).font_semibold().text_color(hot.has(k) ? t.blocked : kc[k] ? t.foreground : t.muted).child(progress.unknown.has(k) ? "…" : String(kc[k])))
        .child(div().text_size(TEXT.tiny).text_color(hot.has(k) ? t.blocked : t.muted).child(label))),
      rows.map((r, i) => {
        const el = lane(i === rows.length - 1, syncLine(t, !progress.incomplete && r.wait ? state : "ok"), cells(r));
        return r.rest ? others(r, el) : el;
      }));
    },
  };
}
