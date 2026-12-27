// @ts-check
// Single Mod entrypoint: static routing by props.view.
// Everything is imported statically (no dynamic loading). docs/architecture.md says what goes where.
import { View } from "gpui-kit";
import { props } from "herdr";
import { initTabs, renderTabs } from "./features/tabs.js";
import { initPane, renderPane } from "./features/pane.js";
import { renderLauncherMenu } from "./lib/launcher.js";
import { initFiles, renderFiles, closeFiles } from "./features/files.js";
import { initSftp, renderSftp, closeSftp } from "./features/sftp/index.js";
import {
  initSkillshare, renderSkillshare, closeSkillshare,
  initSkillshareDialog, renderSkillshareDialog, closeSkillshareDialog,
} from "./features/skillshare/index.js";
import { initSettings, renderSettings, closeSettings, renderFooter } from "./features/settings.js";
import { initSidebar, renderSidebar, renderSidebarTop } from "./features/sidebar.js";
import { initChat, renderChat, closeChat, closeChatDetector } from "./features/chat/index.js";
import {
  initChatModelOverlay,
  closeChatModelOverlay,
  renderChatMenuOverlay,
  renderChatSessionOverlay,
  renderChatActivityOverlay,
  renderChatMessageMenuOverlay,
  renderChatModelOverlay,
} from "./features/chat/overlays.js";
import { renderSftpDirMenu, renderSftpItemMenu } from "./features/sftp/overlays.js";
import { renderStructureMenu } from "./preview/structure.js";
import { closePreviewDialog, initPreviewDialog, renderPreviewDialog } from "./preview/dialog.js";

export default class Tendr extends View {
  init(p, cx) {
    const view = p?.view ?? props()?.view ?? "pane";
    this.view = view;
    if (view === "tabs") initTabs(this, cx);
    else if (view === "pane") initPane(this);
    else if (view === "files") initFiles(this, cx);
    else if (view === "sftp") initSftp(this, cx);
    else if (view === "skillshare") initSkillshare(this, cx);
    else if (view === "skillshare-dialog") initSkillshareDialog(this, cx);
    else if (view === "settings") initSettings(this, cx);
    else if (view === "sidebar") initSidebar(this, cx);
    else if (view === "chat") initChat(this, cx);
    else if (view === "chat-model-menu") initChatModelOverlay(this);
    else if (view === "preview") initPreviewDialog(this, cx);
  }

  async close() {
    if (this.view === "chat") await closeChat(this);
    if (this.view === "tabs") await closeChatDetector(this);
    if (this.view === "files") closeFiles(this);
    if (this.view === "sftp") closeSftp(this);
    if (this.view === "skillshare") closeSkillshare(this);
    if (this.view === "skillshare-dialog") closeSkillshareDialog(this);
    if (this.view === "settings") closeSettings(this);
    if (this.view === "chat-model-menu") closeChatModelOverlay(this);
    if (this.view === "preview") closePreviewDialog(this);
  }

  render(cx) {
    const p = props() || {};
    const view = p.view ?? this.view ?? "pane";
    if (view === "tabs") return renderTabs(this, cx);
    if (view === "launcher-menu") return renderLauncherMenu(p);
    if (view === "structure-menu") return renderStructureMenu(p);
    if (view === "files") return renderFiles(this, cx);
    if (view === "sftp") return renderSftp(this, cx);
    if (view === "skillshare") return renderSkillshare(this, cx);
    if (view === "skillshare-dialog") return renderSkillshareDialog(this, cx);
    if (view === "settings") return renderSettings(this, cx);
    if (view === "sidebar-top") return renderSidebarTop();
    if (view === "sidebar") return renderSidebar(this, cx);
    if (view === "footer") return renderFooter();
    if (view === "chat") return renderChat(this, cx);
    if (view === "chat-menu") return renderChatMenuOverlay(p);
    if (view === "chat-session-menu") return renderChatSessionOverlay(p);
    if (view === "chat-activity-menu") return renderChatActivityOverlay(p);
    if (view === "chat-msg-menu") return renderChatMessageMenuOverlay(p);
    if (view === "chat-model-menu") return renderChatModelOverlay(this, p);
    if (view === "sftp-dir-menu") return renderSftpDirMenu(p);
    if (view === "sftp-item-menu") return renderSftpItemMenu(p);
    if (view === "preview") return renderPreviewDialog(this, p, cx);
    return renderPane(this, cx);
  }
}
