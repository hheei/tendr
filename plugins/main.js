// @ts-check
import { View, div } from "gpui-kit";
import { props } from "herdr";
import { loadLazyModule, peekLazyModule } from "./lib/lazy.js";
import { closeTabs, initTabs, renderTabs } from "./tabs.js";
import { initPane, renderPane } from "./pane.js";
import { renderLauncherMenu } from "./lib/launcher.js";
import { closeViewer, initViewer, renderViewer } from "./viewer.js";
import { initHostIcon, renderHostIcon, renderHostMenu } from "./host-icon.js";
import { closeSidebar, initSidebar, renderSidebar, renderSidebarTop } from "./sidebar.js";
import { renderStructureMenu } from "./preview/structure.js";
import { closePreviewDialog, initPreviewDialog, renderPreviewDialog } from "./preview/dialog.js";

const loadSftp = () => loadLazyModule("sftp/index", () => import("./sftp/index.js"));
const loadSftpOverlays = () => loadLazyModule("sftp/overlays", () => import("./sftp/overlays.js"));
const loadSkillshare = () => loadLazyModule("skillshare/index", () => import("./skillshare/index.js"));
const loadChat = () => loadLazyModule("chat/index", () => import("./chat/index.js"));
const loadChatOverlays = () => loadLazyModule("chat/overlays", () => import("./chat/overlays.js"));

/** @param {string} key @param {() => Promise<any>} load
 *  @param {{ init?: (mod: any, v: any, p: any, cx: any) => void, close?: (mod: any, v: any) => any, render: (mod: any, v: any, p: any, cx: any) => any }} spec */
function lazyEntry(key, load, spec) {
  const loadingKey = `_lazyLoading:${key}`;
  const start = (v, p, cx) => {
    if (v[loadingKey] || !cx?.spawn) return;
    v[loadingKey] = true;
    cx.spawn(async (loadCx) => {
      try {
        const mod = await load();
        if (v._lazyClosed) return;
        spec.init?.(mod, v, p, loadCx);
        loadCx.notify();
      } finally {
        v[loadingKey] = false;
      }
    });
  };
  return {
    init(v, p, cx) {
      v._lazyClosed = false;
      const mod = peekLazyModule(key);
      if (mod) {
        spec.init?.(mod, v, p, cx);
        return;
      }
      start(v, p, cx);
    },
    close(v) {
      v._lazyClosed = true;
      const mod = peekLazyModule(key);
      return mod ? spec.close?.(mod, v) : undefined;
    },
    render(v, p, cx) {
      const mod = peekLazyModule(key);
      if (mod) return spec.render(mod, v, p, cx);
      start(v, p, cx);
      return div().size_full();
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
  sftp: lazyEntry("sftp/index", loadSftp, {
    init: (m, v, _p, cx) => m.initSftp(v, cx),
    close: (m, v) => m.closeSftp(v),
    render: (m, v, _p, cx) => m.renderSftp(v, cx),
  }),
  "sftp-dir-menu": lazyEntry("sftp/overlays", loadSftpOverlays, { render: (m, _v, p) => m.renderSftpDirMenu(p) }),
  "sftp-item-menu": lazyEntry("sftp/overlays", loadSftpOverlays, { render: (m, _v, p) => m.renderSftpItemMenu(p) }),
  skillshare: lazyEntry("skillshare/index", loadSkillshare, {
    init: (m, v, _p, cx) => m.initSkillshare(v, cx),
    close: (m, v) => m.closeSkillshare(v),
    render: (m, v, _p, cx) => m.renderSkillshare(v, cx),
  }),
  "skillshare-dialog": lazyEntry("skillshare/index", loadSkillshare, {
    init: (m, v, _p, cx) => m.initSkillshareDialog(v, cx),
    close: (m, v) => m.closeSkillshareDialog(v),
    render: (m, v, _p, cx) => m.renderSkillshareDialog(v, cx),
  }),
  chat: lazyEntry("chat/index", loadChat, {
    init: (m, v, _p, cx) => m.initChat(v, cx),
    close: (m, v) => m.closeChat(v),
    render: (m, v, _p, cx) => m.renderChat(v, cx),
  }),
  "chat-menu": lazyEntry("chat/overlays", loadChatOverlays, { render: (m, _v, p) => m.renderChatMenuOverlay(p) }),
  "chat-session-menu": lazyEntry("chat/overlays", loadChatOverlays, { render: (m, _v, p) => m.renderChatSessionOverlay(p) }),
  "chat-activity-menu": lazyEntry("chat/overlays", loadChatOverlays, { render: (m, _v, p) => m.renderChatActivityOverlay(p) }),
  "chat-msg-menu": lazyEntry("chat/overlays", loadChatOverlays, { render: (m, _v, p) => m.renderChatMessageMenuOverlay(p) }),
  "chat-model-menu": lazyEntry("chat/overlays", loadChatOverlays, {
    init: (m, v) => m.initChatModelOverlay(v),
    close: (m, v) => m.closeChatModelOverlay(v),
    render: (m, v, p) => m.renderChatModelOverlay(v, p),
  }),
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
