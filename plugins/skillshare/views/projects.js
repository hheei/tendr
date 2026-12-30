// @ts-nocheck
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { DETECTED_SOURCES } from "../scripts.js";
import { rowState, needsLook } from "../model.js";
import { nextProjectSkillFilter, sortHarnesses } from "../project-model.js";
import { dualSurfaces } from "../../lib/surfaces.js";
import {
  RADIUS, TEXT, CLEAR, button, dot, field, spinner, stop, tag, toggle,
  separatedRows, surfaceCard, surfaceGroup, sectionAction, capsuleItem,
} from "../../lib/ui.js";
import { mono, agentIcon, glyphPath, navIcon, skeleton, note, plural } from "../shared-ui.js";

export function createProjectMethods({ request }) {
  return {
    renderDetectedProject(t, ctx, s, refreshNow, detectedProj, list, busy, activeReq) {
      const addTargets = this.defaultProjectTargets();
      const addingThis = Boolean(busy) && activeReq?.op === "projectAdd" && activeReq?.path === detectedProj.path;
      const addOne = () => request({ op: "projectAdd", on: ctx.on, path: detectedProj.path, title: detectedProj.title, targets: addTargets });
      const srcKeys = detectedProj.sources?.length ? detectedProj.sources : (detectedProj.source ? [detectedProj.source] : []);
      const srcLabels = srcKeys.map((k) => DETECTED_SOURCES[k]?.label ?? k).filter(Boolean);
      const sameName = list.find((p) => p.name === detectedProj.title) ?? null;
      const kv = (k, v, monoVal = false, color = t.foreground) => h_flex().min_h(36).px(12).gap(12).items_center()
        .child(div().w(108).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).when(monoVal, (el) => el.font_family(mono())).text_color(color).child(v));
      const addBtn = busy
        ? button(t, "det-page-add", addingThis ? "Adding…" : "Add", null, { icon: addingThis ? spinner(t.muted) : glyphPath("plus"), disabled: true, pill: true })
        : button(t, "det-page-add", "Add", addOne, { kind: "primary", icon: glyphPath("plus"), pill: true });
      const header = this.pageHeader(t, detectedProj.title, {
        s,
        badges: [
          srcLabels.length ? tag(t.muted, srcLabels.join(" · ")) : null,
          tag(t.muted, "detected"),
        ],
        right: [addBtn],
        refreshNow,
      });
      const hero = surfaceCard(s, [
        h_flex().w_full().px(14).py(12).gap(12).items_center()
          .child(navIcon("nav-project", 32))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Not managed by Skillshare yet"))
            .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child("Add this project to manage its skills and harnesses from Skillshare."))),
      ], "detected-hero");
      const detailRows = [
        kv("Path", detectedProj.path, true),
        srcLabels.length ? kv("Detected by", srcLabels.join(", ")) : null,
        kv("Harnesses", addTargets.join(", ")),
        kv("Storage", "Local (machine-only)", false, t.muted),
        sameName ? kv("Conflict", `Registered "${sameName.name}" at ${sameName.root || sameName.path}${sameName.missing ? " (folder missing)" : ""}`, false, t.blocked) : null,
      ].filter(Boolean);
      return v_flex().id("detected-project-page").flex_1().min_w(0).h_full().min_h(0)
        .child(header)
        .child(div().id("detected-project").flex_1().min_h(0).overflow_y_scrollbar()
          .child(v_flex().px(24).pt(4).pb(24).gap(16)
            .child(hero)
            .child(surfaceGroup(s, t, "Details", null, surfaceCard(s, separatedRows(s, detailRows), "detected-info")))));
    },

    renderMissingProject(t, ctx, s, refreshNow, selected, sum, busy, activeReq) {
      const archivingThis = Boolean(busy) && activeReq?.op === "projectRemove" && activeReq?.projectName === selected.name;
      const archiveOne = () => request({ op: "projectRemove", on: ctx.on, projectName: selected.name, shared: selected.origin === "shared" });
      const kv = (k, v, monoVal = false, color = t.foreground) => h_flex().min_h(36).px(12).gap(12).items_center()
        .child(div().w(108).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).when(monoVal, (el) => el.font_family(mono())).text_color(color).child(v));
      const archiveItem = capsuleItem(t, s, `parchive-${selected.name}`, {
        icon: archivingThis ? spinner(t.muted) : glyphPath("trash"),
        tip: "Archive",
        onClick: busy ? null : archiveOne,
        disabled: busy,
        color: t.ansi1,
        hoverColor: t.ansi1,
      });
      const header = this.pageHeader(t, selected.name, {
        s,
        badges: [
          tag(t.muted, selected.origin === "local" ? "local" : "shared"),
          tag(t.muted, "folder missing"),
        ],
        capsule: [archiveItem],
        refreshNow,
      });
      const hero = surfaceCard(s, [
        h_flex().w_full().px(14).py(12).gap(12).items_center()
          .child(navIcon("nav-project-missing", 32))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Project folder not found"))
            .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child("This folder does not exist at this path on this machine."))),
      ], `pmissing-${selected.name}`);
      const detailRows = [
        kv("Path", selected.root || selected.path || "—", true),
        kv("Origin", selected.origin === "local" ? "Local (machine-only)" : "Shared (config.yaml)", false, t.muted),
        kv("Harnesses", (selected.targets ?? []).join(", ") || "None"),
        kv("Skills", sum.skills.length ? plural(sum.skills.length, "skill") : "None", false, t.muted),
      ];
      return v_flex().id("missing-project-page").flex_1().min_w(0).h_full().min_h(0)
        .child(header)
        .child(div().id("missing-project").flex_1().min_h(0).overflow_y_scrollbar()
          .child(v_flex().px(24).pt(4).pb(24).gap(16)
            .child(hero)
            .child(surfaceGroup(s, t, "Details", null, surfaceCard(s, separatedRows(s, detailRows), `pmissing-info-${selected.name}`)))));
    },

    renderProjects(t, ctx, s = dualSurfaces(t), refreshNow = null) {
      if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its projects."));
      if (!this._selectProjectSkills) this.initSelectors();
      const busy = this.busyAt(ctx.on);
      const activeReq = this.activeOpAt(ctx.on);
      const g = this.raw?.global;
      const { list, summaries, detected, availableHarnesses } = this.projectData();
      const detectedProj = this.selectedDetected ? detected.find((d) => d.path === this.selectedDetected) ?? null : null;
      if (detectedProj) return this.renderDetectedProject(t, ctx, s, refreshNow, detectedProj, list, busy, activeReq);
      const selected = list.find((p) => p.name === this.selectedProject) ?? list[0] ?? null;

      if (!selected) {
        const sourceNames = Object.values(DETECTED_SOURCES).map((x) => x.label).join(" or ");
        return v_flex().flex_1().min_w(0).min_h(0)
          .child(this.pageHeader(t, "Projects", { refreshNow }))
          .child(v_flex().px(24).py(12).child(note(t, !this.projectKnown && !this.loadedAt ? "Reading projects…" : `Select a project from the sidebar or add one detected from ${sourceNames}.`)));
      }

      const sum = summaries.get(selected.name);
      if (selected.missing) return this.renderMissingProject(t, ctx, s, refreshNow, selected, sum, busy, activeReq);
      const listed = this._selectProjectSkills(selected, g, this.items, this.query, this.descriptions);
      const syncingThis = Boolean(busy) && activeReq?.op === "projectSync" && activeReq?.projectName === selected.name;
      const syncOne = () => request({ op: "projectSync", on: ctx.on, projectName: selected.name, targets: sum.targetNames });
      const projectHarnesses = sortHarnesses([...availableHarnesses, ...(selected.targets ?? [])]);
      const toggleHarness = (h, cx) => {
        const currentProj = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
        const curTargets = currentProj.targets ?? [];
        const isOn = curTargets.includes(h);
        const next = isOn ? curTargets.filter((x) => x !== h) : [...curTargets, h];
        if (!next.length) return;
        this.enqueueOrRun({ op: "projectEditTargets", on: ctx.on, projectName: selected.name, targets: next }, cx);
      };
      const toggleSkill = (it, enabled, cx) => {
        const currentProj = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
        const next = nextProjectSkillFilter(currentProj, enabled ? { remove: [it.name] } : { add: [it.name] });
        this.enqueueOrRun({ op: "projectEditSkills", on: ctx.on, projectName: selected.name, include: next.include, exclude: next.exclude }, cx);
      };
      const openProjImport = () => this.openInstall(ctx, {
        dest: { kind: "project", label: selected.name, project: selected },
      });

      const syncPrimary = !selected.missing && !busy && sum.drift > 0;
      const projToolbar = h_flex().flex_none().gap(8).items_center()
        .child(sectionAction(t, `padd-${selected.name}`, "Add", openProjImport, { icon: glyphPath("plus-circle") }))
        .child(sectionAction(
          t,
          `psync-${selected.name}`,
          syncingThis ? "Syncing…" : "Sync",
          selected.missing || busy ? () => {} : syncOne,
          { icon: syncingThis ? spinner(t.muted) : glyphPath("sync"), color: syncPrimary ? t.accent : t.muted, disabled: selected.missing || busy },
        ));

      const isShared = selected.origin === "shared";
      const gitOn = Boolean(selected.gitExcludeOn);
      const copyOn = selected.skills?.mode === "copy";
      const toggleOrigin = (cx) => {
        const cur = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
        this.enqueueOrRun({ op: "projectSetOrigin", on: ctx.on, projectName: selected.name, shared: cur.origin !== "shared" }, cx);
      };
      const toggleGitExclude = (cx) => {
        const cur = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
        this.enqueueOrRun({ op: "projectEditGitExclude", on: ctx.on, projectName: selected.name, gitExclude: !cur.gitExcludeOn }, cx);
      };
      const toggleCopyMode = (cx) => {
        const cur = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
        const nextMode = cur.skills?.mode === "copy" ? "" : "copy";
        this.enqueueOrRun({ op: "projectEditSkillsMode", on: ctx.on, projectName: selected.name, mode: nextMode }, cx);
      };
      const headerToggle = (id, iconPath, active, tip, onClick) => div().id(id).size(24).flex_none().flex().items_center().justify_center()
        .rounded(RADIUS.control).cursor_pointer()
        .hover((st) => st.bg(s.rowHover))
        .tooltip(tip)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
        .child(svg(iconPath).size(14).flex_none().text_color(active ? t.foreground : t.dim));

      const header = this.pageHeader(t, selected.name, {
        s,
        badges: [
          headerToggle(`porg-${selected.name}`, "mods/tendr/icons/host/cloud.svg", isShared, isShared ? "Shared" : "Local", toggleOrigin),
          headerToggle(`pgit-${selected.name}`, glyphPath("git"), gitOn, "Git exclude", toggleGitExclude),
          headerToggle(`pmode-${selected.name}`, "mods/tendr/icons/copy.svg", copyOn, copyOn ? "Copy" : "Symlink", toggleCopyMode),
        ],
        refreshNow,
      });

      const harnessBar = h_flex().gap(6).items_center().flex_wrap()
        .child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child("Harnesses"))
        .children(projectHarnesses.map((h) => {
          const active = (selected.targets ?? []).includes(h);
          return h_flex().id(`ph-${selected.name}-${h}`).h(24).px(9).gap(5).flex_none().items_center().rounded_full()
            .border_1().border_color(active ? s.border : s.subtleBorder)
            .bg(active ? s.card : CLEAR)
            .cursor_pointer().hover((st) => st.bg(s.rowHover))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => toggleHarness(h, cx))
            .child(agentIcon(t, h, 13, { active }))
            .child(div().text_size(TEXT.tiny).font_medium().text_color(active ? t.foreground : t.muted).child(h));
        }));

      const tools = v_flex().flex_none().px(24).pb(12).gap(10)
        .when(Boolean(selected.root || selected.path), (el) => el
          .child(div().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(selected.root || selected.path || "")))
        .child(harnessBar)
        .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

      let skillRows;
      if (!this.loadedAt && !listed.length && !this.error) {
        skillRows = v_flex().px(24).child(skeleton(t, 6));
      } else if (!listed.length) {
        skillRows = v_flex().px(24).pb(24)
          .child(surfaceGroup(s, t, "Skills", "0 in Library", surfaceCard(s, [div().p(14).child(note(t, this.query ? "Nothing matches the filter." : "No skills in Library yet. Click Add to install one."))]), projToolbar));
      } else {
        const orderedListed = this.stableOrder(`project:${selected.name}`, listed);
        const activeCount = orderedListed.filter((r) => r.enabled).length;
        const cardRows = orderedListed.map(({ item: it, enabled, description, version }) => {
          const statusColor = enabled && (needsLook(it) || it.diagnostic) ? t.blocked
            : enabled ? ({ update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[it.state] ?? null) : null;
          return h_flex().id(`prow-${selected.name}-${it.key}`).px(12).py(10).gap(12).items_center()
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
            .child(toggle(t, `ptog-${selected.name}-${it.key}`, enabled, (cx) => toggleSkill(it, enabled, cx)));
        });
        skillRows = v_flex().px(24).pb(24)
          .child(surfaceGroup(s, t, "Skills", `${activeCount} active · ${orderedListed.length} in Library`, surfaceCard(s, separatedRows(s, cardRows), `plist-${selected.name}`), projToolbar));
      }
      return v_flex().id("projects-page").flex_1().min_w(0).h_full().min_h(0)
        .child(header).child(tools)
        .child(div().id("projects").flex_1().min_h(0).overflow_y_scrollbar().child(skillRows));
    },
  };
}
