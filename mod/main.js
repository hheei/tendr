// @ts-check
// Single Mod entrypoint: static routing by props.view.
// Features live in ./features/ and are statically imported (no dynamic loading).
import { View } from "gpui-kit";
import { props } from "herdr";
import { initTabs, renderTabs } from "./features/tabs.js";
import { initPane, renderPane } from "./features/pane.js";
import { renderLauncherMenu } from "./features/launcher.js";
import { initSftp, renderSftp } from "./features/sftp.js";
import {
  initSftpHostMenu, initSftpPreview,
  renderSftpHostMenu, renderSftpHostContextMenu,
  renderSftpDirMenu, renderSftpItemMenu, renderSftpPreview,
} from "./features/sftp-overlays.js";

export default class Tendr extends View {
  init(p, cx) {
    const view = p?.view ?? props()?.view ?? "pane";
    this.view = view;
    if (view === "tabs") initTabs(this);
    else if (view === "pane") initPane(this);
    else if (view === "sftp") initSftp(this, cx);
    else if (view === "sftp-host-menu") initSftpHostMenu(this);
    else if (view === "sftp-preview") initSftpPreview(this, cx);
  }

  render(cx) {
    const p = props() || {};
    const view = p.view ?? this.view ?? "pane";
    if (view === "tabs") return renderTabs(this);
    if (view === "launcher-menu") return renderLauncherMenu(p);
    if (view === "sftp") return renderSftp(this, cx);
    if (view === "sftp-host-menu") return renderSftpHostMenu(this, p);
    if (view === "sftp-host-context-menu") return renderSftpHostContextMenu(p);
    if (view === "sftp-dir-menu") return renderSftpDirMenu(p);
    if (view === "sftp-item-menu") return renderSftpItemMenu(p);
    if (view === "sftp-preview") return renderSftpPreview(this, p);
    return renderPane(this, cx);
  }
}
