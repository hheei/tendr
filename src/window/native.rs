//! Native secondary OS windows for floating tools (Slurm, Sftp, Skillshare,
//! Preview, Settings, and detail dialogs) opened with `native: true`.
//!
//! Each window is a real `WindowKind::Normal` OS window so it can sit behind
//! the main terminal window, move onto external monitors, resize natively, and
//! use system traffic lights on macOS.

use super::*;

const MIN_WIDTH: f32 = 360.0;
const MIN_HEIGHT: f32 = 260.0;
const DEFAULT_WIDTH: f32 = 860.0;
const DEFAULT_HEIGHT: f32 = 560.0;
const DRAG_START: f32 = 4.0;
const HEADER_DOUBLE_CLICK_Y: f32 = 52.0;
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHT_X: f32 = 14.0;
#[cfg(target_os = "macos")]
const DEFAULT_TRAFFIC_LIGHT_Y: f32 = 16.0;
#[cfg(not(any(target_os = "macos", windows)))]
const EDGE: f32 = 6.0;

pub(super) struct NativeWin {
    pub(super) id: String,
    pub(super) key: Option<String>,
    pub(super) slot: String,
    pub(super) handle: WindowHandle<NativeView>,
    pub(super) popups: Vec<String>,
    pub(super) toasts: Vec<(String, Instant)>,
}

struct NativeToast {
    id: String,
    slot: String,
    width: f32,
    height: f32,
    fit: bool,
    bare: bool,
    mod_name: String,
    root: Option<Entity<ShellRoot>>,
    error: Option<String>,
}

struct NativePopup {
    id: String,
    slot: String,
    at: Point<Pixels>,
    width: f32,
    height: f32,
    top: Option<f32>,
    fit: bool,
    bare: bool,
    focus: FocusHandle,
    mod_name: String,
    root: Option<Entity<ShellRoot>>,
    error: Option<String>,
}

pub(super) struct NativeView {
    id: String,
    key: Option<String>,
    slot: String,
    owner: WeakEntity<AppWindow>,
    focus: FocusHandle,
    mod_name: String,
    root: Option<Entity<ShellRoot>>,
    error: Option<String>,
    popups: Vec<NativePopup>,
    toasts: Vec<NativeToast>,
    drag_from: Option<Point<Pixels>>,
    pointer: Point<Pixels>,
    confirm_close: bool,
    closed: bool,
    _activation: Subscription,
}

impl NativeView {
    fn new(
        id: String,
        key: Option<String>,
        slot: String,
        mod_name: String,
        confirm_close: bool,
        owner: WeakEntity<AppWindow>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let act_owner = owner.clone();
        let activation = cx.observe_window_activation(window, move |_, _, cx| {
            let act_owner = act_owner.clone();
            gpui::App::defer(&mut **cx, move |cx| {
                if let Some(owner) = act_owner.upgrade() {
                    owner.update(cx, |app, app_cx| app.sync_native_active(app_cx));
                }
            });
        });
        let view = Self {
            id,
            key,
            slot,
            owner,
            focus: cx.focus_handle(),
            mod_name,
            root: None,
            error: None,
            popups: Vec::new(),
            toasts: Vec::new(),
            drag_from: None,
            pointer: Point::default(),
            confirm_close,
            closed: false,
            _activation: activation,
        };
        let entity = cx.weak_entity();
        window.on_window_should_close(cx, move |window, cx| {
            if entity.update(cx, |this, cx| this.try_confirm_close(cx)).unwrap_or(false) {
                return false;
            }
            let _ = entity.update(cx, |this, cx| this.cleanup(window, cx));
            true
        });
        view
    }

    fn try_confirm_close(&self, cx: &mut Context<Self>) -> bool {
        if !self.confirm_close || self.closed || self.root.is_none() {
            return false;
        }
        let Some(owner) = self.owner.upgrade() else { return false };
        let copy_id = owner.read(cx).copies.get(&self.slot).map(|c| c.id).filter(|id| *id != 0);
        if let Some(copy_id) = copy_id {
            mods::send_command_to(copy_id, "close");
            return true;
        }
        false
    }

    fn attach(&mut self, root: Option<Entity<ShellRoot>>, error: Option<String>, cx: &mut Context<Self>) {
        self.root = root;
        self.error = error;
        cx.notify();
    }

    fn save_place(&self, window: &Window) {
        if cfg!(target_os = "linux") {
            return;
        }
        let Some(key) = &self.key else { return };
        if let WindowBounds::Windowed(bounds) = window.inner_window_bounds()
            && bounds.size.width > px(0.0)
        {
            movable::remember(&native_place_key(key), bounds.origin);
        }
    }

    fn cleanup(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.closed {
            return;
        }
        self.closed = true;
        self.save_place(window);
        let mut slots = Vec::with_capacity(1 + self.popups.len() + self.toasts.len());
        slots.push(self.slot.clone());
        for popup in self.popups.drain(..) {
            slots.push(popup.slot);
        }
        for toast in self.toasts.drain(..) {
            slots.push(toast.slot);
        }
        self.root = None;
        if let Some(owner) = self.owner.upgrade() {
            let id = self.id.clone();
            let (copies, runtime) = owner.update(cx, |app, app_cx| app.detach_native(&id, &slots, app_cx));
            close_copies(copies, runtime, window, cx);
        }
    }

    fn finish_close(&mut self, copies: Vec<Copy>, runtime: Option<Rc<ShellRuntime>>, window: &mut Window, cx: &mut Context<Self>) {
        if self.closed {
            return;
        }
        self.closed = true;
        self.save_place(window);
        self.root = None;
        self.popups.clear();
        self.toasts.clear();
        close_copies(copies, runtime, window, cx);
        window.remove_window();
    }

