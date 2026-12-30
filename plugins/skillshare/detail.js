// @ts-check
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { props as blockProps } from "herdr";
import { flag, hookArgs, toggleArgs, needsLook, auditMessage } from "./model.js";
import {
  buildFileTree, sortHarnesses, projectHarnessNames, hasAssignmentChanges, planAssignmentChanges,
} from "./project-model.js";
import { loadPreview, loadFile } from "./loader.js";
import { openPreview as openFilePreview, renderPreview as renderFilePreview, closePreview as closeFilePreview } from "../preview/index.js";
import { RADIUS, TEXT, button, dot, iconButton, row, stop, tag, toggle } from "../lib/ui.js";
import {
  TALL, PULSE, MAP_INSET, mono, agentIcon, glyphPath, icon, syncLine, bone, mapLane,
  openDialog, dialogFrame, monoBox, plural, sectionLabel,
} from "./shared-ui.js";

/** @param {{ machineIO: (cx: any, opts?: any) => any, request: (op: any) => void }} deps */
export function createDetailMethods({ machineIO, request }) {
  return {
    initPreview(p, cx) {
      this.doc = null;
      this.file = null;
      this.fileDoc = null;
      this.filePreview = null;
      this.previewFolders = new Set();
      if (p.assignments) {
        this.assignGlobal = new Set((p.assignments.globalHarnesses ?? []).filter((h) => h.enabled).map((h) => h.name));
        this.assignProjects = new Set((p.assignments.projects ?? []).filter((pr) => pr.enabled).map((pr) => pr.name));
        this.assignProjectTargets = new Map((p.assignments.projects ?? []).map((pr) => [pr.name, new Set(pr.tools ?? [])]));
      }
      if (!p.item?.notice && ["skills", "agents", "mcp", "extras"].includes(p.item?.kind)) this.loadDoc(cx);
    },

    releaseFilePreview() {
      if (this.filePreview) {
        closeFilePreview(this.filePreview);
        this.filePreview = null;
      }
    },

    loadDoc(cx) {
      const p = blockProps() ?? {};
      this.doc = { loading: true };
      cx.spawn(async (cx) => {
        try {
          this.doc = await loadPreview(machineIO(cx), p.on, p.project, p.item, p.mcpPath);
          if (p.item?.kind === "extras") {
            this.file = this.doc.file ?? (this.doc.files?.includes("SKILL.md") ? "SKILL.md" : this.doc.files?.[0] ?? null);
            if (this.file) this.fileDoc = { meta: this.doc.meta ?? [], body: this.doc.body ?? "", plain: Boolean(this.doc.plain) };
          }
        } catch (e) {
          this.doc = { error: String(e?.message ?? e) };
        }
        cx.notify();
      });
    },

    selectFile(file, cx) {
      const p = blockProps() ?? {};
      const d = this.doc ?? {};
      this.releaseFilePreview();
      if (!file || file === this.file) {
        this.file = null;
        this.fileDoc = null;
        cx.notify();
        return;
      }
      this.file = file;
      this.fileDoc = null;
      const isMd = /\.md$/i.test(file);
      if (isMd) {
        if ((file === "SKILL.md" || !d.dir) && d.body != null) {
          this.fileDoc = { meta: d.meta ?? [], body: d.body, plain: false };
          cx.notify();
          return;
        }
        if (d.dir) {
          this.fileDoc = { loading: true };
          cx.notify();
          cx.spawn(async (cx) => {
            const r = await loadFile(machineIO(cx), p.on, d.dir, file);
            if (this.file !== file) return;
            this.fileDoc = { plain: false, ...r };
            cx.notify();
          });
        }
        return;
      }
      if (d.dir) {
        const name = file.split("/").pop() || file;
        const absPath = `${d.dir.replace(/\/+$/, "")}/${file}`;
        this.filePreview = openFilePreview({ host: p.on ?? null, path: absPath, name }, { editable: false }, cx);
        cx.notify();
        return;
      }
      cx.notify();
    },

    togglePreviewFolder(path, cx) {
      if (!this.previewFolders) this.previewFolders = new Set();
      if (this.previewFolders.has(path)) {
        for (const f of [...this.previewFolders]) {
          if (f === path || f.startsWith(`${path}/`)) this.previewFolders.delete(f);
        }
      } else {
        this.previewFolders.add(path);
      }
      cx.notify();
    },

    renderPreviewTree(t, nodes, depth, out) {
      for (const node of nodes) {
        if (node.kind === "dir") {
          const open = Boolean(this.previewFolders?.has(node.path));
          out.push(row(t, `pdir-${node.path}`).w_full().pl(8 + depth * 14)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.togglePreviewFolder(node.path, cx))
            .child(svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
            .child(svg("mods/files/folder.svg").size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(node.name)));
          if (open) this.renderPreviewTree(t, node.children, depth + 1, out);
        } else {
          const active = this.file === node.path;
          out.push(row(t, `file-${node.path}`, active).w_full().pl(8 + depth * 14)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectFile(node.path, cx))
            .child(div().w(12).flex_none())
            .child(svg("mods/files/file.svg").size(14).flex_none().text_color(active ? t.foreground : t.muted))
            .child(div().flex_1().min_w(0).truncate().text_color(active ? t.foreground : t.muted).child(node.name)));
        }
      }
      return out;
    },

    renderPreview(t, p, close, cx) {
      const it = p.item, d = this.doc ?? {}, skillish = it.kind === "skills" || it.kind === "agents";
      const fileBacked = !it.notice && (skillish || it.kind === "extras");
      const kindName = { skills: "Skill", agents: "Agent", mcp: "MCP server", plugins: "Plugin", hooks: it.notice ? "Hooks" : "Hook", extras: it.extra === "note" ? "Memory note" : "Extra" }[it.kind];
      const color = needsLook(it) ? t.blocked : { update: t.accent, sync: t.blocked, missing: t.ansi1, ok: t.ansi2, off: t.muted }[it.state] ?? t.muted;
      const metaMap = Object.fromEntries((d.meta ?? []).map((m) => [String(m.key ?? "").toLowerCase(), m.value]));
      const version = p.version || metaMap.version || it.version || "";
      const description = metaMap.description || p.description || "";
      const tags = [
        version ? tag(t.muted, version) : null,
        it.state === "update" ? tag(t.accent, it.behind ? `Update available · ↓${it.behind}` : "Update available") : null,
        it.state === "sync" || it.state === "missing" ? tag(t.blocked, "Needs sync") : null,
        it.state === "off" ? tag(t.muted, "Disabled") : null,
        it.state === "broken" ? tag(t.blocked, "Source missing") : null,
      ];
      const sub = [kindName, it.scope, it.root, it.notice || it.kind === "hooks" || it.kind === "mcp" ? null : it.src, p.on].filter(Boolean).join(" · ");
      const targets = p.targets ?? [], waiting = targets.filter((r) => r.warn), whom = it.kind === "hooks" || it.kind === "plugins" ? "agent" : "target";

      const quietNote = (text) => div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(text);
      const card = (rows) => v_flex().flex_none().rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.input).bg(t.popover)
        .children(rows.map((r, i) => h_flex().px(14).py(9).gap(14).items_start().text_size(TEXT.small).when(i > 0, (el) => el.border_t(1).border_color(t.border))
          .child(div().w(96).flex_none().text_color(t.muted).child(r.key))
          .child(div().flex_1().min_w(0).when(Boolean(r.mono), (el) => el.font_family(mono()).text_size(TEXT.tiny)).child(r.value || "—"))));
      const scroll = (id, inner) => div().id(id).flex_1().min_w(0).h_full().overflow_y_scrollbar().child(inner);
      const page = (parts) => v_flex().px(22).py(18).gap(16).children(parts.filter(Boolean));

      const renderTargetsSection = () => {
        if (p.assignments && it.kind === "skills" && it.scope === "global") {
          const asg = p.assignments;
          if (!this.assignGlobal) this.assignGlobal = new Set((asg.globalHarnesses ?? []).filter((h) => h.enabled).map((h) => h.name));
          if (!this.assignProjects) this.assignProjects = new Set((asg.projects ?? []).filter((pr) => pr.enabled).map((pr) => pr.name));
          if (!this.assignProjectTargets) this.assignProjectTargets = new Map((asg.projects ?? []).map((pr) => [pr.name, new Set(pr.tools ?? [])]));
          const projectHarnesses = asg.projectHarnesses?.length
            ? asg.projectHarnesses
            : projectHarnessNames(null, asg.projects ?? [], (asg.globalHarnesses ?? []).map((h) => h.name));
          const globalChips = (asg.globalHarnesses ?? []).map((h) => {
            const on = this.assignGlobal.has(h.name);
            return h_flex().id(`asg-g-${h.name}`).h(30).px(10).gap(7).flex_none().items_center().rounded(RADIUS.control)
              .border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.popover)
              .cursor_pointer().hover((st) => st.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, c) => { if (on) this.assignGlobal.delete(h.name); else this.assignGlobal.add(h.name); c.notify(); })
              .child(agentIcon(t, h.name, 15, { active: on }))
              .child(div().text_size(TEXT.small).font_medium().text_color(on ? t.foreground : t.muted).child(h.name));
          });
          const projectCardRows = (asg.projects ?? []).map((pr, idx) => {
            const on = this.assignProjects.has(pr.name);
            const curTargets = this.assignProjectTargets.get(pr.name) ?? new Set(pr.tools ?? []);
            if (!this.assignProjectTargets.has(pr.name)) this.assignProjectTargets.set(pr.name, curTargets);
            const flip = (c) => { if (on) this.assignProjects.delete(pr.name); else this.assignProjects.add(pr.name); c.notify(); };
            const rowHarnesses = sortHarnesses([...projectHarnesses, ...(pr.tools ?? [])]);
            const harnessIcons = rowHarnesses.map((h) => {
              const harnessOn = curTargets.has(h);
              const active = harnessOn && on;
              const tip = active
                ? `${h} · active (click to deactivate)`
                : harnessOn
                  ? `${h} · enabled on project (turn on skill to apply)`
                  : `${h} · inactive (click to activate)`;
              return div().id(`asg-ph-${pr.name}-${h}`).size(24).flex_none().flex().items_center().justify_center()
                .rounded(RADIUS.mark).cursor_pointer()
                .hover((st) => st.bg(t.hover))
                .tooltip(tip)
                .on_mouse_down("left", stop)
                .on_click((_e, c) => {
                  c.stop_propagation();
                  if (curTargets.has(h)) {
                    if (curTargets.size <= 1) return;
                    curTargets.delete(h);
                  } else {
                    curTargets.add(h);
                  }
                  c.notify();
                })
                .child(agentIcon(t, h, 15, { active }));
            });
            return h_flex().id(`asg-p-${pr.name}`).h(40).px(12).gap(10).items_center()
              .when(idx > 0, (el) => el.border_t(1).border_color(t.border))
              .cursor_pointer().hover((st) => st.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, c) => flip(c))
              .child(h_flex().flex_1().min_w(0).gap(6).items_center()
                .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(on ? t.foreground : t.muted).child(pr.name))
                .when(Boolean(pr.missing), (el) => el.child(tag(t.muted, "missing"))))
              .child(h_flex().flex_none().gap(2).items_center().children(harnessIcons))
              .child(toggle(t, `asg-ptog-${pr.name}`, on, (c) => flip(c)));
          });
          return [
            asg.globalHarnesses?.length ? v_flex().gap(8)
              .child(sectionLabel(t, "GLOBAL HARNESSES"))
              .child(h_flex().gap(8).flex_wrap().children(globalChips)) : null,
            asg.projects?.length ? v_flex().gap(8)
              .child(sectionLabel(t, "PROJECTS"))
              .child(v_flex().rounded(RADIUS.card).border_1().border_color(t.input).bg(t.popover).overflow_hidden().children(projectCardRows)) : null,
            !asg.globalHarnesses?.length && !asg.projects?.length ? quietNote("No targets configured on this machine.") : null,
          ];
        }
        if (it.extra === "note") return [];
        const lane = (r, i) => mapLane(t, i === targets.length - 1, t.popover, syncLine(t, r.warn ? "wait" : "ok"), [
          dot(it.state === "unknown" || it.state === "broken" ? t.muted : r.warn ? t.blocked : t.ansi2),
          agentIcon(t, r.name, 16),
          div().flex_1().min_w(0).truncate().font_medium().child(r.name),
          r.text !== "in sync" ? div().flex_none().text_size(TEXT.tiny).text_color(r.warn ? t.blocked : t.muted).child(r.text) : icon("check", 13, t.muted),
        ]);
        const said = it.state === "unknown" ? "Sync status unconfirmed" : it.state === "broken" ? "Source missing, so a sync can't send it" : it.state === "off" ? "Disabled, so it is not sent anywhere" : !targets.length ? `No ${whom}s yet` : waiting.length ? `${waiting.length} of ${plural(targets.length, whom)} waiting for a sync` : `In sync with ${plural(targets.length, whom)}`;
        const how = { mcp: "Sync writes this server into each target's own MCP file.", hooks: "One definition. Sync writes each agent's native hook file.", plugins: "Each agent installs the plugin; skillshare keeps them the same.", extras: "Sync puts the extra's files in each target folder, in its mode." }[it.kind];
        return [v_flex().gap(8)
          .child(sectionLabel(t, whom === "agent" ? "AGENTS" : "TARGETS"))
          .child(h_flex().gap(8).items_center()
            .child(it.state === "unknown" ? icon("alert", 15, t.muted) : waiting.length || it.state === "broken" ? icon("alert", 15, t.blocked) : icon("check", 15, targets.length && it.state !== "off" ? t.ansi2 : t.muted))
            .child(div().text_size(TEXT.body).font_medium().child(said)))
          .when(targets.length > 0, (el) => el.child(v_flex().pt(2)
            .child(h_flex().h(TALL).px(14).gap(10).items_center().rounded(RADIUS.card).border_1().border_color(t.border).bg(t.popover)
              .child(dot(color, 6, it.state === "missing" || it.state === "off"))
              .child(div().flex_1().min_w(0).truncate().font_semibold().child(it.label))
              .child(quietNote([kindName, it.scope].join(" · "))))
            .child(div().ml(MAP_INSET).w(2).h(10).flex_none().bg(t.border))
            .children(targets.map(lane))))
          .when(Boolean(how), (el) => el.child(quietNote(how)))];
      };

      let rightPane;
      if (it.notice) {
        rightPane = scroll("pane", page([
          h_flex().gap(8).items_center().child(icon("alert", 15, t.blocked)).child(div().flex_1().font_semibold().child(it.blocker ? "This stops a hook from syncing" : "A hook notice")),
          ...(it.lines?.length ? it.lines : [it.reason]).filter(Boolean).map((l) => div().text_size(TEXT.small).child(l)),
          it.blocker ? quietNote("Resolve with the CLI or the dashboard. Sync validates again before it applies anything.") : null,
        ]));
      } else if (fileBacked && this.file) {
        const headerBar = h_flex().id("preview-file-bar").h(34).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
          .child(svg("mods/files/file.svg").size(13).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(this.file))
          .child(iconButton(t, "preview-back", glyphPath("close"), "Back to Overview", (c) => this.selectFile(null, c), { size: 20 }));
        let fileContent;
        if (this.filePreview) {
          fileContent = renderFilePreview(this.filePreview, cx);
        } else {
          const fd = this.fileDoc ?? (this.file === "SKILL.md" || this.file === d.file ? d : null);
          if (fd?.loading) {
            fileContent = scroll("pane", page([v_flex().gap(10).loop("opacity", PULSE).children([220, 480, 440, 320].map((w) => bone(t, w)))]));
          } else if (fd?.plain) {
            fileContent = div().flex_1().min_h(0).p(12).child(monoBox(t, `doc-${this.file}`, fd.body ?? "", true));
          } else {
            fileContent = scroll("pane", page([
              it.kind === "extras" && fd?.meta?.length ? card(fd.meta) : null,
              TextView.markdown(`doc-${this.file ?? it.key}`, fd?.body ?? ""),
            ]));
          }
        }
        rightPane = v_flex().flex_1().min_w(0).h_full().child(headerBar).child(fileContent);
      } else if (d.gone) {
        rightPane = scroll("pane", page([
          v_flex().pt(28).pb(8).gap(8).items_center()
            .child(icon("alert", 22, t.blocked))
            .child(div().text_size(TEXT.title).font_semibold().child("The source is missing"))
            .child(div().px(20).text_size(TEXT.small).text_color(t.muted).child(d.gone)),
          ...renderTargetsSection(),
        ]));
      } else if (it.kind === "mcp") {
        rightPane = scroll("pane", page([
          d.loading ? v_flex().gap(10).loop("opacity", PULSE).children([200, 420, 360].map((w) => bone(t, w)))
            : d.server?.length ? card(d.server) : quietNote("skillshare's MCP source has no settings for this server on this machine."),
          quietNote("Secret values stay hidden. The preview shows names only."),
          ...renderTargetsSection(),
        ]));
      } else if (it.kind === "hooks") {
        rightPane = scroll("pane", page([
          card([{ key: "description", value: it.description }, { key: "agents", value: it.src }, { key: "state", value: it.disabled ? "disabled: agents don't get it" : it.state === "sync" ? "changed since the last sync" : it.state }]),
          it.lines?.length ? sectionLabel(t, "NATIVE FILES") : null,
          it.lines?.length ? monoBox(t, "native", it.lines.join("\n")) : null,
          ...renderTargetsSection(),
        ]));
      } else if (it.kind === "plugins") {
        rightPane = scroll("pane", page([
          card([{ key: "source", value: it.src }, { key: "version", value: it.version }, { key: "state", value: it.state === "unknown" ? "sync status unknown" : it.state === "sync" ? it.reason || "changed" : it.state === "missing" ? "not installed in any agent yet" : "in sync" }]),
          ...renderTargetsSection(),
        ]));
      } else {
        const skipMeta = new Set(["name", "description", "version"]);
        const infoRows = [
          version ? { key: "version", value: version } : null,
          it.src ? { key: "source", value: it.src } : null,
          d.dir ? { key: "location", value: d.dir, mono: true } : null,
          ...(d.meta ?? []).filter((m) => !skipMeta.has(String(m.key ?? "").toLowerCase())),
        ].filter(Boolean);
        rightPane = scroll("pane", page([
          description ? div().text_size(TEXT.body).line_height("20px").text_color(t.foreground).child(description) : null,
          d.error ? h_flex().p(12).gap(10).items_center().rounded(RADIUS.card).border_1().border_color(t.border).bg(t.popover)
            .child(icon("alert", 16, t.ansi1))
            .child(div().flex_1().min_w(0).text_size(TEXT.small).text_color(t.muted).child(d.error))
            .child(button(t, "retry", "Try again", (c) => this.loadDoc(c), { small: true })) : null,
          infoRows.length ? card(infoRows) : null,
          ...renderTargetsSection(),
        ]));
      }

      let leftTree = null;
      if (fileBacked) {
        const treeNodes = buildFileTree(d.files ?? []);
        const treeRows = this.renderPreviewTree(t, treeNodes, 0, []);
        leftTree = div().id("files").w(220).h_full().flex_none().overflow_y_scrollbar().border_r(1).border_color(t.border)
          .child(v_flex().px(8).py(8).gap(1)
            .child(row(t, "preview-overview", !this.file).w_full().pl(8)
              .on_mouse_down("left", stop)
              .on_click((_e, c) => this.selectFile(null, c))
              .child(svg("mods/tendr/icons/skills.svg").size(14).flex_none().text_color(!this.file ? t.foreground : t.muted))
              .child(div().flex_1().min_w(0).truncate().when(!this.file, (el) => el.font_medium()).child("Overview")))
            .child(div().h(1).mx(6).my(6).bg(t.border))
            .children(d.loading
              ? [div().px(10).py(4).text_size(TEXT.small).text_color(t.dim).child("Loading files…")]
              : treeRows.length ? treeRows : [div().px(10).py(4).text_size(TEXT.small).text_color(t.dim).child(d.gone ? "Source missing" : "No files")])
            .when(Boolean(d.more), (el) => el.child(div().px(10).pt(6).text_size(TEXT.tiny).text_color(t.dim).child("The first 40 files"))));
      }
      const whole = div().flex().flex_row().items_stretch().flex_1().w_full().min_w(0).min_h(0).children([leftTree, rightPane].filter(Boolean));

      const then = (spec) => () => { if (this.gone) return; close(); openDialog(spec); };
      const ask = (req) => () => { if (this.gone) return; request(req); close(); };
      const cwd = it.scope === "project" ? p.project : null;
      const lead = [];
      if (skillish) {
        if (p.agent) lead.push(button(t, "audit", `Ask ${p.agent.name} to audit…`, then({ width: 480, height: 380, props: { role: "audit", address: p.agent.address, name: p.agent.name, item: it, text: auditMessage(it) } })));
        lead.push(button(t, "uninstall", "Uninstall", then({ width: 440, height: 230, props: { role: "uninstall", item: it, on: p.on, project: p.project } }), { kind: "quiet", color: t.ansi1 }));
      }
      for (const [role, args] of /** @type {const} */ ([["able", toggleArgs], ["hook", hookArgs]])) {
        for (const action of ["enable", "disable", "remove"]) {
          if (!args(it, action)) continue;
          const label = action[0].toUpperCase() + action.slice(1);
          const open = then({ width: 440, height: 230, props: { role, item: it, action, on: p.on, project: p.project } });
          lead.push(action === "remove" ? button(t, `${role}-remove`, label, open, { kind: "quiet", color: t.ansi1 }) : button(t, `${role}-${action}`, label, open));
        }
      }
      const buttons = [];
      const draft = { global: this.assignGlobal, projects: this.assignProjects, projectTargets: this.assignProjectTargets };
      const assignDirty = hasAssignmentChanges(p.assignments, draft);
      if (assignDirty) {
        const apply = () => {
          if (this.gone) return;
          const req = planAssignmentChanges(p.assignments, draft, it.name, { on: p.on, project: p.project });
          if (req) request({ ...req, label: it.label });
          close();
        };
        buttons.push(button(t, "cancel-assign", "Cancel", close));
        buttons.push(button(t, "apply-assign", p.busy ? "Working…" : "Apply & Sync", apply, { kind: "primary", disabled: p.busy }));
      } else if (it.state === "update" && !it.doing && skillish) {
        if (it.kind === "skills") buttons.push(button(t, "changes", "See changes", ask({ op: "text", on: p.on, cwd, busy: `Reading changes in ${it.label}…`, title: `Changes in “${it.label}”`, args: ["check", it.update, "--diff", flag(it.scope)] })));
        buttons.push(button(t, "update", p.busy ? "Working…" : "Update", ask({ op: "update", on: p.on, project: p.project, updates: [{ kind: it.kind, scope: it.scope, name: it.update, label: it.label }] }), { kind: "primary", disabled: p.busy }));
      } else {
        if ((it.state === "sync" || it.state === "missing") && skillish) buttons.push(button(t, "diff", "Diff", ask({ op: "text", on: p.on, cwd, busy: "Reading the diff…", title: `What sync would change (${it.scope})`, args: ["diff", ...(it.kind === "agents" ? ["agents"] : []), "--stat", "--no-tui", flag(it.scope)] })));
        buttons.push(button(t, "done", "Done", close, { kind: "primary" }));
      }
      const headerMark = (needsLook(it) || it.diagnostic || it.state !== "ok")
        ? dot(color, 8, it.state === "missing" || it.state === "off")
        : null;
      return dialogFrame(t, "preview", this.handle, it.notice ? "Hook notice" : it.label, [whole], buttons, close, null,
        { mark: headerMark, sub, tags, lead, flush: true });
    },
  };
}
