// @ts-check
// The Tendr page of the app's Settings window. build.rs copies this file and what it imports into
// frame/settings/tendr/, as a mod can import only its own files: import nothing else here.
// `this` is that window: group, row, toggle and segmented are its own (defaults/frame/settings/ui.js).
import { v_flex } from "gpui-base";
import { appHome, notify, readTextFile, setShared, writeTextFile } from "herdr";
import { EDITOR_KEY, chosenEditor, getTendrPrefs, setTendrPrefs } from "./lib/prefs.js";
import { getChatConfig, setChatConfig } from "./chat/config.js";

function saveChat(patch, cx) {
  const next = setChatConfig(patch);
  cx.spawn(async () => {
    const path = `${appHome()}/tendr-chat.json`;
    try {
      const before = await readTextFile(path).catch(() => null);
      await writeTextFile(path, JSON.stringify(next, null, 2) + "\n", before);
    } catch (e) {
      notify({ title: "Cannot save tendr-chat.json", body: String(e?.message ?? e), level: "error" });
    }
  });
  cx.notify();
}

export const tendrPage = {
  /** @this {any} */
  tendr(t) {
    const prefs = getTendrPrefs();
    const chat = getChatConfig();
    const pref = (key, title, about) => this.row(t, title, about,
      this.toggle(t, `tendr-${key}`, prefs[key], (_e, cx) => {
        setTendrPrefs({ [key]: !getTendrPrefs()[key] });
        cx.notify();
      }));
    const choice = (id, title, about, options, current, save) => this.row(t, title, about,
      this.segmented(t, `tendr-${id}`, options, current, (value, cx) => {
        save(value, cx);
        cx.notify();
      }));

    return v_flex().w_full().gap(26)
      .child(this.group(t, "Panes", [
        choice("open-in", "Open in", "The app behind every “Open in” button: pane headers, Files and SFTP.", [
          ["vscode", "VS Code"], ["zed", "Zed"], ["finder", "Finder"],
        ], chosenEditor(), (value) => setShared(EDITOR_KEY, value)),
        choice("pane-controls", "Split, zoom and close buttons", "On the focused pane too, or only under the pointer.", [
          ["focused", "Focused"], ["hover", "Hover only"],
        ], prefs.paneControls, (value) => setTendrPrefs({ paneControls: value })),
        pref("unfocusedHeaderTint", "Lighter unfocused header", "Sets the other panes of a split apart from the focused one."),
        pref("showBranch", "Show Git branch", "Next to the folder in the pane header."),
      ], "Pane dimming, gap and focus border are in Look, under Tendr options."))
      .child(this.group(t, "SFTP", [
        pref("sftpFollowTerminal", "Follow focused terminal", "Host A goes to the folder the focused terminal is in."),
        pref("sftpLsColors", "Color file names", "By kind, like ls --color, in your theme's terminal colors."),
        pref("sftpDirCounts", "Visited folder counts", "The number of items in folders you have opened."),
      ]))
      .child(this.group(t, "Chat", [
        choice("chat-density", "Tool calls", "How much of them the chat shows.", [
          ["compact", "Compact"], ["all", "All"], ["errors", "Errors"], ["zen", "Zen"],
        ], chat.toolDensity, (value, cx) => saveChat({ toolDensity: value }, cx)),
        this.row(t, "Expand thinking", "Open the agent's reasoning from the start.",
          this.toggle(t, "tendr-chat-thinking", chat.expandThinking,
            (_e, cx) => saveChat({ expandThinking: !getChatConfig().expandThinking }, cx))),
        choice("chat-width", "Text width", null, [
          [680, "Narrow"], [780, "Default"], [920, "Wide"],
        ], chat.readingMaxWidth, (value, cx) => saveChat({ readingMaxWidth: value }, cx)),
      ]));
  },
};