    fn request_close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.try_confirm_close(cx) {
            return;
        }
        self.cleanup(window, cx);
        window.remove_window();
    }

    fn remove_popup(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        let Some(idx) = self.popups.iter().position(|p| p.id == id) else { return false };
        self.popups.remove(idx);
        cx.notify();
        true
    }

    fn remove_toast(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        let Some(idx) = self.toasts.iter().position(|t| t.id == id) else { return false };
        self.toasts.remove(idx);
        cx.notify();
        true
    }

    fn dismiss_popup(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        if !self.remove_popup(id, cx) {
            return;
        }
        let slot = format!("overlay:{id}");
        if let Some(owner) = self.owner.upgrade() {
            let win_id = self.id.clone();
            let popup_id = id.to_owned();
            let (copies, runtime) = owner.update(cx, |app, app_cx| app.detach_native_popup(&win_id, &popup_id, &slot, app_cx));
            close_copies(copies, runtime, window, cx);
        }
    }

    fn handle_command(&mut self, name: &str, args: Value, window: &mut Window, cx: &mut Context<Self>) {
        match name {
            "window.close" | "pane.close" | "tab.close" => self.request_close(window, cx),
            "window.minimize" => window.minimize_window(),
            "window.maximize" => window.zoom_window(),
            "terminal.copy" => {
                let action: Box<dyn Action> = Box::new(gpui_base::input::Copy);
                if window.is_action_available(action.as_ref(), cx) {
                    window.dispatch_action(action, cx);
                }
            }
            "terminal.paste" => {
                let action: Box<dyn Action> = Box::new(gpui_base::input::Paste);
                if window.is_action_available(action.as_ref(), cx) {
                    window.dispatch_action(action, cx);
                }
            }
            "app.quit" | "app.hide" | "app.hide_others" | "app.show_all" | "app.settings" => {
                #[cfg(target_os = "macos")]
                if let Some(action) = crate::macos::action(name) {
                    window.dispatch_action(action, cx);
                    return;
                }
                mods::request(Request::Run { name: name.to_owned(), args });
            }
            _ => {}
        }
    }

    fn drag_move(&mut self, ev: &MouseMoveEvent, window: &mut Window) {
        let Some(from) = self.drag_from else { return };
        if ev.pressed_button != Some(MouseButton::Left) {
            self.drag_from = None;
            return;
        }
        let d = ev.position - from;
        if d.x.abs() > px(DRAG_START) || d.y.abs() > px(DRAG_START) {
            self.drag_from = None;
            window.start_window_move();
        }
    }

    fn render_content(&self) -> AnyElement {
        match (&self.root, &self.error) {
            (Some(root), _) => div()
                .size_full()
                .key_context(key_context("Mod", "mod", &self.mod_name))
                .child(root.clone())
                .into_any_element(),
            (None, Some(error)) => div()
                .id(SharedString::from(format!("err-{}", self.slot)))
                .size_full()
                .p_3()
                .text_xs()
                .text_color(c("blocked"))
                .overflow_y_scroll()
                .child(format!("{} did not load:\n\n{error}", self.mod_name))
                .into_any_element(),
            (None, None) => div().size_full().into_any_element(),
        }
    }

    fn render_popups(&self, viewport: Size<Pixels>, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let span = |v: f32, full: Pixels| if v <= 1.0 { full * v } else { settings::z(v) };
        self.popups
            .iter()
            .map(|p| {
                let id_l = p.id.clone();
                let id_r = p.id.clone();
                let (w, h) = (span(p.width, viewport.width), span(p.height, viewport.height));
                let content = match (&p.root, &p.error) {
                    (Some(root), _) => div()
                        .size_full()
                        .key_context(key_context("Mod", "mod", &p.mod_name))
                        .h_auto()
                        .min_h_0()
                        .flex()
                        .flex_col()
                        .child(root.clone())
                        .into_any_element(),
                    (None, Some(err)) => div().p_2().text_xs().text_color(c("blocked")).child(err.clone()).into_any_element(),
                    (None, None) => div().into_any_element(),
                };
                let body = div()
                    .id(SharedString::from(format!("native-ov-{}", p.id)))
                    .track_focus(&p.focus)
                    .key_context("Overlay")
                    .w(w)
                    .map(|d| if p.fit { d.max_h(h) } else { d.h(h) })
                    .when(!p.bare, |d| crate::brand::popup(d, false))
                    .overflow_hidden()
                    .flex()
                    .occlude()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(content);
                let at = match p.top {
                    Some(off) => point((viewport.width - w) / 2.0, settings::z(off)),
                    None => p.at,
                };
                div()
                    .absolute()
                    .inset_0()
                    .on_mouse_down(MouseButton::Left, cx.listener(move |this, _, w, cx| this.dismiss_popup(&id_l, w, cx)))
                    .on_mouse_down(MouseButton::Right, cx.listener(move |this, _, w, cx| this.dismiss_popup(&id_r, w, cx)))
                    .child(position_popup(at, body))
                    .into_any_element()
            })
            .collect()
    }

    fn render_toasts(&self, viewport: Size<Pixels>) -> Option<AnyElement> {
        if self.toasts.is_empty() {
            return None;
        }
        let inset = settings::z(16.0);
        let gap = settings::z(8.0);
        let span = |v: f32, full: Pixels| if v <= 1.0 { full * v } else { settings::z(v) };
        let cards: Vec<AnyElement> = self
            .toasts
            .iter()
            .map(|toast| {
                let (w, h) = (span(toast.width, viewport.width), span(toast.height, viewport.height));
                let content = match (&toast.root, &toast.error) {
                    (Some(root), _) => div()
                        .size_full()
                        .key_context(key_context("Mod", "mod", &toast.mod_name))
                        .h_auto()
                        .min_h_0()
                        .flex()
                        .flex_col()
                        .child(root.clone())
                        .into_any_element(),
                    (None, Some(err)) => div().p_2().text_xs().text_color(c("blocked")).child(err.clone()).into_any_element(),
                    (None, None) => div().into_any_element(),
                };
                div()
                    .id(SharedString::from(format!("native-toast-{}", toast.id)))
                    .w(w)
                    .map(|d| if toast.fit { d.min_h(settings::z(72.0).min(h)).max_h(h).overflow_y_scroll() } else { d.h(h).flex_none().flex() })
                    .max_w((viewport.width - inset * 2.0).max(px(1.0)))
                    .when(!toast.bare, |d| crate::brand::popup(d, false))
                    .overflow_hidden()
                    .occlude()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(content)
                    .into_any_element()
            })
            .collect();
        Some(
            div()
                .absolute()
                .right(inset)
                .bottom(inset)
                .max_h((viewport.height - inset * 2.0).max(px(0.0)))
                .flex()
                .flex_col()
                .items_end()
                .gap(gap)
                .children(cards)
                .into_any_element(),
        )
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    fn resize_grips(window: &Window) -> Vec<AnyElement> {
        let Decorations::Client { tiling } = window.window_decorations() else { return Vec::new() };
        if window.is_maximized() || window.is_fullscreen() {
            return Vec::new();
        }
        let e = px(EDGE);
        let grip = |id: &'static str, edge: ResizeEdge, cursor: CursorStyle| {
            div()
                .id(id)
                .absolute()
                .occlude()
                .cursor(cursor)
                .on_mouse_down(MouseButton::Left, move |_, window, cx| {
                    cx.stop_propagation();
                    window.start_window_resize(edge);
                })
        };
        let mut grips: Vec<AnyElement> = Vec::new();
        let (top, bottom, left, right) = (!tiling.top, !tiling.bottom, !tiling.left, !tiling.right);
        if top {
            grips.push(grip("nrz-t", ResizeEdge::Top, CursorStyle::ResizeUpDown).top_0().left(e).right(e).h(e).into_any_element());
        }
        if bottom {
            grips.push(grip("nrz-b", ResizeEdge::Bottom, CursorStyle::ResizeUpDown).bottom_0().left(e).right(e).h(e).into_any_element());
        }
        if left {
            grips.push(grip("nrz-l", ResizeEdge::Left, CursorStyle::ResizeLeftRight).left_0().top(e).bottom(e).w(e).into_any_element());
        }
        if right {
            grips.push(grip("nrz-r", ResizeEdge::Right, CursorStyle::ResizeLeftRight).right_0().top(e).bottom(e).w(e).into_any_element());
        }
        let corner = |id, edge, cursor| grip(id, edge, cursor).w(e * 2.).h(e * 2.);
        if top && left {
            grips.push(corner("nrz-tl", ResizeEdge::TopLeft, CursorStyle::ResizeUpLeftDownRight).top_0().left_0().into_any_element());
        }
        if top && right {
            grips.push(corner("nrz-tr", ResizeEdge::TopRight, CursorStyle::ResizeUpRightDownLeft).top_0().right_0().into_any_element());
        }
        if bottom && left {
            grips.push(corner("nrz-bl", ResizeEdge::BottomLeft, CursorStyle::ResizeUpRightDownLeft).bottom_0().left_0().into_any_element());
        }
        if bottom && right {
            grips.push(corner("nrz-br", ResizeEdge::BottomRight, CursorStyle::ResizeUpLeftDownRight).bottom_0().right_0().into_any_element());
        }
        grips
    }
}

