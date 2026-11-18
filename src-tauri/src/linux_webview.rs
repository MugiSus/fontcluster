//! Linux WebView configuration. WebKit owns rendering cadence; these settings
//! belong to the native view, not to the graph's animation or domain state.

use dlopen2::wrapper::{Container, WrapperApi};
use gtk::prelude::*;
use std::cell::Cell;
use std::ffi::{c_char, c_int, c_void, CStr};
use tauri::Manager;
use webkit2gtk::{gio, glib, LoadEvent, WebView, WebViewExt};

fn output_scale_correction(view: &WebView) -> Option<f64> {
    let window = view.window()?.toplevel();
    // The paired runtime exposes the compositor's surface scale directly as
    // WebKit's DPR. Only older or integer-only paths need the canvas adjustment.
    unsafe {
        if !glib::gobject_ffi::g_object_get_data(
            view.as_ptr().cast(),
            c"fontcluster-uses-surface-scale".as_ptr(),
        )
        .is_null()
            && !glib::gobject_ffi::g_object_get_data(
                window.as_ptr().cast(),
                c"fontcluster-wayland-scale-120".as_ptr(),
            )
            .is_null()
        {
            return Some(1.0);
        }
    }
    let monitor = view.display().monitor_at_window(&window)?;
    // The app-private GDK stores the wl_output mode as a GINT_TO_POINTER
    // value. It is an integer, never a pointer to dereference.
    let pixels = unsafe {
        glib::gobject_ffi::g_object_get_data(
            monitor.as_ptr().cast(),
            c"fontcluster-output-mode-long-side".as_ptr(),
        ) as usize
    };
    let geometry = monitor.geometry();
    let logical = geometry.width().max(geometry.height());
    (pixels > 0 && logical > 0).then(|| pixels as f64 / logical as f64 / view.scale_factor() as f64)
}

fn configure_output_scale(view: &WebView) {
    if !view.display().backend().is_wayland() {
        return;
    }
    let update = |view: &WebView, correction: f64| {
        let script =
            format!("document.documentElement.dataset.outputScaleCorrection = '{correction}'");
        view.evaluate_javascript(&script, None, None, None::<&gio::Cancellable>, |_| {});
    };
    // A move between two fractional scales may leave GTK's integer scale
    // and the widget size identical. Inspect the output on real paints only.
    let last = Cell::new(1.0);
    view.connect_draw(move |view, _| {
        let correction = output_scale_correction(view).unwrap_or(1.0);
        if last.replace(correction) != correction {
            update(view, correction);
        }
        glib::Propagation::Proceed
    });
    view.connect_load_changed(move |view, event| {
        if event == LoadEvent::Finished {
            if let Some(correction) = output_scale_correction(view) {
                update(view, correction);
            }
        }
    });
}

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
            configure_output_scale(&webview.inner());
            let Some(settings) = WebViewExt::settings(&webview.inner()) else {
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
