// A text prompt. Enter saves, Esc cancels.
import { View, div, svg } from "gpui-kit";
import { h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";

export default class Prompt extends View {
  init(_props, cx) {
    this.text = props()?.value ?? "";
    this.input = InputState.new({ value: this.text, placeholder: /^empty/.test(props()?.hint ?? "") ? "Name" : props()?.hint ?? "Name" });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit() {
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, { ...(p.command.args ?? {}), name: this.text });
  }

  key(e, cx) {
    if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    return h_flex().id("prompt").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().p(5).bg(t.popover).text_color(t.foreground)
      .child(h_flex().flex_1().min_w(0).h(32).pl(10).pr(5).gap(10).items_center().rounded(7).bg(t.hover)
        .child(svg("mods/workspace-chrome/square-pen.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground))
        .child(div().flex_none().text_size(11).text_color(t.dim).child((p.title ?? "").replace(/^./, (c) => c.toUpperCase())))
        .child(h_flex().id("pm-save").h(22).px(7).flex_none().items_center().rounded(4).cursor_pointer().text_size(11).text_color(t.muted)
          .border_1().border_color(t.input).hover((s) => s.text_color(t.foreground)).on_click(() => this.submit()).child("↩")));
  }
}
