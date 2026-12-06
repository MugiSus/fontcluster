//! On-demand downloading of Google Fonts subsets via the CSS API.
//!
//! Given a target text and weights, this filters a bundled popularity list
//! down to families that both cover the text (by Unicode subset) and offer the
//! requested weights, then downloads a glyph subset for each via the
//! `fonts.googleapis.com/css2` endpoint, decompressing WOFF2 to OpenType. Used
//! both to populate a session's corpus and to render single previews.

use crate::config::{FontSet, FontStyle};
use crate::core::AppState;
use crate::error::{AppError, Result};
use reqwest::blocking::Client;
use serde::Deserialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

/// Subset of a Google Fonts catalog entry that we actually use.
#[derive(Debug, Deserialize)]
struct GoogleFontMetadata {
    family: String,
    variants: Vec<String>,
    subsets: Vec<String>,
    // category: String,
    // version: String,
    // last_modified: String,
}

/// Determines, per visible character of `target_text`, which Google Fonts
/// subsets could supply it.
///
/// Returns one inner list per character (whitespace/control characters and
/// the `menu` subset are ignored); a font satisfies the text only if it
/// provides at least one subset from every inner list.
fn text_subset_requirements(target_text: &str) -> Vec<Vec<&'static str>> {
    target_text
        .chars()
        .filter(|ch| !ch.is_whitespace() && !ch.is_control())
        .filter_map(|ch| {
            let subsets = google_fonts_subsets::subsets_for_codepoint(ch as u32);
            let subsets = subsets
                .into_iter()
                .filter(|subset| *subset != "menu")
                .collect::<Vec<_>>();

            if subsets.is_empty() {
                None
            } else {
                Some(subsets)
            }
        })
        .collect()
}

/// True if `font_subsets` covers every requirement from
/// [`text_subset_requirements`].
fn font_matches_subset_requirements(
    font_subsets: &[String],
    requirements: &[Vec<&'static str>],
) -> bool {
    let font_subsets = font_subsets
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>();

    requirements.iter().all(|candidate_subsets| {
        candidate_subsets
            .iter()
            .any(|subset| font_subsets.contains(subset))
    })
}

impl GoogleFontMetadata {
    fn offers(&self, weight: i32, style: FontStyle) -> bool {
        self.variants.iter().any(|variant| {
            let (number, variant_style) = match variant.strip_suffix("italic") {
                Some(number) => (number, FontStyle::Italic),
                None => (variant.as_str(), FontStyle::Normal),
            };
            let variant_weight = match number {
                "" | "regular" => Some(400),
                "bold" => Some(700),
                _ => number.parse().ok(),
            };
            variant_style == style && variant_weight == Some(weight)
        })
    }
}

/// Loads the bundled popularity-ordered Google Fonts catalog.
fn load_google_fonts_metadata() -> Result<Vec<GoogleFontMetadata>> {
    let resource_path = resolve_google_fonts_popularity_path();
    let json_content = if resource_path.exists() {
        fs::read_to_string(&resource_path).map_err(|e| {
            AppError::Io(format!(
                "Failed to read google_fonts_popularity.json: {}",
                e
            ))
        })?
    } else {
        fs::read_to_string("resources/google_fonts_popularity.json").map_err(|e| {
            AppError::Io(format!(
                "Failed to read google_fonts_popularity.json (dev): {}",
                e
            ))
        })?
    };

    serde_json::from_str(&json_content).map_err(|e| {
        AppError::Processing(format!(
            "Failed to parse google_fonts_popularity.json: {}",
            e
        ))
    })
}

/// Downloads a glyph subset for one `(family, weight)` covering `text`.
///
/// Requests CSS from the Google Fonts API, extracts the font URL, downloads
/// it, and returns OpenType bytes (decompressing WOFF2 when needed).
/// A CSS 400 represents an unavailable combination.
fn fetch_google_font_subset_bytes(
    client: &Client,
    family: &str,
    weight: i32,
    style: FontStyle,
    text: &str,
) -> Result<Option<Vec<u8>>> {
    let safe_family = family.replace(' ', "+");
    let encoded_text = urlencoding::encode(text).to_string();
    let axes = match style {
        FontStyle::Normal => format!("wght@{weight}"),
        FontStyle::Italic => format!("ital,wght@1,{weight}"),
    };
    let url = format!(
        "https://fonts.googleapis.com/css2?family={safe_family}:{axes}&text={encoded_text}"
    );

    let resp = client.get(&url).send().map_err(|e| {
        AppError::Network(format!(
            "Failed to fetch CSS for {} weight {}: {}",
            family, weight, e
        ))
    })?;

    if resp.status() == reqwest::StatusCode::BAD_REQUEST {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "CSS fetch failed {} ({}): {}",
            family,
            weight,
            resp.status()
        )));
    }
    let css = resp
        .text()
        .map_err(|e| AppError::Network(format!("Failed to read CSS text: {}", e)))?;

    let re =
        regex::Regex::new(r"src:\s*url\s*\((?:'|\x22)?(https?://[^)'\x22]+)(?:'|\x22)?\)").unwrap();
    let caps = re.captures(&css).ok_or_else(|| {
        AppError::Processing(format!(
            "No WOFF2 URL found in CSS for {} ({})",
            family, weight
        ))
    })?;
    let woff2_url = &caps[1];

    let woff2_resp = client
        .get(woff2_url)
        .send()
        .map_err(|e| AppError::Network(format!("Failed to fetch WOFF2: {}", e)))?;

    if !woff2_resp.status().is_success() {
        return Err(AppError::Network(format!(
            "WOFF2 fetch failed {} ({}): {}",
            family,
            weight,
            woff2_resp.status()
        )));
    }

    let font_data = woff2_resp
        .bytes()
        .map_err(|e| AppError::Network(format!("Failed to read WOFF2 bytes: {}", e)))?;
    let magic = font_data.get(0..4).ok_or_else(|| {
        AppError::Processing(format!(
            "Downloaded font is too small. Size: {}",
            font_data.len()
        ))
    })?;

    if magic == [0x77, 0x4F, 0x46, 0x32] {
        wuff::decompress_woff2(&font_data).map(Some).map_err(|_| {
            AppError::Processing(format!(
                "wuff decompression failed. Size: {}",
                font_data.len()
            ))
        })
    } else if magic == [0x00, 0x01, 0x00, 0x00] || magic == [0x4F, 0x54, 0x54, 0x4F] {
        Ok(Some(font_data.to_vec()))
    } else {
        Err(AppError::Processing(format!(
            "Unknown font format. Header: {:02X?} {:02X?} {:02X?} {:02X?}",
            magic[0], magic[1], magic[2], magic[3]
        )))
    }
}

