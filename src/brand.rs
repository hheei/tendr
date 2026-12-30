pub const NAME: &str = "Tendr";
pub const APP_ID: &str = "io.github.hheei.tendr";
pub const COMMAND: &str = "tendr";
pub const LAYOUT: &str = "tendr";
pub const RELEASES: &str = "https://github.com/hheei/tendr/releases";

include!(concat!(env!("OUT_DIR"), "/tendr_themes.rs"));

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

pub fn layout_color(name: &str) -> Option<gpui::Hsla> {
    let (name, percent) = name.split_once('@')?;
    let percent: f32 = percent.parse().ok().filter(|p| (0. ..=100.).contains(p))?;
    Some(crate::settings::try_color(name)?.opacity(percent / 100.))
}

pub fn glass(root: &crate::layout::Node) -> bool {
    cfg!(target_os = "macos") && matches!(&root.background, Some(crate::layout::Background::Color(color)) if layout_color(color).is_some_and(|color| color.a < 1.))
}

pub fn popup<E: gpui::Styled>(el: E, window: bool) -> E {
    use crate::settings::{color, z};
    let shadow = gpui::BoxShadow::new(gpui::px(0.), gpui::px(12.), gpui::black().opacity(0.3)).blur_radius(gpui::px(32.)).spread_radius(gpui::px(-4.));
    el.bg(color("popover")).border_1().border_color(color("popup_edge")).rounded(z(if window { 18. } else { 11. }))
        .shadow(vec![shadow])
}

pub fn scrollbar() -> gpui_base::ScrollbarTheme {
    gpui_base::ScrollbarTheme::new().with_styles(gpui_base::ScrollbarStyles::default().thumb(|thumb| thumb.radius(gpui::px(8.))))
}

pub fn popup_colors(theme: &mut crate::settings::Theme) {
    for (name, from, alpha) in [("picked", "accent", "66"), ("popup_edge", "foreground", "14")] {
        if let Some(color) = theme.get(from).and_then(|color| color.get(..7)).map(|color| format!("{color}{alpha}")) {
            theme.entry(name.into()).or_insert(color);
        }
    }
}

pub fn rim() -> Vec<gpui::BoxShadow> {
    let hairline = if crate::settings::color("background").l < 0.5 { 0.85 } else { 0.12 };
    let ring = |color: gpui::Hsla, alpha, width| {
        gpui::BoxShadow::new(gpui::px(0.), gpui::px(0.), color.opacity(alpha)).spread_radius(gpui::px(width)).inset()
    };
    vec![ring(gpui::white(), 0.08, 1.5), ring(gpui::black(), hairline, 0.5)]
}

pub fn match_glass(appearance: crate::settings::Appearance, cx: &mut gpui::App) {
    use crate::settings::Appearance;
    thread_local!(static APPLIED: std::cell::Cell<Appearance> = const { std::cell::Cell::new(Appearance::System) });
    if APPLIED.replace(appearance) != appearance {
        cx.defer(move |cx| cx.set_window_appearance(match appearance {
            Appearance::System => None,
            Appearance::Light => Some(gpui::WindowAppearance::Light),
            Appearance::Dark => Some(gpui::WindowAppearance::Dark),
        }));
    }
}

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
