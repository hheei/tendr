// @ts-check
// Herdr's Changes in two parts: the list with the commit box (sidebar) and the diff (viewer).
// Reading git, watching the folder and committing stay Herdr's; only what is drawn is here.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { settings, spaces } from "herdr";
// @ts-ignore build.rs puts defaults/mods/changes/main.js here
import HerdrChanges from "./herdr-changes.js";
import { folderLine } from "./lib/folder.js";
import { isOpened, open, opened, toggleOpened } from "./lib/opened.js";

/** Made with `new`, which also runs Herdr's init(). A part reads git only while `shown`. `path` is the file whose diff it loads. */
class Part extends /** @type {any} */ (HerdrChanges) {
  refreshIfDue(cx) {
    if (this.shown) super.refreshIfDue(cx);
  }

  refresh(cx, force = false) {
    if (!this.shown) return;
    super.refresh(cx, force);
    this.open = this.path ?? null;
    this.closed = true; // Herdr's would open the first file by itself
  }

  /** At the start of every render: another folder is read at once. */
  follow(cx) {
    if (this.context && this.current(this.context)) this.refreshIfDue(cx);
    else this.refresh(cx);
  }

  counts(t, count) {
    return [[count?.add, "+", t.ansi2], [count?.del, "−", t.ansi1]]
      .filter(([n]) => n > 0)
      .map(([n, sign, color]) => div().flex_none().text_size(11).text_color(color).child(`${sign}${n}`));
  }
}

export class ChangesList extends Part {
  refresh(cx, force = false) {
    // Herdr's forces this after a commit, which takes every change, and empties the message if it went well.
    if (force && !this.message && opened()?.kind === "diff") open(null);
    super.refresh(cx, force);
  }

  renderList(t, cx) {
    this.follow(cx);
    const { files } = this;
    const branch = spaces().find((s) => s.active)?.branch;
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const total = { add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) };
    const empty = this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder");
    return v_flex().id("changes").flex_1().min_h(0).w_full()
      .track_focus(this.handle)
      .on_key_down((e, context) => {
        if (e.key !== "escape" || !this.typing) return;
        this.typing = false;
        this.handle.focus();
        context.stop_propagation();
        context.notify();
      })
      .child(folderLine(t, [branch, files.length ? `${files.length} ${files.length === 1 ? "file" : "files"}` : null])
        .children(this.counts(t, total)))
      .child(v_flex().id("changes-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
        .children(files.map((file) => this.row(t, file)))
        .when(!files.length, (el) => el.child(div().px(8).py(4).text_size(12).text_color(t.dim).child(empty)))
        .when(this.limited, (el) => el.child(div().px(8).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files"))))
      .when(Boolean(this.note), (el) => el.child(div().px(8).pt(4).text_size(11).text_color(t.ansi1).child(this.note)))
      .when(files.length > 0, (el) => el.child(h_flex().flex_none().py(6).gap(6)
        .child(div().id("commit-message").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(7)
          .border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
          .on_mouse_down("left", (_e, context) => context.stop_propagation())
          .child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(28).px(10).flex_none().flex().items_center().rounded(7).text_size(12)
          .bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim)
          .when(enabled, (button) => button.cursor_pointer())
          .on_click((_e, context) => this.commit(context))
          .child(this.busy ? "Committing…" : "Commit"))));
  }

  row(t, file) {
    const cut = file.path.lastIndexOf("/") + 1;
    const item = /** @type {const} */ ({ kind: "diff", host: this.on ?? null, path: file.path });
    const color = file.status === "A" ? t.ansi2 : file.status === "M" ? t.ansi3 : t.ansi1;
    return h_flex().id(`change-${file.path}`).w_full().h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(isOpened(item), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(file.path)
      .on_click(() => toggleOpened(item))
      .child(div().w(12).flex_none().text_size(11).text_color(color).child(file.status))
      .child(h_flex().flex_1().min_w(0).gap(6)
        .child(div().min_w(0).truncate().child(file.path.slice(cut)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(file.path.slice(0, cut))))
      .children(this.counts(t, file));
  }
}

export class Diff extends Part {
  /** @param {string | null} path null: nothing, and git is left alone */
  show(path, cx) {
    this.shown = path !== null;
    this.path = this.open = path;
    this.setLines([]);
    const { context } = this;
    if (!path || !context) return;
    cx.spawn(async (loadCx) => {
      try {
        await this.load(path, context);
      } catch {
        if (this.open === path) this.setLines(["Cannot preview this diff (too large or unreadable)"]);
      }
      loadCx.notify();
    });
  }

  file() {
    return this.files.find((f) => f.path === this.path) ?? null;
  }

  renderDiff(t, cx) {
    this.follow(cx);
    const { font_size, font_family } = /** @type {any} */ (settings());
    const size = Number(font_size);
    // As Herdr's diffRow() is laid out.
    const rowHeight = Math.ceil(size * 1.8);
    const width = this.longest * size * 0.64 + this.gutter(size) + 20;
    const empty = this.error || (this.loading ? "Loading changes…" : this.file() ? "" : "No changes in this file");
    if (empty && !this.rows.length) return div().p(14).text_size(12.5).text_color(t.dim).child(empty);
    return div().flex_1().min_h(0).relative().font_family(font_family ?? "JetBrains Mono").text_size(size)
      .child(div().id("diff-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(Math.max(300, width)).h_full()
          .child(v_virtual_list("diff", this.rows.length, rowHeight, (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
      .child(Scrollbar.vertical("diff").viewport_from_layout().absolute().inset_0());
  }
}
