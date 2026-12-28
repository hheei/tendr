//! The 3D view mods can show: `import { Scene3D, Scene3DState } from "gpui-component"`. A mod gives balls,
//! rods and lines; drawing them, and turning, moving and zooming, is all done here.
//!
//! It is drawn on GPUI's own device through `Window::paint_custom` (`vendor/`, marked TENDR), by
//! `scene3d/wgpu.rs` on Linux and `scene3d/metal.rs` on macOS, with one shader. Windows shows nothing.

use bytemuck::{Pod, Zeroable};
use gpui::{prelude::*, *};
use herdr_shell::{
    ArgumentDescriptor, ArgumentSchema, COMPONENT_REGISTRY_API_VERSION, ComponentArgument, ComponentCallback, ComponentDataValue as Data,
    ComponentDescriptor, ComponentMaterializer, ComponentPayload, ComponentRegistry, ConstructorDescriptor, FrozenComponentRegistry,
    MaterializeRequest, MethodDescriptor, StateDescriptor, StateMethodDescriptor,
};
use std::{rc::Rc, sync::Arc};

#[cfg(target_os = "macos")]
#[path = "scene3d/metal.rs"]
mod gpu;
#[cfg(target_os = "linux")]
#[path = "scene3d/wgpu.rs"]
mod gpu;
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod gpu {
    #[derive(Default)]
    pub struct Gpu;
    pub fn pass(_: &std::rc::Rc<Gpu>, _: super::Frame) -> std::rc::Rc<dyn std::any::Any> {
        std::rc::Rc::new(())
    }
}

type Vec3 = [f32; 3];
/// Which way in the scene is right, up, and towards the viewer. Right is always level: z never leans.
type Axes = [Vec3; 3];

const VIEWS: [(&str, Axes); 6] = [
    ("top", [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]),
    ("bottom", [[-1., 0., 0.], [0., 1., 0.], [0., 0., -1.]]),
    ("front", [[1., 0., 0.], [0., 0., 1.], [0., -1., 0.]]),
    ("back", [[-1., 0., 0.], [0., 0., 1.], [0., 1., 0.]]),
    ("left", [[0., -1., 0.], [0., 0., 1.], [-1., 0., 0.]]),
    ("right", [[0., 1., 0.], [0., 0., 1.], [1., 0., 0.]]),
];

const AXES: [(&str, u32); 3] = [("x", 0xef4444), ("y", 0x22b455), ("z", 0x3b82f6)];

fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn minus(a: Vec3, b: Vec3) -> Vec3 {
    std::array::from_fn(|i| a[i] - b[i])
}

/// Turns around z by `dx` and tips towards the viewer by `dy`, in radians, up to straight above or below.
fn turned([right, up, out]: Axes, dx: f32, dy: f32) -> Axes {
    use std::f32::consts::FRAC_PI_2;
    let (s, c) = (right[1].atan2(right[0]) - dx).sin_cos();
    let (sa, ca) = (out[2].atan2(up[2]) + dy).clamp(-FRAC_PI_2, FRAC_PI_2).sin_cos();
    [[c, s, 0.], [-s * sa, c * sa, ca], [s * ca, -c * ca, sa]]
}

// These three are laid out as in scene.wgsl.
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
#[repr(C)]
struct Ball {
    at: Vec3,
    radius: f32,
    color: [f32; 4],
}

#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
#[repr(C)]
struct Rod {
    from: Vec3,
    radius: f32,
    to: Vec3,
    /// A plain line this many pixels thick, 0 for a round rod.
    pixels: f32,
    color: [f32; 4],
}

#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
#[repr(C)]
struct View {
    right: [f32; 4],
    up: [f32; 4],
    out: [f32; 4],
    center: [f32; 4],
    depth_center: [f32; 4],
    half_size: [f32; 2],
    moved: [f32; 2],
    pixel: [f32; 4],
}

#[derive(Debug, Default)]
struct Shape {
    balls: Vec<Ball>,
    rods: Vec<Rod>,
    /// Everything lies within `reach` of `center`.
    center: Vec3,
    reach: f32,
}

/// One picture. Equal ones need not be drawn again.
#[derive(Clone, Debug)]
struct Frame {
    shape: Rc<Shape>,
    view: View,
}