impl Render for NativeView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let viewport = window.viewport_size();
        let content = self.render_content();
        let popups = self.render_popups(viewport, cx);
        let toasts = self.render_toasts(viewport);
        #[cfg(not(any(target_os = "macos", windows)))]
        let grips = Self::resize_grips(window);
        #[cfg(any(target_os = "macos", windows))]
        let grips: Vec<AnyElement> = Vec::new();

        div()
            .id(SharedString::from(format!("native-win-{}", self.id)))
            .track_focus(&self.focus)
            .size_full()
            .relative()
            .bg(c("popover"))
            .text_color(c("foreground"))
            .font_family(settings::get().ui_font_family.clone())
            .on_action(cx.listener(|this, a: &ShellAction, w, cx| {
                #[cfg(any(target_os = "macos", test))]
                if matches!(a.id(), "terminal.copy" | "terminal.paste")
                    && crate::macos::dispatch_edit(a, false, w, cx)
                {
                    return;
                }
                this.handle_command(a.id(), Value::Null, w, cx);
            }))
            .on_action(cx.listener(|this, a: &crate::keys::CommandBinding, w, cx| {
                if let Ok((name, args)) = a.command() {
                    this.handle_command(&name, args, w, cx);
                }
            }))
            .on_key_down(cx.listener(|this, ev: &KeyDownEvent, w, cx| {
                if cfg!(target_os = "macos")
                    && ev.keystroke.modifiers.platform
                    && !ev.keystroke.modifiers.control
                    && !ev.keystroke.modifiers.alt
                    && !ev.keystroke.modifiers.shift
                    && ev.keystroke.key == "w"
                {
                    cx.stop_propagation();
                    this.request_close(w, cx);
                }
            }))
            .capture_any_mouse_down(movable::prepare_drag)
            .capture_any_mouse_down(cx.listener(|this, ev: &MouseDownEvent, _, _| {
                this.pointer = ev.position;
            }))
            .on_mouse_down(MouseButton::Left, cx.listener(|this, ev: &MouseDownEvent, window, cx| {
                if ev.click_count == 2 && ev.position.y <= px(HEADER_DOUBLE_CLICK_Y) {
                    this.drag_from = None;
                    #[cfg(target_os = "macos")]
                    window.titlebar_double_click();
                    #[cfg(not(target_os = "macos"))]
                    window.zoom_window();
                } else if movable::claim_drag(ev.position, window, cx) {
                    this.drag_from = Some(ev.position);
                }
            }))
            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, window, _| {
                this.drag_move(ev, window);
            }))
            .on_mouse_up(MouseButton::Left, cx.listener(|this, _, _, _| {
                this.drag_from = None;
            }))
            .child(content)
            .children(toasts)
            .children(popups)
            .children(grips)
    }
}

