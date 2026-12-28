//! Embeds the default mods (defaults/mods/**), the program icons
//! (defaults/icons/*) and the frame's mods (defaults/frame/**) so Herdr can
//! install them.
//!
//! Worktrees may share one target dir, and with it this script and its output.
//! So nothing here names this checkout: paths are relative to the package and
//! the generated code includes files through the compiling crate's
//! `CARGO_MANIFEST_DIR`.

use std::path::Path;

fn walk(dir: &Path, base: &Path, root: &Path, out: &mut Vec<String>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            walk(&p, base, root, out);
        } else {
            let path = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            println!("cargo:rerun-if-changed={path}");
            let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            out.push(format!("    ({rel:?}, include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/{path}\"))),"));
        }
    }
}

fn embed(base: &Path, folder: &str, name: &str, file: &str) {
    println!("cargo:rerun-if-changed={folder}");
    let mut lines = Vec::new();
    let root = base.join(folder);
    walk(&root, base, &root, &mut lines);
    if name == "DEFAULT_MODS" {
        // Tendr's own mod: plugins/ is installed as mods/tendr.
        println!("cargo:rerun-if-changed=plugins");
        let mut ours = Vec::new();
        walk(&base.join("plugins"), base, &base.join("plugins"), &mut ours);
        lines.extend(ours.into_iter().map(|line| line.replacen("(\"", "(\"tendr/", 1)));
    }
    if name == "FRAME_MODS" {
        // Settings is Herdr's window, renamed, with plugins/settings/ on top (see its window.js).
        // A mod can import only its own files, so what that uses of plugins/ is copied in too.
        for line in &mut lines {
            *line = line.replace("(\"settings/main.js\"", "(\"settings/herdr.js\"");
        }
        let plugins = base.join("plugins");
        println!("cargo:rerun-if-changed=plugins/settings");
        let mut ours = Vec::new();
        for folder in ["settings", "lib", "chat"] {
            walk(&plugins.join(folder), base, &plugins, &mut ours);
        }
        ours.retain(|line| ["(\"settings/", "(\"lib/prefs.js", "(\"chat/config.js"].iter().any(|wanted| line.contains(wanted)));
        lines.extend(ours.into_iter().map(|line| line.replacen("(\"", "(\"settings/tendr/", 1)));
        lines.push("    (\"settings/main.js\", b\"import Herdr from './herdr.js';\\nimport { tendrSettings } from './tendr/settings/window.js';\\nexport default tendrSettings(Herdr);\\n\"),".into());
    }
    let code = format!("pub const {name}: &[(&str, &[u8])] = &[\n{}\n];\n", lines.join("\n"));
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join(file), code).unwrap();
}

fn main() {
    let base = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    embed(&base, "defaults/mods", "DEFAULT_MODS", "default_mods.rs");
    embed(&base, "defaults/icons", "DEFAULT_ICONS", "default_icons.rs");
    embed(&base, "defaults/frame", "FRAME_MODS", "frame_mods.rs");
    embed(&base, "themes", "THEMES", "tendr_themes.rs");

    // Windows takes the window, taskbar and Start menu icon from the program file.
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=assets/tendr/tendr.ico");
        winresource::WindowsResource::new().set_icon("assets/tendr/tendr.ico").compile().expect("cannot embed the icon");
    }
}