impl PartialEq for Frame {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.shape, &other.shape) && self.view == other.view
    }
}

struct Drag {
    at: Point<Pixels>,
    moves: bool,
    /// A hand is never quite still, and a click should not turn anything.
    still: bool,
}

struct Scene {
    shape: Rc<Shape>,
    gpu: Rc<gpu::Gpu>,
    /// Where the first shape was: later ones do not move the camera, or a trajectory would jump about.
    home: Option<(Vec3, f32)>,
    axes: Axes,
    zoom: f32,
    /// Where the center is, from the middle of the picture.
    moved: Point<f32>,
    /// What everything turns around, if not the middle.
    pivot: Option<Vec3>,
    /// Kept free below, for something of the mod's.
    below: f32,
    bounds: Bounds<Pixels>,
    drag: Option<Drag>,
    on_view: Option<ComponentCallback>,
}

impl Scene {
    fn new() -> Self {
        Self {
            shape: Default::default(),
            gpu: Default::default(),
            home: None,
            axes: Self::start(),
            zoom: 1.,
            moved: Default::default(),
            pivot: None,
            below: 0.,
            bounds: Default::default(),
            drag: None,
            on_view: None,
        }
    }

    fn start() -> Axes {
        turned(VIEWS[2].1, 0.5, 0.3)
    }

    fn center(&self) -> Vec3 {
        self.pivot.or(self.home.map(|home| home.0)).unwrap_or_default()
    }

    /// Pixels for one of the scene's units.
    fn scale(&self) -> f32 {
        let (width, height) = (self.bounds.size.width.as_f32(), self.bounds.size.height.as_f32() - self.below);
        0.47 * width.min(height).max(1.) / self.home.map_or(1., |home| home.1) * self.zoom
    }

    /// Where the center goes, from the top left.
    fn middle(&self) -> Point<f32> {
        let size = self.bounds.size;
        point(size.width.as_f32() / 2. + self.moved.x, (size.height.as_f32() - self.below) / 2. + self.moved.y)
    }

    fn frame(&self) -> Frame {
        let long = |v: Vec3, w| [v[0], v[1], v[2], w];
        let (scale, size, middle) = (self.scale(), self.bounds.size.map(|v| v.as_f32().max(1.)), self.middle());
        let view = View {
            right: long(self.axes[0], 0.),
            up: long(self.axes[1], 0.),
            out: long(self.axes[2], 0.),
            center: long(self.center(), self.shape.reach.max(1e-3)),
            depth_center: long(self.shape.center, 0.),
            half_size: [size.width / 2. / scale, size.height / 2. / scale],
            moved: [2. * middle.x / size.width - 1., 1. - 2. * middle.y / size.height],
            pixel: [1. / scale; 4],
        };
        Frame { shape: self.shape.clone(), view }
    }