fn native_place_key(key: &str) -> String {
    format!("native:{key}")
}

fn close_copies(copies: Vec<Copy>, runtime: Option<Rc<ShellRuntime>>, window: &mut Window, cx: &mut App) {
    let Some(runtime) = runtime else { return };
    let deadline = Instant::now() + Duration::from_millis(250);
    for copy in copies {
        if let Some(root) = copy.root {
            runtime.close(&root, deadline, window, cx).detach();
        }
    }
}

fn initial_bounds(spec: &Value, key: Option<&str>, main: &Window, cx: &App) -> (WindowBounds, Option<DisplayId>) {
    let viewport = main.viewport_size();
    let span = |k: &str, default: f32, full: Pixels| match spec.get(k).and_then(Value::as_f64) {
        Some(v) if v > 0.0 && v <= 1.0 => full * (v as f32),
        Some(v) if v > 1.0 => settings::z(v as f32),
        _ => settings::z(default),
    };
    let win_size = gpui::size(
        span("width", DEFAULT_WIDTH, viewport.width).max(px(MIN_WIDTH)),
        span("height", DEFAULT_HEIGHT, viewport.height).max(px(MIN_HEIGHT)),
    );
    let display = main.display(cx);
    let display_id = display.as_ref().map(|d| d.id());
    if !cfg!(target_os = "linux")
        && let Some(saved) = key.and_then(|k| movable::place_of(&native_place_key(k)))
        && let Some(d) = cx.displays().into_iter().find(|d| d.bounds().contains(&saved))
    {
        return (WindowBounds::Windowed(Bounds::new(saved, win_size)), Some(d.id()));
    }
    let bounds = Bounds::centered(display_id, win_size, cx);
    (WindowBounds::Windowed(bounds), display_id)
}

impl AppWindow {
    pub(super) fn is_native_open(&self, id_or_key: &str) -> bool {
        self.native_windows.contains_key(id_or_key)
            || self.native_windows.values().any(|w| w.key.as_deref() == Some(id_or_key))
    }

    pub(super) fn any_native_active(&self, cx: &mut Context<Self>) -> bool {
        self.native_windows.values().any(|w| {
            w.handle.update(cx, |_, win, _| win.is_window_active()).ok() == Some(true)
        })
    }

    pub(super) fn sync_native_active(&mut self, cx: &mut Context<Self>) {
        let active = self.any_native_active(cx);
        if active != self.native_active {
            self.native_active = active;
            cx.notify();
        }
    }

    pub(super) fn native_owns_slot(&self, slot: &str) -> bool {
        self.native_windows.values().any(|w| {
            w.slot == slot
                || w.popups.iter().any(|p| format!("overlay:{p}") == slot)
                || w.toasts.iter().any(|(t, _)| format!("overlay:{t}") == slot)
        })
    }

    pub(super) fn extend_native_visible(&self, mods_out: &mut Vec<(String, Instance)>) {
        for w in self.native_windows.values() {
            if let Some(c) = self.copies.get(&w.slot) {
                mods_out.push((w.slot.clone(), c.inst.clone()));
            }
            for p in &w.popups {
                let slot = format!("overlay:{p}");
                if let Some(c) = self.copies.get(&slot) {
                    mods_out.push((slot, c.inst.clone()));
                }
            }
            for (t, _) in &w.toasts {
                let slot = format!("overlay:{t}");
                if let Some(c) = self.copies.get(&slot) {
                    mods_out.push((slot, c.inst.clone()));
                }
            }
        }
    }

    pub(super) fn extend_native_owned(&self, out: &mut HashMap<String, Instance>) {
        for w in self.native_windows.values() {
            if let Some(c) = self.copies.get(&w.slot) {
                out.insert(w.slot.clone(), c.inst.clone());
            }
            for p in &w.popups {
                let slot = format!("overlay:{p}");
                if let Some(c) = self.copies.get(&slot) {
                    out.insert(slot, c.inst.clone());
                }
            }
            for (t, _) in &w.toasts {
                let slot = format!("overlay:{t}");
                if let Some(c) = self.copies.get(&slot) {
                    out.insert(slot, c.inst.clone());
                }
            }
        }
    }

    pub(super) fn activate_native(&self, id_or_key: &str, cx: &mut Context<Self>) -> bool {
        let Some(win) = self.native_windows.get(id_or_key)
            .or_else(|| self.native_windows.values().find(|w| w.key.as_deref() == Some(id_or_key)))
        else {
            return false;
        };
        let handle = win.handle;
        gpui::App::defer(&mut **cx, move |cx| {
            cx.activate(true);
            let _ = handle.update(cx, |_, w, _| w.activate_window());
        });
        true
    }

