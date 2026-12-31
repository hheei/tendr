// @ts-check
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, theme } from "herdr";
import { loadLazyModule, peekLazyModule } from "./lib/lazy.js";
import { TEXT, button, spinner } from "./lib/ui.js";
import { closeTabs, initTabs, renderTabs } from "./tabs.js";
import { initPane, renderPane } from "./pane.js";
import { renderLauncherMenu } from "./lib/launcher.js";
import { closeViewer, initViewer, renderViewer } from "./viewer.js";
import { initHostIcon, renderHostIcon, renderHostMenu } from "./host-icon.js";
import { closeSidebar, initSidebar, renderSidebar, renderSidebarTop } from "./sidebar.js";
import { renderStructureMenu } from "./preview/structure.js";
import { closePreviewDialog, initPreviewDialog, renderPreviewDialog } from "./preview/dialog.js";
import { renderSftpDirMenu, renderSftpItemMenu } from "./sftp/overlays.js";
import { renderSlurmHostMenu } from "./slurm/overlays.js";
import {
  closeChatModelOverlay, initChatModelOverlay, renderChatActivityOverlay,
  renderChatMenuOverlay, renderChatMessageMenuOverlay, renderChatModelOverlay, renderChatSessionOverlay,
} from "./chat/overlays.js";

const loadSftp = () => loadLazyModule("sftp/index", () => import("./sftp/index.js"));
const loadSkillshare = () => loadLazyModule("skillshare/index", () => import("./skillshare/index.js"));
const loadSlurm = () => loadLazyModule("slurm/index", () => import("./slurm/index.js"));
const loadChat = () => loadLazyModule("chat/index", () => import("./chat/index.js"));

/** @param {string} viewId @param {string} key @param {() => Promise<any>} load
 *  @param {{ init?: (mod: any, v: any, p: any, cx: any) => void, close?: (mod: any, v: any) => any, render: (mod: any, v: any, p: any, cx: any) => any }} spec */
function lazyEntry(viewId, key, load, spec) {
  const stateOf = (v) => (v._lazy?.viewId === viewId ? v._lazy : (v._lazy = { viewId, phase: "idle", error: null }));
  const mount = (st, mod, v, p, cx) => {
    try {
      spec.init?.(mod, v, p, cx);
      st.phase = "ready";
      st.error = null;
    } catch (err) {
      try { spec.close?.(mod, v); } catch {}
      st.phase = "error";
      st.error = String(/** @type {any} */ (err)?.message ?? err);
    }
  };
  const start = (v, p, cx) => {
    const st = stateOf(v);
    if (st.phase !== "idle") return;
    const cached = peekLazyModule(key);
    if (cached) return mount(st, cached, v, p, cx);
    if (!cx?.spawn) return;
    st.phase = "loading";
    cx.spawn(async (loadCx) => {
      try {
        const mod = await load();
        if (st.phase !== "closed") mount(st, mod, v, p, loadCx);
      } catch (err) {
        if (st.phase !== "closed") {
          st.phase = "error";
          st.error = String(/** @type {any} */ (err)?.message ?? err);
        }
      }
      loadCx.notify();
    });
  };
  return {
    init(v, p, cx) {
      v._lazy = { viewId, phase: "idle", error: null };
      start(v, p, cx);
    },
    close(v) {
      const st = v._lazy;
      if (st?.viewId !== viewId) return undefined;
      const wasReady = st.phase === "ready";
      st.phase = "closed";
      const mod = wasReady ? peekLazyModule(key) : null;
      return mod ? spec.close?.(mod, v) : undefined;
    },
    render(v, p, cx) {
      const st = stateOf(v);
      if (st.phase === "idle") start(v, p, cx);
      if (st.phase === "ready") {
        const mod = peekLazyModule(key);
        if (mod) return spec.render(mod, v, p, cx);
      }
      const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
      if (st.phase === "error") {
        return v_flex().id(`lazy-error-${viewId}`).size_full().items_center().justify_center().gap(8).p(16).bg(t.background)
          .child(div().text_size(TEXT.small).text_color(t.muted).child(st.error || "Failed to load view"))
          .child(button(t, `lazy-retry-${viewId}`, "Retry", (retryCx) => {
            st.phase = "idle";
            st.error = null;
            start(v, p, retryCx);
            retryCx.notify();
          }, { small: true }));
      }
      return v_flex().id(`lazy-loading-${viewId}`).size_full().items_center().justify_center().bg(t.background)
        .child(spinner(t.muted, 14));
    },
  };
}

