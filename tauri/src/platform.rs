//! What Tauri does not offer itself, per system webview.
use tauri::{webview::PlatformWebview, WebviewWindow};

/// WebKitGTK keeps WebRTC, navigator.storage, requestIdleCallback and the
/// choice of a speaker switched off until an app asks for them. (WebRTC also
/// has to be compiled in; Ubuntu's package is built without it, and then this
/// changes nothing.) `mock`: test devices instead of a real camera (the probe
/// only).
#[cfg(target_os = "linux")]
pub fn prepare(window: &WebviewWindow, mock: bool) -> tauri::Result<()> {
    use std::ffi::CStr;
    use webkit2gtk::{glib::translate::ToGlibPtr, SettingsExt, WebViewExt};
    use webkit2gtk_sys as ffi;
    window.with_webview(move |view: PlatformWebview| {
        let Some(settings) = view.inner().settings() else { return };
        settings.set_enable_media_stream(true);
        settings.set_enable_webrtc(true);
        settings.set_enable_mock_capture_devices(mock);
        // The crate has no safe wrapper for the list of features.
        unsafe {
            let list = ffi::webkit_settings_get_all_features();
            for index in 0..ffi::webkit_feature_list_get_length(list) {
                let feature = ffi::webkit_feature_list_get(list, index);
                let name = CStr::from_ptr(ffi::webkit_feature_get_identifier(feature)).to_bytes();
                if [&b"StorageAPI"[..], b"StorageAPIEstimate", b"RequestIdleCallback", b"ExposeSpeakers"].contains(&name) {
                    ffi::webkit_settings_set_feature_enabled(settings.to_glib_none().0, feature, 1);
                }
            }
            ffi::webkit_feature_list_unref(list);
        }
    })
}

/// WKWebView: test devices through WebKit's own (private) switch, used by
/// the probe only.
#[cfg(target_os = "macos")]
pub fn prepare(window: &WebviewWindow, mock: bool) -> tauri::Result<()> {
    use objc2::{msg_send, runtime::AnyObject, sel};
    window.with_webview(move |view: PlatformWebview| unsafe {
        let webview = view.inner() as *mut AnyObject;
        let configuration: *mut AnyObject = msg_send![webview, configuration];
        let preferences: *mut AnyObject = msg_send![configuration, preferences];
        let known: bool = msg_send![preferences, respondsToSelector: sel!(_setMockCaptureDevicesEnabled:)];
        if mock && known {
            let _: () = msg_send![preferences, _setMockCaptureDevicesEnabled: true];
        }
    })
}

/// WebView2: test devices come from WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
/// (scripts/probe.mjs sets it).
#[cfg(windows)]
pub fn prepare(_window: &WebviewWindow, _mock: bool) -> tauri::Result<()> {
    Ok(())
}

/// Runs a script as if the person had just clicked (the probe only: full
/// screen, pointer lock and screen sharing ask for a click). Both WebKits
/// count every script of the app as one; WebView2 needs its DevTools protocol.
#[cfg(not(windows))]
pub fn eval_with_gesture(window: &WebviewWindow, script: &str) -> tauri::Result<()> {
    window.eval(script)
}
#[cfg(windows)]
pub fn eval_with_gesture(window: &WebviewWindow, script: &str) -> tauri::Result<()> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;
    let params = serde_json::json!({ "expression": script, "userGesture": true }).to_string();
    window.with_webview(move |view: PlatformWebview| unsafe {
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        if let Ok(webview) = view.controller().CoreWebView2() {
            let _ = webview.CallDevToolsProtocolMethod(&HSTRING::from("Runtime.evaluate"), &HSTRING::from(params), &done);
        }
    })
}