    pub(super) fn open_native_window(&mut self, id: String, spec: Value, window: &mut Window, cx: &mut Context<Self>) {
        let key = spec.get("key").and_then(Value::as_str).filter(|k| !k.is_empty()).map(str::to_owned);
        if let Some(k) = &key
            && self.activate_native(k, cx)
        {
            return;
        }
        if self.activate_native(&id, cx) {
            return;
        }

        let name = spec.get("mod").and_then(Value::as_str).unwrap_or_default().to_owned();
        let mut props = spec.get("props").cloned().unwrap_or_else(|| json!({}));
        if !props.is_object() {
            props = json!({});
        }
        props["overlay"] = json!(id);
        props["native"] = json!(true);

        let title = spec
            .get("title")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(crate::brand::NAME)
            .to_owned();
        #[cfg(target_os = "macos")]
        let traffic_y = spec.get("traffic_light_y").and_then(Value::as_f64).map_or(DEFAULT_TRAFFIC_LIGHT_Y, |v| v as f32);
        let (window_bounds, display_id) = initial_bounds(&spec, key.as_deref(), window, cx);
        let options = WindowOptions {
            window_bounds: Some(window_bounds),
            display_id,
            kind: WindowKind::Normal,
            titlebar: Some(TitlebarOptions {
                title: Some(title.into()),
                appears_transparent: cfg!(any(target_os = "macos", windows)),
                #[cfg(target_os = "macos")]
                traffic_light_position: Some(point(px(TRAFFIC_LIGHT_X), px(traffic_y))),
                #[cfg(not(target_os = "macos"))]
                traffic_light_position: None,
            }),
            app_owns_titlebar_drag: cfg!(target_os = "macos"),
            window_decorations: Some(WindowDecorations::Client),
            window_min_size: Some(gpui::size(px(MIN_WIDTH), px(MIN_HEIGHT))),
            is_movable: true,
            is_resizable: true,
            is_minimizable: true,
            app_id: Some(std::env::var("HERDR_APP_ID").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| crate::brand::COMMAND.into())),
            ..Default::default()
        };

        let slot = format!("overlay:{id}");
        let confirm_close = spec.get("confirm_close").and_then(Value::as_bool) == Some(true);
        let owner = cx.weak_entity();
        let (id_view, key_view, slot_view, name_view) = (id.clone(), key.clone(), slot.clone(), name.clone());
        let handle = match cx.open_window(options, move |child_win, child_cx| {
            child_cx.new(|cx| NativeView::new(id_view, key_view, slot_view, name_view, confirm_close, owner, child_win, cx))
        }) {
            Ok(handle) => handle,
            Err(e) => {
                tracing::warn!("could not open native window {id}: {e:#}");
                return;
            }
        };

        self.native_windows.insert(id.clone(), NativeWin {
            id: id.clone(),
            key,
            slot: slot.clone(),
            handle,
            popups: Vec::new(),
            toasts: Vec::new(),
        });

