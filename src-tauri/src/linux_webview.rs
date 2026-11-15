//! Linux WebView configuration. WebKit owns rendering cadence; these settings
//! belong to the native view, not to the graph's animation or domain state.

use dlopen2::wrapper::{Container, WrapperApi};
use std::ffi::{c_char, c_int, c_void, CStr};
use tauri::Manager;
use webkit2gtk::{glib::object::ObjectType, WebViewExt};

// WebKitGTK 2.42 added this public API, but webkit2gtk 2.0.2 only binds APIs
// through 2.40. Keep the ABI declarations here until the bindings catch up.
#[derive(WrapperApi)]
struct FeatureApi {
    webkit_settings_get_all_features: unsafe extern "C" fn() -> *mut c_void,
    webkit_feature_list_get_length: unsafe extern "C" fn(list: *mut c_void) -> usize,
    webkit_feature_list_get: unsafe extern "C" fn(list: *mut c_void, index: usize) -> *mut c_void,
    webkit_feature_get_identifier: unsafe extern "C" fn(feature: *mut c_void) -> *const c_char,
    webkit_feature_list_unref: unsafe extern "C" fn(list: *mut c_void),
    webkit_settings_set_feature_enabled: unsafe extern "C" fn(
        settings: *mut webkit2gtk::ffi::WebKitSettings,
        feature: *mut c_void,
        enabled: c_int,
    ),
}

pub fn configure(app: &tauri::App) -> tauri::Result<()> {
    for window in app.webview_windows().into_values() {
        window.with_webview(|webview| {
            let Some(settings) = webview.inner().settings() else {
                return;
            };

            // SAFETY: this is the same SONAME used by Wry's WebKitGTK bindings.
            // All symbols above match the public WebKitFeature/Settings C API.
            let api = unsafe { Container::<FeatureApi>::load("libwebkit2gtk-4.1.so.0") };
            let Ok(api) = api else {
                // WebKit < 2.42 has no feature API; leave its defaults intact.
                eprintln!("WebKit feature API unavailable; keeping default rendering cadence");
                return;
            };

            // SAFETY: Tauri runs this closure on the GTK thread. Settings stays
            // alive for these calls. The list owns each borrowed feature, and
            // is unreferenced once, after its last use, before unloading the API.
            unsafe {
                let features = api.webkit_settings_get_all_features();
                if features.is_null() {
                    return;
                }
                for index in 0..api.webkit_feature_list_get_length(features) {
                    let feature = api.webkit_feature_list_get(features, index);
                    let identifier = api.webkit_feature_get_identifier(feature);
                    if !identifier.is_null()
                        && CStr::from_ptr(identifier).to_bytes()
                            == b"PreferPageRenderingUpdatesNear60FPS"
                    {
                        // Allow the display refresh rate instead of preferring
                        // 60 Hz. The compositor still determines frame delivery.
                        api.webkit_settings_set_feature_enabled(settings.as_ptr(), feature, 0);
                        break;
                    }
                }
                api.webkit_feature_list_unref(features);
            }
        })?;
    }
    Ok(())
}
