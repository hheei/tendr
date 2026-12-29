//! What makes this build Tendr instead of Herdr. Everything else keeps Herdr's names, so
//! upstream's changes merge.

pub const NAME: &str = "Tendr";
pub const APP_ID: &str = "io.github.hheei.tendr";
/// The command, the folder under ~/.config and the Linux window class.
pub const COMMAND: &str = "tendr";
/// The layout a new home opens with.
pub const LAYOUT: &str = "tendr";
pub const RELEASES: &str = "https://github.com/hheei/tendr/releases";

include!(concat!(env!("OUT_DIR"), "/tendr_themes.rs"));

/// Writes the themes in `themes/` that are missing; a person's own changes to one stay.
/// Not in Herdr's window tests: Settings works out every theme's colors while it draws, and an
/// unoptimized build doesn't finish that within a mod's 50 ms.
pub fn install_themes() {
    if cfg!(test) {
        return;
    }
    let dir = crate::mods::app_dir().join("themes");
    for (file, bytes) in THEMES {
        let path = dir.join(file);
        if !path.exists() {
            let _ = crate::persist::write_atomic(&path, bytes);
        }
    }
}

/// A theme color with an opacity, `"canvas@60"`: a layout tints the glass behind the window with it.
pub fn layout_color(name: &str) -> Option<gpui::Hsla> {
    let (name, percent) = name.split_once('@')?;
    let percent: f32 = percent.parse().ok().filter(|p| (0. ..=100.).contains(p))?;
    Some(crate::settings::try_color(name)?.opacity(percent / 100.))
}

/// Whether the window lets the system's glass through: its layout tints it with an opacity.
/// Only macOS has glass.
pub fn glass(root: &crate::layout::Node) -> bool {
    cfg!(target_os = "macos") && matches!(&root.background, Some(crate::layout::Background::Color(color)) if layout_color(color).is_some_and(|color| color.a < 1.))
}

/// What everything that floats has around it. Menus, dialogs and the palette have the corners of
/// the panes, windows rounder ones; on the edge is a faint light line, with a hairline and a shadow
/// around it.
pub fn popup<E: gpui::Styled>(el: E, window: bool) -> E {
    use crate::settings::{color, z};
    let shadow = |y, blur, spread, alpha| {
        gpui::BoxShadow::new(gpui::px(0.), gpui::px(y), gpui::black().opacity(alpha)).blur_radius(gpui::px(blur)).spread_radius(gpui::px(spread))
    };
    el.bg(color("popover")).border_1().border_color(color("popup_edge")).rounded(z(if window { 18. } else { 11. }))
        .shadow(vec![shadow(0., 0., 0.5, hairline()), shadow(12., 32., -4., 0.3)])
}

/// Scrollbars have round ends, like the rest.
pub fn scrollbar() -> gpui_base::ScrollbarTheme {
    gpui_base::ScrollbarTheme::new().with_styles(gpui_base::ScrollbarStyles::default().thumb(|thumb| thumb.radius(gpui::px(8.))))
}

/// How dark the hairline around panes and popups is.
fn hairline() -> f32 {
    if crate::settings::color("background").l < 0.5 { 0.85 } else { 0.12 }
}

/// Two more colors of every theme, from its own: `picked`, the row of a popup that Enter or a click
/// takes, and `popup_edge`, which shows on what is behind it in every theme.
pub fn popup_colors(theme: &mut crate::settings::Theme) {
    for (name, from, alpha) in [("picked", "accent", "66"), ("popup_edge", "foreground", "14")] {
        if let Some(color) = theme.get(from).and_then(|color| color.get(..7)).map(|color| format!("{color}{alpha}")) {
            theme.entry(name.into()).or_insert(color);
        }
    }
}

/// The shadow `"rim"`: a hairline on a pane's edge and a faint white line inside it, which reads
/// as light on the edge in a dark theme. Drawn inside the pane, as every layout node clips.
pub fn rim() -> Vec<gpui::BoxShadow> {
    let ring = |color: gpui::Hsla, alpha, width| {
        gpui::BoxShadow::new(gpui::px(0.), gpui::px(0.), color.opacity(alpha)).spread_radius(gpui::px(width)).inset()
    };
    vec![ring(gpui::white(), 0.08, 1.5), ring(gpui::black(), hairline(), 0.5)]
}