        let owner = cx.weak_entity();
        let inst = Instance { name, props };
        gpui::App::defer(&mut **cx, move |cx| {
            let _ = handle.update(cx, |view, child_win, child_cx| {
                if view.closed {
                    return;
                }
                view.focus.focus(child_win, child_cx);
                let loaded = owner.upgrade().and_then(|owner| {
                    owner.update(child_cx, |app, app_cx| {
                        if !app.native_windows.contains_key(&id) {
                            return None;
                        }
                        let copy = app.load(inst, child_win, app_cx);
                        let res = (copy.root.clone(), copy.error.clone());
                        app.copies.insert(slot.clone(), copy);
                        app.publish_shown_copies();
                        app_cx.notify();
                        Some(res)
                    })
                });
                if let Some((root, error)) = loaded {
                    view.attach(root, error, child_cx);
                }
            });
        });
    }

    pub(super) fn open_native_popup(&mut self, id: String, spec: Value, cx: &mut Context<Self>) -> bool {
        let mut active: Option<(String, WindowHandle<NativeView>, Point<Pixels>)> = None;
        for win in self.native_windows.values() {
            if let Ok(Some(ptr)) = win.handle.update(cx, |view, child_win, _| child_win.is_window_active().then_some(view.pointer)) {
                active = Some((win.id.clone(), win.handle, ptr));
                break;
            }
        }
        let Some((win_id, handle, fallback_ptr)) = active else {
            return false;
        };

        let name = spec.get("mod").and_then(Value::as_str).unwrap_or_default().to_owned();
        let mut props = spec.get("props").cloned().unwrap_or_else(|| json!({}));
        if !props.is_object() {
            props = json!({});
        }
        props["overlay"] = json!(id);
        let num = |k: &str, d: f32| spec.get(k).and_then(Value::as_f64).map_or(d, |v| v as f32);
        let width = num("width", 420.0);
        let height = num("height", 0.85);
        let at = match spec.get("at") {
            Some(v) if v.get("x").is_some() => point(px(num_in(v, "x")), px(num_in(v, "y"))),
            _ => fallback_ptr,
        };
        let top = (spec.get("at").and_then(Value::as_str) == Some("top")).then(|| num("offset", 0.0));
        let bare = spec.get("frame").and_then(Value::as_str) == Some("none");
        let slot = format!("overlay:{id}");

        if let Some(win) = self.native_windows.get_mut(&win_id) {
            win.popups.push(id.clone());
        }

        let owner = cx.weak_entity();
        let inst = Instance { name: name.clone(), props };
        gpui::App::defer(&mut **cx, move |cx| {
            let _ = handle.update(cx, |view, child_win, child_cx| {
                if view.closed {
                    return;
                }
                let focus = child_cx.focus_handle();
                focus.focus(child_win, child_cx);
                let loaded = owner.upgrade().and_then(|owner| {
                    owner.update(child_cx, |app, app_cx| {
                        let alive = app.native_windows.get(&win_id).is_some_and(|w| w.popups.iter().any(|p| p == &id));
                        if !alive {
                            return None;
                        }
                        let copy = app.load(inst, child_win, app_cx);
                        if let Some(root) = &copy.root {
                            root.update(app_cx, |r, cx| r.set_fit_content(true, cx));
                        }
                        let res = (copy.root.clone(), copy.error.clone());
                        app.copies.insert(slot.clone(), copy);
                        app.publish_shown_copies();
                        app_cx.notify();
                        Some(res)
                    })
                });
                if let Some((root, error)) = loaded {
                    view.popups.push(NativePopup {
                        id,
                        slot,
                        at,
                        width,
                        height,
                        top,
                        fit: true,
                        bare,
                        focus,
                        mod_name: name,
                        root,
                        error,
                    });
                    child_cx.notify();
                }
            });
        });
        true
    }

    pub(super) fn open_native_toast(&mut self, id: String, spec: Value, cx: &mut Context<Self>) -> bool {
        let mut active: Option<(String, WindowHandle<NativeView>)> = None;
        for win in self.native_windows.values() {
            if win.handle.update(cx, |_, child_win, _| child_win.is_window_active()).ok() == Some(true) {
                active = Some((win.id.clone(), win.handle));
                break;
            }
        }
        let Some((win_id, handle)) = active else {
            return false;
        };

        let name = self.toast_mod().to_owned();
        let mut props = spec.get("notification").cloned().unwrap_or(Value::Null);
        if !props.is_object() {
            props = json!({});
        }
        props["overlay"] = json!(id);
        let bundled_toast = name == "toast";
        let fit = bundled_toast && spec.get("height").and_then(Value::as_f64).is_none();
        if bundled_toast {
            props["fitHeight"] = json!(fit);
        }
        let height = if fit { 0.85 } else { spec.get("height").and_then(Value::as_f64).map_or(72.0, |v| v as f32) };
        let bare = spec.get("frame").and_then(Value::as_str) == Some("none");
        let timeout = props.get("timeout").and_then(Value::as_f64).unwrap_or(match props.get("level").and_then(Value::as_str) {
            Some("error" | "warning") => 8000.0,
            _ => 5000.0,
        });
        let expires = Instant::now() + Duration::from_millis(timeout as u64);
        let slot = format!("overlay:{id}");

        if let Some(win) = self.native_windows.get_mut(&win_id) {
            win.toasts.push((id.clone(), expires));
        }

        let owner = cx.weak_entity();
        let inst = Instance { name: name.clone(), props };
        gpui::App::defer(&mut **cx, move |cx| {
            let _ = handle.update(cx, |view, child_win, child_cx| {
                if view.closed {
                    return;
                }
                let loaded = owner.upgrade().and_then(|owner| {
                    owner.update(child_cx, |app, app_cx| {
                        let alive = app.native_windows.get(&win_id).is_some_and(|w| w.toasts.iter().any(|(t, _)| t == &id));
                        if !alive {
                            return None;
                        }
                        let copy = app.load(inst, child_win, app_cx);
                        if fit
                            && let Some(root) = &copy.root
                        {
                            root.update(app_cx, |r, cx| r.set_fit_content(true, cx));
                        }
                        let res = (copy.root.clone(), copy.error.clone());
                        app.copies.insert(slot.clone(), copy);
                        app.publish_shown_copies();
                        app_cx.notify();
                        Some(res)
                    })
                });
                if let Some((root, error)) = loaded {
                    view.toasts.push(NativeToast {
                        id,
                        slot,
                        width: 340.0,
                        height,
                        fit,
                        bare,
                        mod_name: name,
                        root,
                        error,
                    });
                    child_cx.notify();
                }
            });
        });
        true
    }

    pub(super) fn expire_native_toasts(&mut self, now: Instant, cx: &mut Context<Self>) {
        let expired: Vec<String> = self
            .native_windows
            .values()
            .flat_map(|w| w.toasts.iter().filter(|(_, exp)| *exp <= now).map(|(id, _)| id.clone()))
            .collect();
        for id in expired {
            self.close_native(&id, cx);
        }
    }

    pub(super) fn close_native(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        if let Some(win) = self.native_windows.remove(id) {
            let mut copies = Vec::new();
            if let Some(copy) = self.copies.remove(&win.slot) {
                copies.push(copy);
            }
            for popup_id in &win.popups {
                if let Some(copy) = self.copies.remove(&format!("overlay:{popup_id}")) {
                    copies.push(copy);
                }
            }
            for (toast_id, _) in &win.toasts {
                if let Some(copy) = self.copies.remove(&format!("overlay:{toast_id}")) {
                    copies.push(copy);
                }
            }
            self.native_active = self.any_native_active(cx);
            self.publish_shown_copies();
            cx.notify();
            let runtime = self.runtime.clone();
            let handle = win.handle;
            gpui::App::defer(&mut **cx, move |cx| {
                let _ = handle.update(cx, |view, child_win, child_cx| {
                    view.finish_close(copies, runtime, child_win, child_cx);
                });
            });
            return true;
        }
        let parent_popup = self.native_windows.values_mut().find_map(|w| {
            let idx = w.popups.iter().position(|p| p == id)?;
            w.popups.remove(idx);
            Some(w.handle)
        });
        if let Some(handle) = parent_popup {
            let copy = self.copies.remove(&format!("overlay:{id}"));
            self.publish_shown_copies();
            cx.notify();
            let runtime = self.runtime.clone();
            let popup_id = id.to_owned();
            gpui::App::defer(&mut **cx, move |cx| {
                let _ = handle.update(cx, |view, child_win, child_cx| {
                    view.remove_popup(&popup_id, child_cx);
                    close_copies(copy.into_iter().collect(), runtime, child_win, child_cx);
                });
            });
            return true;
        }
        let parent_toast = self.native_windows.values_mut().find_map(|w| {
            let idx = w.toasts.iter().position(|(t, _)| t == id)?;
            w.toasts.remove(idx);
            Some(w.handle)
        });
        if let Some(handle) = parent_toast {
            let copy = self.copies.remove(&format!("overlay:{id}"));
            self.publish_shown_copies();
            cx.notify();
            let runtime = self.runtime.clone();
            let toast_id = id.to_owned();
            gpui::App::defer(&mut **cx, move |cx| {
                let _ = handle.update(cx, |view, child_win, child_cx| {
                    view.remove_toast(&toast_id, child_cx);
                    close_copies(copy.into_iter().collect(), runtime, child_win, child_cx);
                });
            });
            return true;
        }
        false
    }

    pub(super) fn close_all_native(&mut self, cx: &mut Context<Self>) {
        let ids: Vec<String> = self.native_windows.keys().cloned().collect();
        for id in ids {
            self.close_native(&id, cx);
        }
    }

    fn detach_native(&mut self, id: &str, slots: &[String], cx: &mut Context<Self>) -> (Vec<Copy>, Option<Rc<ShellRuntime>>) {
        self.native_windows.remove(id);
        self.native_active = self.any_native_active(cx);
        let copies = slots.iter().filter_map(|s| self.copies.remove(s)).collect();
        self.publish_shown_copies();
        cx.notify();
        (copies, self.runtime.clone())
    }

    fn detach_native_popup(&mut self, win_id: &str, popup_id: &str, slot: &str, cx: &mut Context<Self>) -> (Vec<Copy>, Option<Rc<ShellRuntime>>) {
        if let Some(win) = self.native_windows.get_mut(win_id) {
            win.popups.retain(|p| p != popup_id);
        }
        let copies = self.copies.remove(slot).into_iter().collect();
        self.publish_shown_copies();
        cx.notify();
        (copies, self.runtime.clone())
    }

    pub(super) fn refresh_native_windows(&self, cx: &mut Context<Self>) {
        let handles: Vec<WindowHandle<NativeView>> = self.native_windows.values().map(|w| w.handle).collect();
        if handles.is_empty() {
            return;
        }
        gpui::App::defer(&mut **cx, move |cx| {
            for handle in handles {
                let _ = handle.update(cx, |_, w, cx| {
                    w.refresh();
                    cx.notify();
                });
            }
        });
    }

    pub(super) fn reload_native_copies(&mut self, edited: &BTreeSet<String>, loaded: &BTreeSet<u64>, cx: &mut Context<Self>) {
        let Some(runtime) = self.runtime.clone() else { return };
        let mut plan: Vec<(WindowHandle<NativeView>, Vec<(String, Entity<ShellRoot>)>)> = Vec::new();
        for win in self.native_windows.values() {
            let mut items = Vec::new();
            for slot in std::iter::once(win.slot.clone())
                .chain(win.popups.iter().map(|p| format!("overlay:{p}")))
                .chain(win.toasts.iter().map(|(t, _)| format!("overlay:{t}")))
            {
                if let Some(copy) = self.copies.get(&slot)
                    && edited.contains(&copy.inst.name)
                    && loaded.contains(&copy.id)
                    && let Some(root) = &copy.root
                {
                    items.push((slot, root.clone()));
                }
            }
            if !items.is_empty() {
                plan.push((win.handle, items));
            }
        }
        if plan.is_empty() {
            return;
        }
        let owner = cx.weak_entity();
        gpui::App::defer(&mut **cx, move |cx| {
            for (handle, items) in plan {
                let runtime = runtime.clone();
                let owner = owner.clone();
                let _ = handle.update(cx, |view, child_win, child_cx| {
                    for (slot, root) in items {
                        let error = runtime.reload_now(&root, child_win, child_cx).err().map(|e| format!("{e:#}"));
                        if let Some(e) = &error {
                            tracing::warn!("native mod reload failed: {e}");
                        }
                        if view.slot == slot {
                            view.error = error.clone();
                        } else if let Some(p) = view.popups.iter_mut().find(|p| p.slot == slot) {
                            p.error = error.clone();
                        } else if let Some(t) = view.toasts.iter_mut().find(|t| t.slot == slot) {
                            t.error = error.clone();
                        }
                        if let Some(owner) = owner.upgrade() {
                            owner.update(child_cx, |app, _| {
                                if let Some(copy) = app.copies.get_mut(&slot) {
                                    copy.error = error;
                                }
                            });
                        }
                    }
                    child_cx.notify();
                });
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::AppWindow;
    use serde_json::json;
    use std::time::{Duration, Instant};

    fn run_isolated(name: &str) {
        let home = crate::test_tmp().join(format!("herdr-native-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &format!("window::native::tests::{name}"), "--nocapture", "--test-threads=1"])
            .env("HERDR_APP_HOME", &home)
            .env("HERDR_TEST_WINDOW", name)
            .output()
            .unwrap();
        let _ = std::fs::remove_dir_all(&home);
        let log = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && log.contains("1 passed"), "{log}");
    }

    #[test]
    fn native_secondary_window_opens_dedups_routes_popups_and_closes() {
        run_isolated("native_secondary_window_lifecycle");
    }

    #[gpui::test]
    fn native_secondary_window_lifecycle(cx: &mut gpui::TestAppContext) {
        if std::env::var("HERDR_TEST_WINDOW").as_deref() != Ok("native_secondary_window_lifecycle") {
            return;
        }
        let main_js = r#"
import { View, div } from "gpui-kit";
import { props, shared, setShared } from "herdr";
export default class NativeTest extends View {
  init() {
    const p = props() ?? {};
    setShared("opened", [...(shared("opened") ?? []), { overlay: p.overlay, native: Boolean(p.native), tag: p.tag ?? "" }]);
  }
  close() {
    const p = props() ?? {};
    setShared("closed", [...(shared("closed") ?? []), p.overlay]);
  }
  render() { return div().child("ok"); }
}
"#;
        let home = crate::mods::app_dir();
        crate::mods::write_workspace().unwrap();
        let folder = home.join("mods/nativetest");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("mod.json"), r#"{ "place": "none" }"#).unwrap();
        std::fs::write(folder.join("main.js"), main_js).unwrap();
        std::fs::create_dir_all(home.join("layouts")).unwrap();
        let layout = json!({ "id": "root", "type": "block", "content": { "mod": "nativetest", "props": { "tag": "main" } } });
        std::fs::write(home.join("layouts/test.json"), layout.to_string()).unwrap();
        cx.update(crate::mods::init);
        let requests = crate::mods::install_policy();
        crate::mods::set_shared("layout".into(), json!("test"));
        crate::mods::set_shared("frame.welcomed".into(), json!("test"));
        let (view, cx) = cx.add_window_view(|window, cx| {
            AppWindow::with_file_events(crate::hc::offline(), requests, Some(crate::files::FileEvents::for_test(home.clone())), window, cx)
        });
        cx.run_until_parked();

        // 1. Open a native secondary window: separate OS window, not in main overlays.
        cx.update(|window, cx| {
            view.update(cx, |this, cx| {
                this.open_overlay(
                    "win-1".into(),
                    json!({ "mod": "nativetest", "kind": "window", "native": true, "key": "tendr-test", "title": "Slurm", "width": 720, "height": 500, "props": { "tag": "win" } }),
                    window,
                    cx,
                );
            });
        });
        cx.run_until_parked();

        let (in_overlays, in_native, has_copy, handle) = cx.update(|_, cx| {
            let app = view.read(cx);
            (
                app.overlays.iter().any(|o| o.id == "win-1"),
                app.is_native_open("tendr-test"),
                app.copies.contains_key("overlay:win-1"),
                app.native_windows.get("win-1").map(|w| w.handle),
            )
        });
        assert!(!in_overlays, "native window must not live inside main overlays");
        assert!(in_native, "native window tracked by key");
        assert!(has_copy, "native window copy loaded into copies");
        let handle = handle.expect("native window handle exists");
        let opened = crate::mods::shared("opened").unwrap_or(json!([]));
        assert!(opened.as_array().unwrap().iter().any(|e| e["overlay"] == "win-1" && e["native"] == true), "mod saw native: true: {opened}");

        // 2. Opening the same key again activates instead of duplicating.
        cx.update(|window, cx| {
            view.update(cx, |this, cx| {
                this.open_overlay(
                    "win-2".into(),
                    json!({ "mod": "nativetest", "kind": "window", "native": true, "key": "tendr-test", "title": "Slurm", "width": 720, "height": 500, "props": { "tag": "dup" } }),
                    window,
                    cx,
                );
            });
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            let app = view.read(cx);
            assert_eq!(app.native_windows.len(), 1, "same key does not open a second OS window");
            assert!(!app.copies.contains_key("overlay:win-2"));
        });

        // 3. Activate native window and verify native_active + popup + toast routing.
        cx.update(|window, cx| {
            let _ = handle.update(cx, |_, w, _| w.activate_window());
            view.update(cx, |this, cx| {
                this.sync_native_active(cx);
                assert!(this.native_active, "native_active tracks active native window");
                assert_eq!(this.window_json(window)["active"], json!(true), "window().active stays true while native window is focused");
            });
        });
        cx.update(|window, cx| {
            view.update(cx, |this, cx| {
                this.open_overlay(
                    "pop-1".into(),
                    json!({ "mod": "nativetest", "kind": "popup", "width": 180, "height": 80, "at": { "x": 40, "y": 40 }, "props": { "tag": "menu" } }),
                    window,
                    cx,
                );
                this.open_overlay(
                    "toast-1".into(),
                    json!({ "kind": "toast", "notification": { "title": "Copied", "body": "/tmp/a", "level": "info", "timeout": 1000 } }),
                    window,
                    cx,
                );
            });
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            let app = view.read(cx);
            assert!(!app.overlays.iter().any(|o| o.id == "pop-1"), "popup routed to active native window");
            assert!(app.native_windows.get("win-1").unwrap().popups.contains(&"pop-1".to_owned()));
            assert!(app.copies.contains_key("overlay:pop-1"));
            assert!(!app.overlays.iter().any(|o| o.id == "toast-1"), "toast routed to active native window");
            assert!(app.native_windows.get("win-1").unwrap().toasts.iter().any(|(id, _)| id == "toast-1"));
            assert!(app.copies.contains_key("overlay:toast-1"));
        });

        // 4. Close the popup and expire the toast cleanly.
        cx.update(|window, cx| {
            view.update(cx, |this, cx| {
                this.close_overlay("pop-1", window, cx);
                this.expire_native_toasts(Instant::now() + Duration::from_secs(10), cx);
            });
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            let app = view.read(cx);
            assert!(app.native_windows.get("win-1").unwrap().popups.is_empty());
            assert!(!app.copies.contains_key("overlay:pop-1"));
            assert!(app.native_windows.get("win-1").unwrap().toasts.is_empty());
            assert!(!app.copies.contains_key("overlay:toast-1"));
        });

        // 5. Close the native window and verify cleanup + JS close() hook ran.
        cx.update(|window, cx| {
            view.update(cx, |this, cx| this.close_overlay("win-1", window, cx));
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            let app = view.read(cx);
            assert!(app.native_windows.is_empty());
            assert!(!app.copies.contains_key("overlay:win-1"));
        });
        let closed = crate::mods::shared("closed").unwrap_or(json!([]));
        assert!(closed.as_array().unwrap().iter().any(|v| v == "win-1"), "mod close() hook ran on native window close: {closed}");

        // 6. confirm_close: true delegates close request to mod instead of closing immediately.
        cx.update(|window, cx| {
            view.update(cx, |this, cx| {
                this.open_overlay(
                    "guarded-1".into(),
                    json!({ "mod": "nativetest", "kind": "window", "native": true, "confirm_close": true, "key": "tendr-guard", "title": "Preview", "width": 720, "height": 500 }),
                    window,
                    cx,
                );
            });
        });
        cx.run_until_parked();
        let guarded = cx.update(|_, cx| view.read(cx).native_windows.get("guarded-1").unwrap().handle);
        cx.update(|_, cx| {
            let _ = guarded.update(cx, |v, w, cx| v.request_close(w, cx));
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            assert!(view.read(cx).is_native_open("tendr-guard"), "confirm_close keeps window open until mod calls closeOverlay");
        });
        cx.update(|window, cx| {
            view.update(cx, |this, cx| this.close_overlay("guarded-1", window, cx));
        });
        cx.run_until_parked();
        cx.update(|_, cx| {
            assert!(view.read(cx).native_windows.is_empty());
        });
    }
}