/// Downloads the subset used by an on-demand Google Fonts preview.
pub(crate) fn download_google_font_subset(
    family: &str,
    weight: i32,
    style: FontStyle,
    text: &str,
) -> Result<Vec<u8>> {
    let client = Client::builder()
        .user_agent("Mozilla/5.0 (FontCluster)")
        .build()
        .map_err(|e| AppError::Processing(format!("Failed to build HTTP client: {}", e)))?;
    let all_fonts = load_google_fonts_metadata()?;
    let font = all_fonts
        .iter()
        .find(|font| font.family == family)
        .ok_or_else(|| AppError::Processing(format!("Google Font not found: {}", family)))?;
    let missing = || {
        AppError::Processing(format!(
            "Google Font variant not found: {family} {weight} {style:?}"
        ))
    };
    if !font.offers(weight, style) {
        return Err(missing());
    }
    fetch_google_font_subset_bytes(&client, family, weight, style, text)?.ok_or_else(missing)
}

/// Stateless façade for bulk Google Fonts downloads.
pub struct GoogleFontsDownloader {}

impl GoogleFontsDownloader {
    pub fn new() -> Self {
        Self {}
    }

    /// Downloads every matching font for the active session into `output_dir`,
    /// returning whether an italic CSS request returned HTTP 400 and the
    /// same family's upright at that weight was downloaded.
    pub async fn download_fonts_to_dir(
        &self,
        state: &AppState,
        output_dir: PathBuf,
    ) -> Result<bool> {
        let (font_set, text, target_weights, styles) = {
            let guard = state.current_session.lock().unwrap();
            let session = guard
                .as_ref()
                .ok_or_else(|| AppError::Processing("No active session".into()))?;
            let rendering = &session.algorithm.rendering;

            (
                rendering.font_set.clone(),
                rendering.text.clone(),
                rendering.weights.clone(),
                rendering.styles.clone(),
            )
        };
        tokio::task::spawn_blocking(move || {
            download_fonts_impl(&font_set, &text, &output_dir, &target_weights, &styles)
        })
        .await
        .map_err(|e| AppError::Processing(e.to_string()))?
    }
}

