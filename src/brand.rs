//! What makes this build Tendr instead of Herdr. Everything else keeps Herdr's names, so
//! upstream's changes merge.

pub const NAME: &str = "Tendr";
pub const APP_ID: &str = "io.github.hheei.tendr";
/// The command, the folder under ~/.config and the Linux window class.
pub const COMMAND: &str = "tendr";
pub const RELEASES: &str = "https://github.com/hheei/tendr/releases";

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