    fn name(&self) -> Option<&'static str> {
        VIEWS.iter().find(|(_, axes)| *axes == self.axes).map(|(name, _)| *name)
    }

    /// Turns by as much as a drag of `by` pixels does.
    fn turn(&mut self, by: Point<f32>, window: &mut Window, cx: &mut Context<Self>) {
        let named = self.name().is_some();
        self.axes = turned(self.axes, by.x * 0.01, by.y * 0.01);
        self.tell_view(named, window, cx);
        cx.notify();
    }

    fn tell_view(&self, named: bool, window: &mut Window, cx: &mut Context<Self>) {
        if named && self.name().is_none() && let Some(tell) = self.on_view.clone() {
            window.defer(cx, move |window, cx| tell.invoke_and_report_with("scene3d", &[], window, cx));
        }
    }

    fn look(&mut self, name: &str) -> anyhow::Result<()> {
        self.axes = match VIEWS.iter().find(|(known, _)| *known == name) {
            Some((_, axes)) => *axes,
            None if name == "start" => {
                self.pivot = None;
                Self::start()
            }
            None => anyhow::bail!("no view is called {name}"),
        };
        (self.zoom, self.moved) = (1., Default::default());
        Ok(())
    }

    /// The middle of the picture stays where it is.
    fn zoom_by(&mut self, factor: f32, cx: &mut Context<Self>) {
        let next = (self.zoom * factor).clamp(0.2, 40.);
        self.moved = self.moved.map(|v| v * next / self.zoom);
        self.zoom = next;
        cx.notify();
    }

    /// The ball at this place in the window becomes what everything turns around, or the middle again
    /// where there is none. Nothing moves on the screen.
    fn turn_around(&mut self, at: Point<Pixels>) {
        let (scale, middle, from) = (self.scale(), self.middle(), self.center());
        let x = ((at.x - self.bounds.left()).as_f32() - middle.x) / scale;
        let y = (middle.y - (at.y - self.bounds.top()).as_f32()) / scale;
        let hit = self.shape.balls.iter().filter_map(|ball| {
            let v = minus(ball.at, from);
            let (dx, dy) = (x - dot(v, self.axes[0]), y - dot(v, self.axes[1]));
            let left = ball.radius * ball.radius - dx * dx - dy * dy;
            (left >= 0.).then(|| (dot(v, self.axes[2]) + left.sqrt(), ball.at))
        });
        self.pivot = hit.max_by(|a, b| a.0.total_cmp(&b.0)).map(|(_, at)| at);
        let by = minus(self.center(), from);
        self.moved.x += scale * dot(by, self.axes[0]);
        self.moved.y -= scale * dot(by, self.axes[1]);
    }

    fn drag_to(&mut self, event: &MouseMoveEvent, window: &mut Window, cx: &mut Context<Self>) {
        let Some(drag) = &mut self.drag else { return };
        if event.pressed_button.is_none() { // let go outside the window
            self.drag = None;
            return;
        }
        let by = (event.position - drag.at).map(|v| v.as_f32());
        if drag.still && by.x.hypot(by.y) < 5. {
            return;
        }
        (drag.at, drag.still) = (event.position, false);
        if drag.moves {
            self.moved = self.moved + by;
            cx.notify();
        } else {
            self.turn(by, window, cx);
        }
    }

    fn grab(&mut self, event: &MouseDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        let moves = event.button != MouseButton::Left || event.modifiers.shift;
        if event.click_count == 2 && !moves {
            self.turn_around(event.position);
        }
        self.drag = Some(Drag { at: event.position, moves, still: true });
        cx.notify();
    }
}

/// Which way x, y and z point, in a corner.
fn tripod(axes: Axes) -> Div {
    const MIDDLE: f32 = 38.;
    let mut arms: [(usize, Point<f32>); 3] = std::array::from_fn(|i| (i, point(axes[0][i], -axes[1][i])));
    arms.sort_by(|a, b| axes[2][a.0].total_cmp(&axes[2][b.0]));
    let end = |v: Point<f32>| v.map(|v| px(MIDDLE + 25. * v));
    // One that points at the viewer has no arm to see.
    let long = |v: Point<f32>| v.x.hypot(v.y);
    let names = arms.map(|(i, tip)| {
        // Past the tip, or between the backs of the others.
        let to = if long(tip) > 0.12 { tip } else { arms.iter().filter(|arm| arm.0 != i).fold(point(0., 0.), |sum, arm| sum - arm.1) };
        let at = end(to * ((long(tip).max(0.12) + 0.32) / long(to).max(1e-6)));
        let (name, color) = AXES[i];
        div().absolute().left(at.x - px(7.)).top(at.y - px(8.)).w(px(14.)).h(px(16.)).flex().items_center().justify_center()
            .text_size(px(11.)).font_weight(FontWeight::SEMIBOLD).text_color(rgb(color)).child(name)
    });
    let arrows = canvas(|_, _, _| (), move |bounds, _, window, _| {
        for (i, tip) in arms.into_iter().filter(|arm| long(arm.1) > 0.12) {
            let along = tip * (1. / long(tip));
            let (neck, across) = (along * (long(tip) - 0.3).max(0.), point(-along.y, along.x) * 0.13);
            let mut line = PathBuilder::stroke(px(2.));
            line.move_to(bounds.origin + end(point(0., 0.)));
            line.line_to(bounds.origin + end(neck));
            let mut head = PathBuilder::fill();
            head.add_polygon(&[tip, neck + across, neck - across].map(|v| bounds.origin + end(v)), true);
            for path in [line.build(), head.build()].into_iter().flatten() {
                window.paint_path(path, rgb(AXES[i].1));
            }
        }
    });
    div().absolute().size(px(2. * MIDDLE)).child(arrows.size_full()).children(names)
}

