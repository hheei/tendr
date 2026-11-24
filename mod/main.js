// @ts-check
// Single Mod entrypoint: static routing by props.view.
// Features live in ./features/ and are statically imported (no dynamic loading).
import { View } from "gpui-kit";
import { props } from "herdr";
import { initTabs, renderTabs } from "./features/tabs.js";
import { initPane, renderPane } from "./features/pane.js";
import { renderLauncherMenu } from "./features/launcher.js";

export default class Tendr extends View {
  init(p) {
    const view = p?.view ?? props()?.view ?? "pane";
    this.view = view;
    if (view === "tabs") initTabs(this);
    else if (view === "pane") initPane(this);
  }

  render(cx) {
    const p = props() || {};
    const view = p.view ?? this.view ?? "pane";
    if (view === "tabs") return renderTabs(this);
    if (view === "launcher-menu") return renderLauncherMenu(p);
    return renderPane(this, cx);
  }
}
