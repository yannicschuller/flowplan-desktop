//! The Tauri experiment: a window around a Flowplan instance, with the few
//! things needed to compare it with the Electron app one folder up.
//!
//!   --url=<address>    open this instance once, without asking or remembering
//!                      (scripts/measure.mjs, scripts/probe.mjs)
//!   --data-dir=<dir>   keep cookies and caches there (Linux and Windows)
//!   --probe=<file>     open the built-in probe page and write its JSON there
//!   --probe-help       with --url: test devices, and scripts with a click on
//!                      request of the page (its title "gesture:<name>")
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod guards;
mod platform;

use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{
    ipc::CapabilityBuilder,
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse},
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

// What the window-state plugin remembers: size, place, maximised, full screen.
const KEPT: StateFlags = StateFlags::all().difference(StateFlags::VISIBLE);

#[derive(Default)]
struct Instance(Mutex<Option<Url>>);
impl Instance {
    fn get(&self) -> Option<Url> {
        self.0.lock().unwrap().clone()
    }
    fn set(&self, app: &AppHandle, url: Url) -> tauri::Result<()> {
        // The notification plugin replaces window.Notification in every page;
        // without these three commands the instance would have none at all.
        app.add_capability(
            CapabilityBuilder::new(format!("instance-{}", url.authority()))
                .remote(format!("{}/*", url.origin().ascii_serialization()))
                .local(false)
                .window("main")
                .window("page-*")
                .permission("notification:allow-is-permission-granted")
                .permission("notification:allow-request-permission")
                .permission("notification:allow-notify"),
        )?;
        *self.0.lock().unwrap() = Some(url);
        Ok(())
    }
}
#[derive(Default)]
struct HiddenOnce(Mutex<bool>);

fn argument(name: &str) -> Option<String> {
    let prefix = format!("--{name}=");
    std::env::args().find_map(|a| a.strip_prefix(&prefix).map(str::to_owned))
}

// ---- the remembered address ----

fn config_file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("config.json"))
}
fn saved_instance(app: &AppHandle) -> Option<Url> {
    let text = fs::read_to_string(config_file(app).ok()?).ok()?;
    let data: serde_json::Value = serde_json::from_str(&text).ok()?;
    guards::instance_origin(data["server"].as_str()?)
}
fn save_instance(app: &AppHandle, url: &Url) -> Result<(), String> {
    let file = config_file(app).map_err(|e| e.to_string())?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(file, serde_json::json!({ "server": url.origin().ascii_serialization() }).to_string()).map_err(|e| e.to_string())
}

/// /api/health like the Electron app's checkServer: 8 seconds, no redirects,
/// the operating system's TLS and its trusted certificates.
fn check_server(origin: &Url) -> Result<(), String> {
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(8)))
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .tls_config(tls)
        .build()
        .into();
    let address = origin.join("api/health").map_err(|e| e.to_string())?;
    let mut response = agent.get(address.as_str()).call().map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    if (300..400).contains(&status) {
        return Err("redirect".into());
    }
    let data = response.body_mut().read_json::<serde_json::Value>().unwrap_or_default();
    match status {
        _ if guards::is_flowplan(&data) => Ok(()),
        401 | 403 | 407 => Err("proxy".into()),
        400.. => Err(format!("status {status}")),
        _ => Err("not-flowplan".into()),
    }
}

/// The setup page's only command.
#[tauri::command(async)]
fn connect(window: WebviewWindow, address: String) -> Result<(), String> {
    let origin = guards::instance_origin(&address).ok_or("address")?;
    check_server(&origin)?;
    save_instance(window.app_handle(), &origin)?;
    window.state::<Instance>().set(window.app_handle(), origin.clone()).map_err(|e| e.to_string())?;
    window.navigate(origin).map_err(|e| e.to_string())
}

/// The built-in probe page's result.
#[tauri::command]
fn probe_done(app: AppHandle, json: String) {
    if let Some(file) = argument("probe") {
        if let Err(e) = fs::write(&file, json) {
            eprintln!("{file}: {e}");
            return app.exit(1);
        }
        app.exit(0);
    }
}

