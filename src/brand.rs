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