impl Render for Scene {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let scene = cx.entity();
        let line = window.line_height();
        let picture = canvas(
            {
                let scene = scene.clone();
                move |bounds, _, cx| scene.update(cx, |scene, _| scene.bounds = bounds)
            },
            move |bounds, _, window, cx| {
                let this = scene.read(cx);
                window.paint_custom(bounds, gpu::pass(&this.gpu, this.frame()));
                if this.drag.is_none() {
                    return;
                }
                // Also what happens outside of it.
                let moving = scene.clone();
                window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture {
                        moving.update(cx, |scene, cx| scene.drag_to(event, window, cx));
                    }
                });
                window.on_mouse_event(move |_: &MouseUpEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        scene.update(cx, |scene, _| scene.drag = None);
                    }
                });
            },
        );
        let middle = self.middle();
        div()
            .id("scene3d")
            .relative()
            .size_full()
            .overflow_hidden()
            .child(picture.absolute().size_full())
            .on_mouse_down(MouseButton::Left, cx.listener(Self::grab))
            .on_mouse_down(MouseButton::Right, cx.listener(Self::grab))
            .on_mouse_down(MouseButton::Middle, cx.listener(Self::grab))
            .on_scroll(cx.listener(move |scene, event: &ScrollEvent, _, cx| {
                cx.stop_propagation();
                scene.zoom_by((event.delta.pixel_delta(line).y.as_f32() * 0.004).exp(), cx);
            }))
            .on_pinch(cx.listener(|scene, event: &PinchEvent, _, cx| {
                cx.stop_propagation();
                scene.zoom_by(1. + event.delta, cx);
            }))
            // Beside what is below, or above it where there is no room.
            .child(tripod(self.axes).left(px(6.)).bottom(px(if self.bounds.size.width < px(660.) { self.below + 6. } else { 6. })))
            .when(self.pivot.is_some(), |el| {
                el.child(div().absolute().left(px(middle.x - 5.)).top(px(middle.y - 5.)).size(px(10.)).rounded_full().border_2().border_color(rgb(0x3b82f6)).bg(white()))
            })
    }
}

/// `{ balls: { at, radius, color }, rods: { ends, radius, color }, lines: { ends, color }, below }`: all but
/// `below` are Float32Arrays; places have three numbers, ends two places, and colors are 0xRRGGBB.
fn shape(data: &Data) -> anyhow::Result<Shape> {
    let floats = |part: &str, name: &str, count: usize| -> anyhow::Result<&[f32]> {
        match field(data, part).and_then(|part| field(part, name)) {
            Some(Data::Floats(values)) if values.len() == count && values.iter().all(|v| v.is_finite()) => Ok(values),
            _ => anyhow::bail!("{part}.{name} should be a Float32Array of {count} numbers"),
        }
    };
    let count = |part: &str, name: &str, each: usize| match field(data, part).and_then(|part| field(part, name)) {
        Some(Data::Floats(values)) => values.len() / each,
        _ => 0,
    };
    let color = |v: f32| {
        let v = v as u32;
        [(v >> 16 & 255) as f32 / 255., (v >> 8 & 255) as f32 / 255., (v & 255) as f32 / 255., 1.]
    };
    let mut shape = Shape::default();
    let n = count("balls", "at", 3);
    if n > 0 {
        let (at, radius, colors) = (floats("balls", "at", 3 * n)?, floats("balls", "radius", n)?, floats("balls", "color", n)?);
        shape.balls = (0..n).map(|i| Ball { at: [at[3 * i], at[3 * i + 1], at[3 * i + 2]], radius: radius[i], color: color(colors[i]) }).collect();
    }
    for part in ["rods", "lines"] {
        let n = count(part, "ends", 6);
        if n == 0 {
            continue;
        }
        let (ends, colors) = (floats(part, "ends", 6 * n)?, floats(part, "color", n)?);
        let radius = if part == "rods" { Some(floats(part, "radius", n)?) } else { None };
        shape.rods.extend((0..n).map(|i| Rod {
            from: [ends[6 * i], ends[6 * i + 1], ends[6 * i + 2]],
            radius: radius.map_or(0., |radius| radius[i]),
            to: [ends[6 * i + 3], ends[6 * i + 4], ends[6 * i + 5]],
            pixels: if radius.is_some() { 0. } else { 1. },
            color: color(colors[i]),
        }));
    }
    let points = || shape.balls.iter().map(|ball| (ball.at, ball.radius)).chain(shape.rods.iter().flat_map(|rod| [(rod.from, rod.radius), (rod.to, rod.radius)]));
    if points().next().is_some() {
        let (mut low, mut high) = ([f32::MAX; 3], [f32::MIN; 3]);
        for (at, _) in points() {
            low = std::array::from_fn(|i| low[i].min(at[i]));
            high = std::array::from_fn(|i| high[i].max(at[i]));
        }
        let center = std::array::from_fn(|i| (low[i] + high[i]) / 2.);
        let reach = points().map(|(at, radius)| dot(minus(at, center), minus(at, center)).sqrt() + radius).fold(0., f32::max);
        (shape.center, shape.reach) = (center, reach);
    }
    Ok(shape)
}