// ---- the window ----

fn open_externally(app: &AppHandle, url: &Url) {
    if guards::external_url(url) {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Only the instance's own pages get the microphone, the camera and the
/// screen. Tauri does not say which frame asks, so this checks the window's
/// page; frames of other sites are held back by the Permissions-Policy header
/// the instance sends (camera=(self) …).
fn permission(app: &AppHandle, page: Option<Url>, kind: PermissionKind) -> PermissionResponse {
    let own = page.is_some_and(|page| guards::own_page(&page) || app.state::<Instance>().get().is_some_and(|i| guards::same_origin(&page, &i)));
    let wanted = matches!(
        kind,
        PermissionKind::Microphone | PermissionKind::Camera | PermissionKind::DisplayCapture | PermissionKind::ClipboardRead | PermissionKind::PointerLock | PermissionKind::Notifications
    );
    if own && wanted {
        PermissionResponse::Allow
    } else {
        PermissionResponse::Deny
    }
}

fn build_window(app: &AppHandle, label: &str, target: WebviewUrl, probe: bool) -> tauri::Result<WebviewWindow> {
    let allowed = |app: &AppHandle, url: &Url| guards::own_page(url) || app.state::<Instance>().get().is_some_and(|i| guards::same_origin(url, &i));
    let (nav, new, load, gestures) = (app.clone(), app.clone(), app.clone(), probe);
    let mut builder = WebviewWindowBuilder::new(app, label, target)
        .title("Flowplan")
        .inner_size(1320.0, 860.0)
        .min_inner_size(380.0, 500.0)
        // Files dropped on the window go to the page, not to Tauri.
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            // The page's own frames come through here as well, and on macOS
            // and Linux Tauri does not say which frame it is: an embedded
            // video must not open the browser. There, the window's own
            // navigation is caught below, once it starts to show.
            if allowed(&nav, url) || matches!(url.scheme(), "about" | "blob" | "data") {
                return true;
            }
            if cfg!(windows) {
                open_externally(&nav, url);
                return false;
            }
            matches!(url.scheme(), "http" | "https")
        })
        .on_page_load(move |window, payload| {
            let url = payload.url();
            if payload.event() == PageLoadEvent::Started && !allowed(&load, url) && url.scheme() != "about" {
                open_externally(&load, url);
                if let Some(instance) = load.state::<Instance>().get() {
                    let _ = window.navigate(instance);
                }
            }
        })
        .on_new_window(move |url, _features| {
            if new.state::<Instance>().get().is_some_and(|i| guards::same_origin(&url, &i)) {
                // A page of the instance in a window of its own. Built outside
                // this handler: WebView2 would wait for itself.
                let app = new.clone();
                std::thread::spawn(move || {
                    let label = format!("page-{}", app.webview_windows().len());
                    let _ = build_window(&app, &label, WebviewUrl::External(url), false);
                });
            } else {
                open_externally(&new, &url);
            }
            NewWindowResponse::Deny
        })
        .on_permission_request(|webview, kind| permission(webview.app_handle(), webview.url().ok(), kind))
        .on_document_title_changed(move |window, text| {
            if let (true, Some(name)) = (gestures, text.strip_prefix("gesture:")) {
                if name.chars().all(|c| c.is_ascii_alphanumeric()) {
                    let _ = platform::eval_with_gesture(&window, &format!("window.__gesture({name:?})"));
                }
                return;
            }
            let _ = window.set_title(&text);
        });
    if let Some(dir) = argument("data-dir") {
        builder = builder.data_directory(dir.into());
    }
    // Copy buttons and the text menu's paste (elsewhere: permission()).
    #[cfg(target_os = "linux")]
    {
        builder = builder.enable_clipboard_access();
    }
    let window = builder.build()?;
    platform::prepare(&window, probe)?;
    Ok(window)
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn open_links(app: &AppHandle, links: &[Url]) {
    let Some(instance) = app.state::<Instance>().get() else { return };
    for link in links {
        if let (Some(target), Some(window)) = (guards::link_target(link, &instance), app.get_webview_window("main")) {
            let _ = window.navigate(target);
            show_main(app);
        }
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Flowplan", true, None::<&str>)?;
    let address = MenuItem::with_id(app, "address", "Change address…", true, None::<&str>)?;
    let test = MenuItem::with_id(app, "notify", "Test notification", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    TrayIconBuilder::with_id("tray")
        .icon_templated(tauri::include_image!("icons/tray.png"))
        .tooltip("Flowplan")
        .menu(&Menu::with_items(app, &[&open, &address, &test, &quit])?)
        .show_menu_on_left_click(cfg!(not(windows)))
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "address" => {
                if let Some(window) = app.get_webview_window("main") {
                    let own = if cfg!(windows) { "http://tauri.localhost/setup.html" } else { "tauri://localhost/setup.html" };
                    let _ = window.navigate(Url::parse(own).expect("a fixed address"));
                }
                show_main(app);
            }
            "notify" => notify(app, "This is how Flowplan's notifications look."),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn notify(app: &AppHandle, body: &str) {
    if let Err(e) = app.notification().builder().title("Flowplan").body(body).show() {
        eprintln!("notification: {e}");
    }
}

fn main() {
    let probing = argument("probe").is_some();
    let helper = std::env::args().any(|a| a == "--probe-help");
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyF);
    let app = tauri::Builder::default()
        // First: a second start only shows the running app (and hands it a
        // flowplan:// link through the deep-link plugin).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _dir| show_main(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(KEPT).with_filter(|label| label == "main").build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        show_main(app);
                    }
                })
                .build(),
        )
        .manage(Instance::default())
        .manage(HiddenOnce::default())
        .invoke_handler(tauri::generate_handler![connect, probe_done])
        .setup(move |app| {
            let app = app.handle();
            if probing {
                build_window(app, "probe", WebviewUrl::App("probe.html".into()), true)?;
                return Ok(());
            }
            let once = argument("url").and_then(|u| Some((guards::instance_origin(&u)?, Url::parse(&u).ok()?)));
            let measured = once.is_some();
            let target = match once.or_else(|| saved_instance(app).map(|i| (i.clone(), i))) {
                Some((origin, url)) => {
                    app.state::<Instance>().set(app, origin)?;
                    WebviewUrl::External(url)
                }
                None => WebviewUrl::App("setup.html".into()),
            };
            build_window(app, "main", target, helper)?;
            // Neither a tray nor the shortcut may keep the app from starting.
            if let Err(e) = tray(app) {
                eprintln!("tray: {e}");
            }
            if let Err(e) = app.global_shortcut().register(shortcut) {
                eprintln!("shortcut: {e}");
            }
            // An AppImage or a development build has no installer that does it.
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            if !measured {
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("flowplan://: {e}");
                }
            }
            #[cfg(not(any(target_os = "linux", all(debug_assertions, windows))))]
            let _ = measured;
            let handle = app.clone();
            app.deep_link().on_open_url(move |event| open_links(&handle, &event.urls()));
            if let Ok(Some(links)) = app.deep_link().get_current() {
                open_links(app, &links);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // The main window's close button leaves the app in the tray.
            if let (WindowEvent::CloseRequested { api, .. }, "main") = (event, window.label()) {
                if window.app_handle().tray_by_id("tray").is_some() {
                    api.prevent_close();
                    let _ = window.app_handle().save_window_state(KEPT);
                    let _ = window.hide();
                    let state = window.state::<HiddenOnce>();
                    let told = std::mem::replace(&mut *state.0.lock().unwrap(), true);
                    if !told {
                        notify(window.app_handle(), "Flowplan keeps running in the tray.");
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("the app could not start");
    app.run(|app, event| {
        // The Dock icon (macOS).
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            show_main(app);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event as RunEvent);
    });
}
