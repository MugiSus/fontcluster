use block2::RcBlock;
use objc2::{msg_send, rc::Retained, runtime::Bool, sel, ClassType};
use objc2_app_kit::{NSEvent, NSEventMask};
use objc2_foundation::{ns_string, NSArray, NSObject, NSObjectProtocol, NSString};
use objc2_web_kit::{WKPreferences, WKWebView};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicI8, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

/// Uses private WebKit API; not suitable for Mac App Store distribution.
pub fn disable_60fps_preference(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // SAFETY: Tauri provides a live WKWebView on the main thread. Selectors
    // match WKPreferencesPrivate.h / _WKFeature.h; check API availability first.
    window.with_webview(|webview| unsafe {
        let webview = &*webview.inner().cast::<WKWebView>();
        let preferences = webview.configuration().preferences();
        let available: Bool =
            msg_send![WKPreferences::class(), respondsToSelector: sel!(_features)];
        if !available.as_bool() || !preferences.respondsToSelector(sel!(_setEnabled:forFeature:)) {
            return;
        }
        let features: Option<Retained<NSArray<NSObject>>> =
            msg_send![WKPreferences::class(), _features];
        let Some(features) = features else { return };
        for feature in features.iter() {
            let key: Retained<NSString> = msg_send![&feature, key];
            if key.isEqualToString(ns_string!("PreferPageRenderingUpdatesNear60FPSEnabled")) {
                let _: () = msg_send![&preferences, _setEnabled: Bool::NO, forFeature: &*feature];
                break;
            }
        }
    })
}

/// Forwards macOS `NSEvent.hasPreciseScrollingDeltas` to each webview so the
/// graph viewport can distinguish trackpad scrolling (`true`) from discrete
/// mouse wheel notches (`false`) before the DOM `wheel` event arrives.
///
/// The monitor fires synchronously on the main thread ahead of
/// `WKWebView.scrollWheel:`. To keep continuous 120Hz trackpad gestures free of
/// JS evaluation overhead while recovering cleanly after webview reloads, the
/// flag is pushed only when the device state changes or after a short idle gap.
pub fn install_scroll_device_monitor(app: tauri::AppHandle) {
    const RESYNC_INTERVAL_MS: u64 = 500;
    let last_precise = AtomicI8::new(-1);
    let last_sent_ms = AtomicU64::new(0);

    let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit invokes the local monitor with a live `NSEvent` on the
        // main thread and expects the event pointer returned to pass it through.
        let is_precise = unsafe { event.as_ref().hasPreciseScrollingDeltas() };
        let next = i8::from(is_precise);
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let prev = last_precise.swap(next, Ordering::Relaxed);
        let prev_ms = last_sent_ms.load(Ordering::Relaxed);

        if prev != next || now_ms.saturating_sub(prev_ms) >= RESYNC_INTERVAL_MS {
            last_sent_ms.store(now_ms, Ordering::Relaxed);
            let script = if is_precise {
                "window.__fontclusterHasPreciseScroll=true;"
            } else {
                "window.__fontclusterHasPreciseScroll=false;"
            };
            for window in app.webview_windows().values() {
                let _ = window.eval(script);
            }
        }
        event.as_ptr()
    });

    // SAFETY: Called once on the main thread during Tauri setup. The monitor
    // lives for the entire lifetime of the process.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &handler)
    };
    if let Some(monitor) = monitor {
        std::mem::forget(monitor);
    }
}