fn field<'a>(data: &'a Data, name: &str) -> Option<&'a Data> {
    match data {
        Data::Object(fields) => fields.iter().find(|(key, _)| key == name).map(|(_, value)| value),
        _ => None,
    }
}

type State = Entity<Scene>;

/// What the scripts get.
pub fn components() -> FrozenComponentRegistry {
    let state = StateDescriptor::new("Scene3DState", "Scene3DState", vec![], |_, _, cx| Ok(Box::new(cx.new(|_| Scene::new()))))
        .with_documentation("What a Scene3D shows, and from where. Call `release` when it is no longer needed.")
        .with_methods(vec![
            StateMethodDescriptor::new::<State>(
                "set",
                "(scene: { balls?: { at: Float32Array; radius: Float32Array; color: Float32Array }; rods?: { ends: Float32Array; radius: Float32Array; color: Float32Array }; lines?: { ends: Float32Array; color: Float32Array }; below?: number }): void",
                |state, args, _, cx| {
                    let data = args.first().unwrap_or(&Data::Null);
                    let shape = Rc::new(shape(data)?);
                    state.update(cx, |scene, cx| {
                        if shape.reach > 0. {
                            scene.home.get_or_insert((shape.center, shape.reach));
                        }
                        scene.shape = shape;
                        scene.below = if let Some(Data::Number(below)) = field(data, "below") { *below as f32 } else { 0. };
                        cx.notify();
                    });
                    Ok(Data::Null)
                },
            ),
            StateMethodDescriptor::new::<State>("look", "(from: \"start\" | \"top\" | \"bottom\" | \"front\" | \"back\" | \"left\" | \"right\"): void", |state, args, _, cx| {
                let Some(Data::String(name)) = args.first() else { anyhow::bail!("look takes the name of a view") };
                state.update(cx, |scene, cx| {
                    cx.notify();
                    scene.look(name)
                })?;
                Ok(Data::Null)
            }),
            StateMethodDescriptor::new::<State>("turn", "(right: number, down: number): void", |state, args, window, cx| {
                let [Data::Number(x), Data::Number(y)] = args else { anyhow::bail!("turn takes two numbers of pixels") };
                state.update(cx, |scene, cx| scene.turn(point(*x as f32, *y as f32), window, cx));
                Ok(Data::Null)
            }),
            StateMethodDescriptor::new::<State>("view", "(): string | null", |state, _, _, cx| {
                Ok(state.read(cx).name().map_or(Data::Null, |name| Data::String(name.into())))
            })
            .with_readonly(true),
            StateMethodDescriptor::new::<State>("release", "(): void", |state, _, _, cx| {
                state.update(cx, |scene, _| *scene = Scene::new());
                Ok(Data::Null)
            }),
        ]);
    let element = ComponentDescriptor::new("Scene3D", Arc::new(Element))
        .with_documentation("Balls, rods and lines to turn by dragging, move with Shift or the right button, and zoom with the wheel or a pinch. A double click on a ball makes it the one everything turns around.")
        .with_constructors(vec![ConstructorDescriptor::new("Scene3D", vec![ArgumentDescriptor::new("state", ArgumentSchema::Entity("Scene3DState"))], |args| Ok(ComponentPayload::new(args[0].clone())))])
        .with_methods(vec![
            MethodDescriptor::new("on_leave_view", vec![ArgumentDescriptor::new("listener", ArgumentSchema::Callback("(cx: Context) => void"))], |args| Ok(ComponentPayload::new(args[0].clone())))
                .with_documentation("Called when it is turned away from a view that has a name."),
        ]);
    let mut registry = ComponentRegistry::new(COMPONENT_REGISTRY_API_VERSION, "gpui-component").expect("scene3d");
    registry.register_state(state).expect("Scene3DState");
    registry.register(element).expect("Scene3D");
    registry.freeze().expect("scene3d")
}

