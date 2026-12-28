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

/// A theme color with an opacity, `"canvas@60"`, so a layout can tint the glass behind the window
/// in any theme. Only macOS has glass: elsewhere the color stays solid.
pub fn see_through(color: &str) -> Option<gpui::Hsla> {
    let (name, percent) = color.split_once('@')?;
    let percent: f32 = percent.parse().ok().filter(|p| (0. ..=100.).contains(p))?;
    let color = crate::settings::try_color(name)?;
    Some(if cfg!(target_os = "macos") { color.opacity(percent / 100.) } else { color })
}

/// Whether the window lets the system's glass through: its layout tints it with a `see_through` color.
pub fn glass(root: &crate::layout::Node) -> bool {
    matches!(&root.background, Some(crate::layout::Background::Color(color)) if see_through(color).is_some_and(|color| color.a < 1.))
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
fn a_see_through_color_is_the_themes_own_and_solid_without_glass() {
    let alpha = if cfg!(target_os = "macos") { 0.6 } else { 1. };
    assert_eq!(see_through("#ff0000@60"), Some(gpui::red().opacity(alpha)));
    assert_eq!(crate::settings::try_color("background@60").map(|color| color.a), Some(alpha));
    for wrong in ["background", "no-such-color@60", "background@", "background@101"] {
        assert_eq!(see_through(wrong), None, "{wrong}");
    }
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