/** @type {Record<string, { init?: (view: any, p: any, cx: any) => void, close?: (view: any) => any, render: (view: any, p: any, cx: any) => any }>} */
const VIEWS = {
  tabs: { init: (v, _p, cx) => initTabs(v, cx), close: (v) => closeTabs(v), render: (v, _p, cx) => renderTabs(v, cx) },
  pane: { init: (v) => initPane(v), render: (v, _p, cx) => renderPane(v, cx) },
  viewer: { init: (v) => initViewer(v), close: (v) => closeViewer(v), render: (v, _p, cx) => renderViewer(v, cx) },
  sidebar: { init: (v, _p, cx) => initSidebar(v, cx), close: (v) => closeSidebar(v), render: (v, _p, cx) => renderSidebar(v, cx) },
  "sidebar-top": { render: () => renderSidebarTop() },
  "launcher-menu": { render: (_v, p) => renderLauncherMenu(p) },
  "host-menu": { render: (_v, p) => renderHostMenu(p) },
  "host-icon": { init: (v, p) => initHostIcon(v, p), render: (v, p) => renderHostIcon(v, p) },
  "structure-menu": { render: (_v, p) => renderStructureMenu(p) },
  preview: { init: (v, _p, cx) => initPreviewDialog(v, cx), close: (v) => closePreviewDialog(v), render: (v, p, cx) => renderPreviewDialog(v, p, cx) },
  sftp: lazyEntry("sftp", "sftp/index", loadSftp, {
    init: (m, v, _p, cx) => m.initSftp(v, cx),
    close: (m, v) => m.closeSftp(v),
    render: (m, v, _p, cx) => m.renderSftp(v, cx),
  }),
  "sftp-dir-menu": { render: (_v, p) => renderSftpDirMenu(p) },
  "sftp-item-menu": { render: (_v, p) => renderSftpItemMenu(p) },
  skillshare: lazyEntry("skillshare", "skillshare/index", loadSkillshare, {
    init: (m, v, _p, cx) => m.initSkillshare(v, cx),
    close: (m, v) => m.closeSkillshare(v),
    render: (m, v, _p, cx) => m.renderSkillshare(v, cx),
  }),
  "skillshare-dialog": lazyEntry("skillshare-dialog", "skillshare/index", loadSkillshare, {
    init: (m, v, _p, cx) => m.initSkillshareDialog(v, cx),
    close: (m, v) => m.closeSkillshareDialog(v),
    render: (m, v, _p, cx) => m.renderSkillshareDialog(v, cx),
  }),
  slurm: lazyEntry("slurm", "slurm/index", loadSlurm, {
    init: (m, v, _p, cx) => m.initSlurm(v, cx),
    close: (m, v) => m.closeSlurm(v),
    render: (m, v, _p, cx) => m.renderSlurm(v, cx),
  }),
  "slurm-dialog": lazyEntry("slurm-dialog", "slurm/index", loadSlurm, {
    init: (m, v, _p, cx) => m.initSlurmDialog(v, cx),
    close: (m, v) => m.closeSlurmDialog(v),
    render: (m, v, p, cx) => m.renderSlurmDialog(v, p, cx),
  }),
  "slurm-module-dialog": lazyEntry("slurm-module-dialog", "slurm/index", loadSlurm, {
    init: (m, v, _p, cx) => m.initSlurmModuleDialog(v, cx),
    close: (m, v) => m.closeSlurmModuleDialog(v),
    render: (m, v, p, cx) => m.renderSlurmModuleDialog(v, p, cx),
  }),
  "slurm-host-menu": { render: (_v, p) => renderSlurmHostMenu(p) },
  chat: lazyEntry("chat", "chat/index", loadChat, {
    init: (m, v, p, cx) => m.initChat(v, cx, p),
    close: (m, v) => m.closeChat(v),
    render: (m, v, _p, cx) => m.renderChat(v, cx),
  }),
  "chat-menu": { render: (_v, p) => renderChatMenuOverlay(p) },
  "chat-session-menu": { render: (_v, p) => renderChatSessionOverlay(p) },
  "chat-activity-menu": { render: (_v, p) => renderChatActivityOverlay(p) },
  "chat-msg-menu": { render: (_v, p) => renderChatMessageMenuOverlay(p) },
  "chat-model-menu": { init: (v) => initChatModelOverlay(v), close: (v) => closeChatModelOverlay(v), render: (v, p) => renderChatModelOverlay(v, p) },
};

export default class Tendr extends View {
  init(p, cx) {
    const bp = p ?? props();
    const view = bp?.view ?? "pane";
    this.view = view;
    VIEWS[view]?.init?.(this, bp, cx);
  }

  async close() {
    await VIEWS[this.view]?.close?.(this);
  }

  render(cx) {
    const p = props() || {};
    const view = p.view ?? this.view ?? "pane";
    const entry = VIEWS[view] ?? VIEWS.pane;
    return entry.render(this, p, cx);
  }
}