/// Glass is light or dark with the system, so a person who always wants one gets that glass too.
pub fn match_glass(appearance: crate::settings::Appearance, cx: &mut gpui::App) {
    use crate::settings::Appearance;
    thread_local!(static APPLIED: std::cell::Cell<Appearance> = const { std::cell::Cell::new(Appearance::System) });
    if APPLIED.replace(appearance) != appearance {
        // Later: AppKit answers by asking the window, which is drawing now.
        cx.defer(move |cx| cx.set_window_appearance(match appearance {
            Appearance::System => None,
            Appearance::Light => Some(gpui::WindowAppearance::Light),
            Appearance::Dark => Some(gpui::WindowAppearance::Dark),
        }));
    }
}

/// Herdr's own texts (the help, the skill, the agents' guide) with this app's command and folder.
/// Links to Herdr's repository stay.
pub fn text(upstream: &str) -> String {
    const REPO: &str = "herdrdev/herdr-app";
    upstream.split(REPO).map(|part| part.replace("herdr-app", COMMAND)).collect::<Vec<_>>().join(REPO)
}

#[test]
fn text_names_this_app_and_keeps_repository_links() {
    assert_eq!(
        text("`herdr-app do` in ~/.config/herdr-app, see github.com/herdrdev/herdr-app/issues"),
        "`tendr do` in ~/.config/tendr, see github.com/herdrdev/herdr-app/issues"
    );
}

#[test]
fn layout_colors_add_an_opacity_to_the_themes_own() {
    assert_eq!(layout_color("#ff0000@60"), Some(gpui::red().opacity(0.6)));
    assert_eq!(crate::settings::try_color("background@60").map(|color| color.a), Some(0.6));
    for wrong in ["background", "no-such-color@60", "background@", "background@101"] {
        assert_eq!(layout_color(wrong), None, "{wrong}");
    }
}

/// A menu that fills its rounded window must not paint square corners over what is behind it.
#[gpui::test]
fn what_fills_a_rounded_box_follows_its_corners(cx: &mut gpui::TestAppContext) {
    use gpui::{ParentElement as _, Styled as _, div, px};
    struct Menu;
    impl gpui::Render for Menu {
        fn render(&mut self, _: &mut gpui::Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
            div().size(px(100.)).rounded(px(8.)).border_1().border_color(gpui::black()).overflow_hidden()
                .child(div().size_full().child(div().h(px(30.)).bg(gpui::red())))
        }
    }
    let (_, cx) = cx.add_window_view(|_, _| Menu);
    let quads = cx.update(|window, cx| {
        window.draw(cx).clear(cx);
        window.painted_quads()
    });
    let fill = quads.iter().find(|quad| quad.background == gpui::red().into() && quad.corner_radii != Default::default())
        .expect("the fill is rounded");
    let scale = fill.bounds.size.height.0 / 30.;
    let corners = fill.corner_radii.map(|radius| radius.0 / scale);
    assert_eq!([corners.top_left, corners.top_right, corners.bottom_right, corners.bottom_left], [7., 7., 0., 0.]);
}

/// A merge can bring a new place that names the app to the system: it must use this file.
#[test]
fn upstream_added_no_new_app_name() {
    for (file, source) in [
        ("main.rs", include_str!("main.rs")),
        ("macos.rs", include_str!("macos.rs")),
        ("setup.rs", include_str!("setup.rs")),
        ("mods.rs", include_str!("mods.rs")),
        ("cli_link.rs", include_str!("core_bin/cli_link.rs")),
    ] {
        for name in ["\"dev.herdr.app\"", "\"Herdr\"", "\"herdr-app\"", "Quit Herdr", ".local/bin/herdr-app"] {
            assert!(!source.contains(name), "{file} still says {name}");
        }
    }
}
