// The app's own commands are listed here, so that Tauri checks them against
// capabilities/setup.json: only the app's own setup page may call them, never
// a page of the instance.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["connect", "probe_done"])),
    )
    .expect("the Tauri build failed");
}
