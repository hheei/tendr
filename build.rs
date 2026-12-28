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
        // plugins/changes.js and spaces.js extend these mods of Herdr's; a mod can import only its own files.
        for name in ["changes", "spaces"] {
            let from = format!("(\"{name}/main.js\"");
            let line = lines.iter().find(|line| line.contains(&from)).unwrap();
            lines.push(line.replace(&from, &format!("(\"tendr/herdr-{name}.js\"")));
        }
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

/// The 3D shader is written once, in WGSL; this makes the Metal one of it. What has binding n there is at n + 2 here, as GPUI has the buffers 0 and 1.
fn metal_shader(wgsl: &Path) {
    use naga::back::msl;
    let module = naga::front::wgsl::parse_str(&std::fs::read_to_string(wgsl).unwrap()).expect("scene.wgsl");
    let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all()).validate(&module).expect("scene.wgsl");
    let resources: msl::BindingMap = module.global_variables.iter().filter_map(|(_, var)| {
        let binding = var.binding?;
        let slot = Some(binding.binding as u8 + 2);
        let texture = var.space == naga::AddressSpace::Handle;
        Some((binding, if texture { msl::BindTarget { texture: slot, ..Default::default() } } else { msl::BindTarget { buffer: slot, ..Default::default() } }))
    }).collect();
    let entry = msl::EntryPointResources { resources, immediates_buffer: None, sizes_buffer: Some(10) };
    let options = msl::Options {
        lang_version: (2, 1),
        per_entry_point_map: module.entry_points.iter().map(|point| (point.name.clone(), entry.clone())).collect(),
        fake_missing_bindings: false,
        ..Default::default()
    };
    let (code, _) = msl::write_string(&module, &info, &options, &msl::PipelineOptions::default()).expect("scene.wgsl as Metal");
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("scene.metal"), code).unwrap();
}

fn main() {
    let base = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    embed(&base, "defaults/mods", "DEFAULT_MODS", "default_mods.rs");
    embed(&base, "defaults/icons", "DEFAULT_ICONS", "default_icons.rs");
    embed(&base, "defaults/frame", "FRAME_MODS", "frame_mods.rs");
    embed(&base, "themes", "THEMES", "tendr_themes.rs");

    println!("cargo:rerun-if-changed=src/scene3d/scene.wgsl");
    metal_shader(&base.join("src/scene3d/scene.wgsl"));

    // Windows takes the window, taskbar and Start menu icon from the program file.
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=assets/tendr/tendr.ico");
        winresource::WindowsResource::new().set_icon("assets/tendr/tendr.ico").compile().expect("cannot embed the icon");
    }
}
