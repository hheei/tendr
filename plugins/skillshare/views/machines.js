// @ts-nocheck
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { remoteLine, waitingNames, needsBothWays, newerVersion, ago } from "../model.js";
import { opPolicy } from "../project-model.js";
import { dualSurfaces } from "../../lib/surfaces.js";
import { TEXT, button, dot, spinner, tag, separatedRows, surfaceCard } from "../../lib/ui.js";
import { PULSE, bone, openDialog, note, plural } from "../shared-ui.js";

export function createMachineMethods({ channel, request }) {
  return {
    renderMachines(t, s = dualSurfaces(t), refreshNow = null) {
      const all = Object.values(this.machines);
      const list = all.filter((m) => !m.missing && !m.unavailable).sort((a, b) => (a.here ? -1 : b.here ? 1 : a.label.localeCompare(b.label)));
      const latest = list.reduce((v, m) => (m.version ? (v ? newerVersion(v, m.version) : m.version) : v), null);
      const checkedText = this.machinesAt
        ? (Date.now() - this.machinesAt < 60000 ? "Checked just now" : `Checked ${ago(Date.now() - this.machinesAt)}`)
        : null;
      const header = this.pageHeader(t, "Machines", {
        s,
        right: [checkedText ? div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(checkedText) : null],
        refreshNow,
      });
      const cards = list.map((m) => {
        const newer = m.update && m.latest ? m.latest : latest && m.version && newerVersion(latest, m.version) !== m.version ? latest : null;
        const busy = this.busyAt(m.on), doing = busy ? channel.textAt(m.on) ?? "" : "";
        const active = this.activeOpAt(m.on);
        const phase = opPolicy(active?.op).phase;
        const upgrading = busy && (phase === "upgrade" || /^Updating skillshare/.test(doing));
        const pulling = busy && (phase === "pull" || /^Pull|both ways/.test(doing));
        const syncing = pulling || (busy && (phase === "sync" || /^Sync/.test(doing)));
        const syncingHere = busy && !upgrading && (syncing || phase === "pull" || phase === "sync");
        const waits = m.pending ?? [], drift = m.drift > 0, late = Boolean(m.git?.behind);
        const dirty = m.git?.files?.length ?? 0, ahead = m.git?.ahead ?? 0, local = Boolean(dirty || ahead);
        const remote = remoteLine(m.git);
        const ok = !m.missing && !m.checking && !m.error, attention = ok && (late || drift || local);
        const who = waitingNames(waits);
        const health = m.doctor?.errors ? [plural(m.doctor.errors, "error"), t.ansi1] : m.doctor?.warnings ? [plural(m.doctor.warnings, "warning"), t.muted] : null;
        const sync = () => request({ op: "sync", on: m.on, project: null, scopes: ["global"], plugins: false, label: m.label, machines: true });
        const pull = () => request({ op: "pullsync", on: m.on, label: m.label });
        const both = () => openDialog({ width: 460, height: 360, props: { role: "syncboth", on: m.on, repo: m.git?.top ?? null, git: m.git, label: m.here ? null : m.label } });
        const [act, label] = !m.git?.repo ? [sync, "Sync"] : needsBothWays(m.git) ? [both, "Sync both ways"] : [pull, "Pull and sync"];
        const kv = (k, v, color = t.foreground) => h_flex().min_h(34).px(12).gap(12).items_center()
          .child(div().w(72).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
          .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(color).child(v));
        const rows = [
          h_flex().h(42).px(12).gap(8).items_center()
            .when(m.checking, (el) => el.child(spinner(t.muted)))
            .when(Boolean(m.error), (el) => el.child(dot(t.ansi1)))
            .when(attention, (el) => el.child(dot(t.blocked)))
            .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().child(m.label))
            .when(m.here, (el) => el.child(tag(t.muted, "Local")))
            .child(div().flex_1())
            .child(newer ? tag(t.muted, `v${m.version} · update`) : div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(m.checking ? "checking…" : m.version ? `v${m.version}` : "")),
        ];
        if (m.error) rows.push(div().px(12).py(10).child(note(t, m.error, t.ansi1)));
        if (ok) {
          rows.push(
            kv("Source", pulling ? "pulling…" : (m.git?.repo ? remote : "no git"), late || local ? t.blocked : (m.git?.repo ? t.foreground : t.muted)),
            kv("Targets", syncing ? "syncing…" : `${plural(m.targets ?? 0, "target")} · ${drift ? `${m.drift} to sync` : "in sync"}`, drift ? t.blocked : t.foreground),
          );
          if (waits.length > 0) rows.push(kv("Waiting", who, t.muted));
          if (health) rows.push(kv("Doctor", health[0], health[1]));
          rows.push(h_flex().h(44).px(12).gap(8).items_center()
            .child(busy ? button(t, `ps-${m.label}`, syncingHere ? "Working…" : label, null, { small: true, icon: syncingHere && spinner(t.muted), disabled: true, pill: true })
              : attention ? button(t, `ps-${m.label}`, label, act, { kind: "primary", small: true, pill: true }) : button(t, `ps-${m.label}`, label, act, { small: true, pill: true }))
            .when(Boolean(newer) || upgrading, (el) => el.child(busy
              ? button(t, `up-${m.label}`, upgrading ? "Updating…" : `Update to ${String(newer).replace(/^v/, "")}`, null, { small: true, icon: upgrading && spinner(t.muted), disabled: true, pill: true })
              : button(t, `up-${m.label}`, `Update to ${String(newer).replace(/^v/, "")}`, () => openDialog({ width: 440, height: 220, props: { role: "upgrade", on: m.on, label: m.label, from: m.version, to: newer } }), { small: true, pill: true }))));
        }
        return surfaceCard(s, separatedRows(s, rows), `m-${m.label}`);
      });
      return v_flex().flex_1().min_h(0)
        .child(header)
        .child(div().id("machines").flex_1().min_h(0).overflow_y_scrollbar()
          .child(v_flex().px(24).pt(4).pb(24).gap(16)
            .children(cards.length ? cards : all.length ? [note(t, "No machines with skillshare found.")] : [0, 1].map((i) => surfaceCard(s, [
              h_flex().h(40).px(12).gap(8).items_center().child(bone(t, i ? 84 : 132)).child(div().flex_1()).child(bone(t, 44, 8)),
              v_flex().px(12).py(8).gap(6).child(bone(t, 180, 9)).child(bone(t, 150, 9)),
              h_flex().h(42).px(12).items_center().child(div().w(104).h(24).rounded_full().bg(t.raised)),
            ]).loop("opacity", PULSE)))));
    },
  };
}