struct Element;

impl ComponentMaterializer for Element {
    fn materialize(&self, mut request: MaterializeRequest<'_>) -> anyhow::Result<AnyElement> {
        let argument = request.payload().downcast_ref::<ComponentArgument>().ok_or_else(|| anyhow::anyhow!("Scene3D takes a Scene3DState"))?.clone();
        let state = request.with_state::<State, _>(&argument, Clone::clone)?;
        let listener = request.methods().last().and_then(|method| method.payload().downcast_ref::<ComponentArgument>()).cloned();
        let listener = listener.map(|argument| request.resolve_callback(&argument)).transpose()?;
        request.with_window_app(|_, cx| {
            state.update(cx, |scene, _| scene.on_view = listener);
            Ok(())
        })?;
        request.finish(div().child(state))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::prelude::v1::test; // not GPUI's

    #[test]
    fn turning_never_leans() {
        let mut axes = Scene::start();
        for i in 0..1000 {
            axes = turned(axes, 0.03, if i % 300 < 150 { -0.02 } else { 0.03 });
            assert!(axes[0][2] == 0. && axes[1][2] >= -1e-6, "z leans or turned over: {axes:?}");
        }
        for axes in VIEWS.map(|view| view.1).into_iter().chain([axes]) {
            let [a, b, c] = axes;
            let across = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            assert!((dot(a, a) - 1.).abs() < 1e-5 && dot(a, b).abs() < 1e-5 && dot(minus(across, c), minus(across, c)) < 1e-9, "mirrored or stretched: {axes:?}");
            let same = turned(axes, 0., 0.);
            assert!((0..3).all(|i| dot(minus(same[i], axes[i]), minus(same[i], axes[i])) < 1e-9), "a turn begins where the view is");
        }
    }

    #[test]
    fn a_double_click_takes_the_nearest_ball_and_moves_nothing() {
        let floats = |values: &[f32]| Data::Floats(values.to_vec());
        let balls = |at: &[f32]| Data::Object(vec![("balls".into(), Data::Object(vec![
            ("at".into(), floats(at)), ("radius".into(), floats(&[1., 1.])), ("color".into(), floats(&[0., 0xff8000 as f32])),
        ]))]);
        assert!(shape(&balls(&[0.; 5])).is_err() && shape(&balls(&[f32::NAN; 6])).is_err());
        let mut scene = Scene::new();
        scene.shape = Rc::new(shape(&balls(&[0., 0., 0., 0., 0., 4.])).unwrap());
        assert_eq!((scene.shape.center, scene.shape.reach, scene.shape.balls[1].color[0]), ([0., 0., 2.], 3., 1.));
        scene.home = Some((scene.shape.center, scene.shape.reach));
        scene.bounds = Bounds::new(point(px(50.), px(20.)), size(px(400.), px(300.)));
        let place = |scene: &Scene, at: Vec3| {
            let (v, middle, scale) = (minus(at, scene.center()), scene.middle(), scene.scale());
            point(px(50. + middle.x + scale * dot(v, scene.axes[0])), px(20. + middle.y - scale * dot(v, scene.axes[1])))
        };
        for (view, nearest) in [("top", [0., 0., 4.]), ("bottom", [0., 0., 0.])] {
            scene.look(view).unwrap();
            let before = place(&scene, [1., 2., 3.]);
            scene.turn_around(place(&scene, [0.5, 0., 0.]));
            assert_eq!(scene.pivot, Some(nearest), "from the {view}");
            let after = place(&scene, [1., 2., 3.]);
            assert!((after - before).x.as_f32().abs() + (after - before).y.as_f32().abs() < 1e-2);
        }
        scene.turn_around(point(px(51.), px(21.)));
        assert_eq!(scene.pivot, None, "beside them: the middle again");
    }
}