/// Filters the catalog and downloads each matching subset in parallel.
///
/// Candidates are narrowed by subset coverage and available weights, capped to
/// the count implied by `font_set`, then every `(font, weight)` is fetched
/// concurrently. Individual download failures are logged and skipped.
fn download_fonts_impl(
    font_set: &FontSet,
    target_text: &str,
    output_dir: &Path,
    target_weights: &[i32],
    styles: &[FontStyle],
) -> Result<bool> {
    let all_fonts = load_google_fonts_metadata()?;

    let limit = match font_set {
        FontSet::SystemFonts => return Ok(false),
        FontSet::GoogleFontsPopular100 => Some(100),
        FontSet::GoogleFontsPopular200 => Some(200),
        FontSet::GoogleFontsPopular300 => Some(300),
        FontSet::GoogleFontsPopular500 => Some(500),
        FontSet::GoogleFontsPopular1000 => Some(1000),
        FontSet::GoogleFontsPopular1500 => Some(1500),
        FontSet::GoogleFontsAll => None,
    };

    let subset_requirements = text_subset_requirements(target_text);
    println!(
        "🔍 Google Fonts subset requirements: {:?}",
        subset_requirements
    );
    let total_fonts_before_subset_filter = all_fonts.len();
    let target_fonts = all_fonts
        .into_iter()
        .filter(|font| font_matches_subset_requirements(&font.subsets, &subset_requirements))
        .collect::<Vec<_>>();
    let total_fonts_after_subset_filter = target_fonts.len();
    let target_fonts = target_fonts
        .into_iter()
        .filter(|font| {
            target_weights
                .iter()
                .any(|&weight| styles.iter().any(|&style| font.offers(weight, style)))
        })
        .collect::<Vec<_>>();
    let total_fonts_after_weight_filter = target_fonts.len();
    let target_fonts = match limit {
        Some(limit) => target_fonts.into_iter().take(limit).collect::<Vec<_>>(),
        None => target_fonts,
    };

    println!(
        "🔍 Google Fonts candidate prefilter: {} -> {} subset matches -> {} weight matches, selected {}",
        total_fonts_before_subset_filter,
        total_fonts_after_subset_filter,
        total_fonts_after_weight_filter,
        target_fonts.len()
    );

    fs::create_dir_all(output_dir)
        .map_err(|e| AppError::Io(format!("Failed to create cache dir: {}", e)))?;

    let client = Client::builder()
        .user_agent("Mozilla/5.0 (FontCluster)")
        .build()
        .map_err(|e| AppError::Processing(format!("Failed to build HTTP client: {}", e)))?;

    use rayon::prelude::*;
    let used_fallback = target_fonts
        .par_iter()
        .map(|font| {
            let mut used_fallback = false;
            for &req_weight in target_weights {
                let mut upright_written = false;
                let mut italic_unavailable = false;
                for &style in styles {
                    if !font.offers(req_weight, style) {
                        continue;
                    }
                    match fetch_google_font_subset_bytes(
                        &client,
                        &font.family,
                        req_weight,
                        style,
                        target_text,
                    ) {
                        Ok(Some(bytes)) => {
                            let italic = if style == FontStyle::Italic { "i" } else { "" };
                            let name = format!(
                                "{req_weight}{italic}_{}.ttf",
                                urlencoding::encode(&font.family)
                            );
                            match fs::write(output_dir.join(name), bytes) {
                                Ok(()) => upright_written |= style == FontStyle::Normal,
                                Err(e) => eprintln!(
                                    "Error saving {} ({req_weight} {style:?}): {e}",
                                    font.family
                                ),
                            }
                        }
                        Ok(None) => italic_unavailable |= style == FontStyle::Italic,
                        Err(e) => eprintln!(
                            "Error processing {} ({req_weight} {style:?}): {e}",
                            font.family
                        ),
                    }
                }
                used_fallback |= upright_written && italic_unavailable;
            }
            used_fallback
        })
        .reduce(|| false, |a, b| a || b);
    Ok(used_fallback)
}

/// The CSS request identifies the subset even if its internal name, weight,
/// or slant flags differ from the Google Fonts catalog variant.
pub(super) fn downloaded_variant(path: &Path) -> Option<(String, i32, fontdb::Style)> {
    let (prefix, family) = path.file_stem()?.to_str()?.split_once('_')?;
    let (weight, slant) = match prefix.strip_suffix('i') {
        Some(weight) => (weight, fontdb::Style::Italic),
        None => (prefix, fontdb::Style::Normal),
    };
    Some((
        urlencoding::decode(family).ok()?.into_owned(),
        weight.parse().ok()?,
        slant,
    ))
}

/// Locates the bundled `google_fonts_popularity.json`, searching dev paths and
/// the executable-relative resource directories, falling back to a dev path.
fn resolve_google_fonts_popularity_path() -> PathBuf {
    let mut roots = vec![
        PathBuf::from("src-tauri/resources"),
        PathBuf::from("resources"),
    ];

    if let Ok(resource_dir) = std::env::var("FONTCLUSTER_RESOURCE_DIR") {
        roots.push(PathBuf::from(resource_dir).join("resources"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            roots.push(exe_dir.join("../Resources/resources"));
            roots.push(exe_dir.join("resources"));
        }
    }

    roots
        .into_iter()
        .map(|root| root.join("google_fonts_popularity.json"))
        .find(|path| path.exists())
        .unwrap_or_else(|| PathBuf::from("resources/google_fonts_popularity.json"))
}
