//! Serialisable data model shared across the backend and the frontend.
//!
//! These types are the on-disk and over-the-wire representation of a session.
//! They are persisted as JSON (`config.json` inside a session directory, plus
//! per-font `meta.json`/`computed.json`) and serialised again when returned
//! from Tauri commands, so their field names and `serde` attributes are part
//! of the application's contract with the UI.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

/// Default model for new sessions and sessions created before model selection.
pub const DEFAULT_MODEL_ID: &str = "fontclip-vit-b32-int8-v2";

/// Text rendered into a sample image when the user has not chosen their own.
pub const DEFAULT_RENDERING_TEXT: &str = "A";
/// Font size, in pixels, used for sample rendering by default.
pub const DEFAULT_FONT_SIZE: f32 = 224.0;

/// Top-level, persisted description of a single clustering session.
///
/// This is the source of truth saved as `config.json`; `app_version` records
/// the version that created the session while `modified_app_version` tracks
/// the version of the last write, which together drive migration pruning.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionConfig {
    pub app_version: String,
    pub modified_app_version: String,
    pub session_id: String,
    /// User-given display name; empty means "untitled" and the UI falls back
    /// to the rendering sample text. Defaults for sessions written before the
    /// field existed.
    #[serde(default)]
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub modified_at: DateTime<Utc>,
    /// Families with a matching face, grouped by requested weight.
    pub discovered_fonts: HashMap<i32, Vec<String>>,
    pub algorithm: AlgorithmConfig,
    pub status: ProcessingStatus,
}

/// User-tunable parameters that fully determine a session's output.
///
/// Split by pipeline stage: sample rendering, vision vectorization, attribute
/// analysis, and clustering.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgorithmConfig {
    pub rendering: RenderingConfig,
    /// Vision-model feature extraction. Sessions written before this split use
    /// [`DEFAULT_MODEL_ID`].
    #[serde(default)]
    pub vectorizing: VectorizingConfig,
    /// Attribute profile scoring derived from extracted feature vectors.
    #[serde(default)]
    pub analysis: AnalysisConfig,
    pub clustering: ClusteringConfig,
}

/// Parameters controlling vision-model feature extraction (`vector.bin`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VectorizingConfig {
    /// Stable model identifier declared by its release bundle.
    pub model_id: String,
}

impl Default for VectorizingConfig {
    fn default() -> Self {
        Self {
            model_id: DEFAULT_MODEL_ID.to_string(),
        }
    }
}

/// One ordered attribute entry in [`AnalysisConfig`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AttributeAxisConfig {
    /// Built-in FontCLIP attribute id (or custom prompt text in the future).
    pub id: String,
    /// Whether this attribute is scored into `computed.json` and plotted.
    /// Disabled attributes persist as `null`.
    #[serde(default = "default_attribute_enabled")]
    pub enabled: bool,
}

fn default_attribute_enabled() -> bool {
    true
}

pub fn default_analysis_attributes() -> Vec<AttributeAxisConfig> {
    crate::core::fontclip_attributes::ATTRIBUTES
        .iter()
        .map(|&id| AttributeAxisConfig {
            id: id.to_string(),
            enabled: true,
        })
        .collect()
}

/// Parameters controlling attribute analysis derived from `vector.bin`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnalysisConfig {
    /// Ordered list of attributes to score and display in attribute profiles.
    #[serde(default = "default_analysis_attributes")]
    pub attributes: Vec<AttributeAxisConfig>,
}

impl Default for AnalysisConfig {
    fn default() -> Self {
        Self {
            attributes: default_analysis_attributes(),
        }
    }
}

/// Parameters controlling which fonts are sampled and how they are drawn.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RenderingConfig {
    /// Glyphs rendered into each sample image.
    pub text: String,
    /// Explicit selections. An empty list samples weight 400.
    pub weights: Vec<i32>,
    /// Font styles to sample per family. Sessions written before italic
    /// support default to upright only.
    #[serde(default)]
    pub styles: Vec<FontStyle>,
    /// Which corpus of fonts to draw from.
    pub font_set: FontSet,
    /// Rendering size in pixels.
    pub font_size: f32,
}

impl Default for RenderingConfig {
    fn default() -> Self {
        Self {
            text: DEFAULT_RENDERING_TEXT.to_string(),
            weights: Vec::new(),
            styles: Vec::new(),
            font_set: FontSet::default(),
            font_size: DEFAULT_FONT_SIZE,
        }
    }
}

impl RenderingConfig {
    pub fn effective_weights(&self) -> &[i32] {
        if self.weights.is_empty() {
            &[400]
        } else {
            &self.weights
        }
    }

    pub fn effective_styles(&self) -> &[FontStyle] {
        if self.styles.is_empty() {
            &[FontStyle::Normal]
        } else {
            &self.styles
        }
    }
}

/// Upright or italic, as requested in [`RenderingConfig::styles`] and as
/// recorded per font in [`FontMetadata::font_style`].
///
/// `Italic` also covers faces that only declare an oblique slant.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FontStyle {
    #[default]
    Normal,
    Italic,
}

impl FontStyle {
    /// In preference order, so a true italic wins over oblique.
    pub fn face_styles(self) -> &'static [fontdb::Style] {
        match self {
            Self::Normal => &[fontdb::Style::Normal],
            Self::Italic => &[fontdb::Style::Italic, fontdb::Style::Oblique],
        }
    }
}

/// Corpus of fonts a session draws from.
///
/// `SystemFonts` enumerates fonts installed on the machine; the `GoogleFonts*`
/// variants download the most popular families from Google Fonts, capped at
/// the indicated count (`All` downloads every match).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum FontSet {
    SystemFonts,
    GoogleFontsPopular100,
    GoogleFontsPopular200,
    GoogleFontsPopular300,
    GoogleFontsPopular500,
    GoogleFontsPopular1000,
    GoogleFontsPopular1500,
    GoogleFontsAll,
}

impl Default for FontSet {
    fn default() -> Self {
        Self::SystemFonts
    }
}

/// Feature source fed into the agglomerative clustering stage.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ClusteringSource {
    /// Raw 512-D vision embeddings (`vector.bin`).
    #[default]
    RawVector,
    /// Enabled attribute scores persisted in `computed.analysis.attributes`.
    AnalyzedAttributes,
}

/// Parameters for the agglomerative clustering stage.
///
/// `distance_threshold` and `target_cluster_count` are alternative stop
/// criteria for cutting the dendrogram; a positive `target_cluster_count`
/// takes precedence (see [`crate::core::clusterer`]).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ClusteringConfig {
    /// Feature source to cluster from (defaults to `raw_vector` for legacy sessions).
    #[serde(default)]
    pub source: ClusteringSource,
    /// Standardize each analyzed attribute across fonts before clustering.
    #[serde(default = "default_enabled")]
    pub enable_z_scoring: bool,
    /// Linkage method used to merge clusters.
    pub method: ClusteringMethod,
    /// Whether analyzer embeddings are PCA-reduced before clustering.
    ///
    /// Defaults to `true` for sessions written before this switch existed,
    /// preserving their historical preprocessing behavior.
    #[serde(default = "default_enabled")]
    pub enable_preprocess_pca: bool,
    /// Number of PCA dimensions feature vectors are reduced to before
    /// distances are computed. Ignored when [`Self::enable_preprocess_pca`] is
    /// `false`.
    pub preprocessing_dimensions: usize,
    /// Maximum linkage distance at which clusters stop merging.
    pub distance_threshold: f32,
    /// Desired final cluster count; `0` means "use `distance_threshold`".
    pub target_cluster_count: usize,
    /// Master switch for attribute emphasis. When `false`, [`Self::emphasis`] is
    /// ignored while building the clustering features (the levels are kept so a
    /// disabled run does not discard them). Defaults to `true` when absent so
    /// sessions written before this field applied their emphasis unchanged.
    #[serde(default = "default_enabled")]
    pub enable_attribute_emphasis: bool,
    /// Per-attribute emphasis applied when building the clustering features,
    /// keyed by O'Donovan attribute name (e.g. `"serif"`, `"attention-grabbing"`).
    /// Only non-zero levels are stored; a missing key means no emphasis. Empty by
    /// default so older sessions load unchanged.
    ///
    /// A non-zero level (`-4..=4`) pulls that attribute's direction out of the
    /// embedding and re-appends it as an explicit, standardised clustering axis
    /// whose strength is `reference * 2^level` — `reference` being the typical
    /// base-axis spread (see [`crate::core::clusterer::build_cluster_features`]).
    /// So `±1–2` nudge grouping toward the attribute without unbalancing the tree,
    /// `±3–4` make it dominate, and negatives shrink it so fonts group as if the
    /// attribute were ignored. Directions come from `attribute_directions.json`
    /// beside the model.
    #[serde(default)]
    pub emphasis: BTreeMap<String, i8>,
}

fn default_enabled() -> bool {
    true
}

/// Linkage criteria supported by the clustering stage, mirroring
/// [`kodama::Method`](https://docs.rs/kodama).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ClusteringMethod {
    Single,
    Complete,
    #[default]
    Average,
    Weighted,
    Ward,
    Centroid,
    Median,
}

impl Default for ClusteringConfig {
    fn default() -> Self {
        Self {
            source: ClusteringSource::RawVector,
            enable_z_scoring: true,
            method: ClusteringMethod::Complete,
            enable_preprocess_pca: true,
            preprocessing_dimensions: 64,
            distance_threshold: 0.25,
            target_cluster_count: 0,
            enable_attribute_emphasis: false,
            emphasis: BTreeMap::new(),
        }
    }
}

/// The furthest pipeline stage a session has completed.
///
/// The job pipeline advances strictly through these in order, so the value
/// also acts as a resume point when re-running an unfinished session.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum ProcessStatus {
    #[default]
    Empty,
    Rendered,
    Vectorized,
    Analyzed,
    Clustered,
}

/// Runtime status of a session: how far it has progressed and per-stage
/// progress for display.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProcessingStatus {
    pub process_status: ProcessStatus,
    /// Number of clusters produced by the last clustering run.
    pub clusters_amount: usize,
    /// Number of samples that took part in the last clustering run.
    pub samples_amount: usize,
    /// Free statistics captured by the last clustering run. Empty until a run
    /// completes; `#[serde(default)]` keeps `config.json` files written before
    /// this field existed loadable.
    #[serde(default)]
    pub clustering_stats: ClusteringStats,
    pub progress: ProcessingProgress,
}

/// By-product statistics of a single clustering run, persisted alongside the
/// cluster/sample counts on [`ProcessingStatus`].
///
/// Every field is something the clustering stage already computes and would
/// otherwise discard, recorded so the UI (and future auto-tuning) can inspect
/// run quality without re-clustering. Centroids and heights live in the
/// **unit-diameter PCA space** the clustering ran in (PCA scores rescaled so
/// the largest pairwise distance is 1) — not the 2-D layout space drawn on
/// the graph.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ClusteringStats {
    /// Per-cluster statistics, ordered by cluster id (matching each font's
    /// [`ClusteringData::k`]).
    pub clusters: Vec<ClusterStat>,
    /// Linkage height of the last merge applied before the dendrogram was cut;
    /// `0.0` when no merges were applied.
    pub cut_height: f32,
    /// Dissimilarity of every merge in the full dendrogram, in linkage order.
    /// Lets the UI inspect the gap/elbow around the cut without re-clustering.
    pub merge_heights: Vec<f32>,
}

/// One merge step of the full clustering dendrogram.
///
/// `left`/`right` follow the usual linkage-matrix convention: an index below
/// the leaf count refers to a leaf of [`DendrogramData::ids`]; an index at or
/// above it refers to the cluster created by merge step `index - leaf count`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DendrogramMerge {
    pub left: usize,
    pub right: usize,
    /// Dissimilarity at which the two clusters merged, in the unit-diameter
    /// PCA space the clustering ran in.
    pub height: f32,
    /// Leaf index of the merged cluster's representative: of the two
    /// children's representatives, the one closer to the merged centroid (an
    /// incremental medoid approximation).
    pub representative: usize,
}

/// The full dendrogram of a clustering run, persisted as `dendrogram.json`
/// next to `config.json` inside the session directory.
///
/// Unlike [`ClusteringStats::merge_heights`] (heights only, kept on the
/// session status for run inspection), this records the complete merge tree so
/// the UI can draw the parent-child structure over the graph.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DendrogramData {
    /// Font ids (sample directory names) in leaf-index order; leaf node `i` is
    /// `ids[i]`. Visual order comes from a left-first traversal of `merges`.
    pub ids: Vec<String>,
    /// Every merge in linkage order (ascending dissimilarity).
    pub merges: Vec<DendrogramMerge>,
}

/// Free per-cluster facts recorded for each cluster a run produces.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClusterStat {
    /// Number of fonts assigned to this cluster.
    pub size: usize,
    /// Cluster centroid in the unit-diameter PCA space the clustering ran in.
    pub centroid: Vec<f32>,
    /// Largest internal merge height within this cluster (its dendrogram
    /// diameter); `0.0` for singletons.
    pub diameter: f32,
    /// Direction of this cluster's contiguous arc in the final circular
    /// dendrogram order, in radians over `[0, 2π)`.
    pub cluster_angle: f32,
    /// Palette slot to draw this cluster in, assigned so clusters whose arcs
    /// touch on the radial dendrogram ring never share a slot.
    pub color_index: usize,
}

/// Progress fractions for each pipeline stage, persisted so the UI can render
/// progress bars without subscribing to live events.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ProcessingProgress {
    pub rendering: ProgressSection,
    #[serde(default)]
    pub vectorizing: ProgressSection,
    #[serde(default)]
    pub analysis: ProgressSection,
    pub clustering: ProgressSection,
}

/// A single `numerator / denominator` progress fraction.
///
/// `denominator` defaults to `1` (rather than `0`) so a freshly created
/// section reads as `0/1` and never divides by zero in the UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProgressSection {
    pub numerator: usize,
    pub denominator: usize,
}

impl Default for ProgressSection {
    fn default() -> Self {
        Self {
            numerator: 0,
            denominator: 1,
        }
    }
}

/// Identifies a pipeline stage when updating its [`ProgressSection`].
///
/// Unlike [`ProcessStatus`] this is an in-memory selector and is never
/// serialised.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressStage {
    Rendering,
    Vectorizing,
    Analysis,
    Clustering,
}

/// Per-font results produced by the pipeline, persisted as `computed.json`.
///
/// Every field is optional because it is filled in by a different stage; a
/// font may legitimately have, say, a rendered sample but no clustering yet.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ComputedData {
    /// The text that was actually rendered for this font's sample.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rendered_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub analysis: Option<AnalysisData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clustering: Option<ClusteringData>,
}

/// Per-font results produced by the analysis stage.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AnalysisData {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attributes: Option<AttributeScores>,
}

/// Attribute cosine scores derived from a font's analysis embedding.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AttributeScores {
    /// Built-in FontCLIP attribute scores keyed by attribute id.
    /// Disabled attributes serialize as `null`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub default: BTreeMap<String, Option<f32>>,
    /// User-defined prompt scores keyed by prompt string.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub custom: BTreeMap<String, Option<f32>>,
}

/// Per-font results assigned by the clustering stage.
///
/// Everything here is a free by-product of the dendrogram replay that derives
/// `k`, its dendrogram angle, and the cluster's palette slot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClusteringData {
    /// Zero-based cluster index.
    pub k: i32,
    /// Linkage height at which this font first merged into a larger node in
    /// the full dendrogram — its isolation in the unit-diameter PCA space the
    /// clustering ran in. Higher means more of an outlier; `0.0` for a lone
    /// point.
    #[serde(default)]
    pub join_height: f32,
    /// This leaf's position in the final circular dendrogram order, in radians
    /// over `[0, 2π)`.
    pub leaf_angle: f32,
    /// Direction of this font's cluster in that order. Every font with the
    /// same `k` has the same cluster angle.
    pub cluster_angle: f32,
    /// Palette slot of this font's cluster (its [`ClusterStat::color_index`]),
    /// stamped per font so drawables read the color without a cluster lookup.
    pub color_index: usize,
    /// 2-D scatter coordinate of this font: the clustering feature matrix
    /// (attribute emphasis included) reduced to two principal components, each
    /// axis standardised to zero mean / unit variance. `None` for sessions
    /// clustered before this field existed — the scatter layout is unavailable
    /// until they re-cluster.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub two: Option<[f32; 2]>,
}

/// Descriptive metadata extracted from a single font face.
///
/// Persisted as `meta.json` and also sent to the UI. `safe_name` is the
/// filesystem-safe identifier used as the per-font directory name; the
/// localised `*_names`/`publishers`/`designers` maps are keyed by BCP-47
/// language tag (with `"und"` for entries that declare no language).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontMetadata {
    pub source: FontSource,
    pub safe_name: String,
    pub font_name: String,
    pub family_name: String,
    pub family_names: HashMap<String, String>,
    pub preferred_family_names: HashMap<String, String>,
    pub style_name: String,
    pub style_names: HashMap<String, String>,
    pub preferred_style_names: HashMap<String, String>,
    pub publishers: HashMap<String, String>,
    pub designers: HashMap<String, String>,
    pub copyright: Option<String>,
    pub trademark: Option<String>,
    pub version: Option<String>,
    pub postscript_name: Option<String>,
    pub description: Option<String>,
    pub vendor_url: Option<String>,
    pub designer_url: Option<String>,
    pub sample_text: Option<String>,
    pub weight: i32,
    /// Style of the sampled face. Older metadata defaults to upright.
    #[serde(default)]
    pub font_style: FontStyle,
    pub weights: Vec<String>,
    pub font_index: u32,
}

/// Where a font face originated, which decides how it is re-loaded for
/// preview rendering (system lookup vs. on-demand Google Fonts download).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FontSource {
    #[default]
    System,
    GoogleFonts,
}

/// A font's metadata paired with any results computed for it so far.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontData {
    pub meta: FontMetadata,
    pub computed: Option<ComputedData>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn algorithm_config_without_vectorizing_or_analysis_uses_defaults() {
        let mut serialized = serde_json::to_value(AlgorithmConfig::default()).unwrap();
        serialized.as_object_mut().unwrap().remove("vectorizing");
        serialized.as_object_mut().unwrap().remove("analysis");

        let parsed: AlgorithmConfig = serde_json::from_value(serialized).unwrap();
        assert_eq!(parsed.vectorizing.model_id, DEFAULT_MODEL_ID);
        assert_eq!(
            parsed.analysis.attributes.len(),
            crate::core::fontclip_attributes::ATTRIBUTES.len()
        );
        assert!(parsed.analysis.attributes.iter().all(|attr| attr.enabled));

        // Legacy v1.2/v1.3 configs stored `analysis: { "model_id": ... }` without `vectorizing`.
        let legacy: AlgorithmConfig = serde_json::from_value(serde_json::json!({
            "rendering": RenderingConfig::default(),
            "analysis": { "model_id": DEFAULT_MODEL_ID },
            "clustering": ClusteringConfig::default(),
        }))
        .unwrap();
        assert_eq!(legacy.vectorizing.model_id, DEFAULT_MODEL_ID);
        assert_eq!(
            legacy.analysis.attributes.len(),
            crate::core::fontclip_attributes::ATTRIBUTES.len()
        );
    }

    #[test]
    fn clustering_config_without_preprocess_switch_keeps_pca_enabled() {
        let mut serialized = serde_json::to_value(ClusteringConfig::default()).unwrap();
        serialized
            .as_object_mut()
            .unwrap()
            .remove("enable_preprocess_pca");

        let parsed: ClusteringConfig = serde_json::from_value(serialized).unwrap();
        assert!(parsed.enable_preprocess_pca);
        assert_eq!(parsed.source, ClusteringSource::RawVector);
    }

    #[test]
    fn clustering_config_defaults_and_roundtrips_source() {
        let mut serialized = serde_json::to_value(ClusteringConfig::default()).unwrap();
        serialized.as_object_mut().unwrap().remove("source");
        let parsed: ClusteringConfig = serde_json::from_value(serialized).unwrap();
        assert_eq!(parsed.source, ClusteringSource::RawVector);

        let analyzed = ClusteringConfig {
            source: ClusteringSource::AnalyzedAttributes,
            ..ClusteringConfig::default()
        };
        let value = serde_json::to_value(&analyzed).unwrap();
        assert_eq!(value["source"], "analyzed_attributes");
        let roundtripped: ClusteringConfig = serde_json::from_value(value).unwrap();
        assert_eq!(roundtripped.source, ClusteringSource::AnalyzedAttributes);
    }

    #[test]
    fn computed_data_roundtrips_analysis_attributes_and_reads_legacy_json() {
        let legacy: ComputedData =
            serde_json::from_str(r#"{"rendered_text":"Aa"}"#).expect("legacy computed.json");
        assert!(legacy.analysis.is_none());

        let mut default_scores = BTreeMap::new();
        default_scores.insert("angular".to_string(), Some(0.25));
        default_scores.insert("boring".to_string(), None);
        let mut custom_scores = BTreeMap::new();
        custom_scores.insert("retro poster".to_string(), Some(0.75));
        let computed = ComputedData {
            rendered_text: Some("Aa".to_string()),
            analysis: Some(AnalysisData {
                attributes: Some(AttributeScores {
                    default: default_scores,
                    custom: custom_scores,
                }),
            }),
            clustering: None,
        };
        let value = serde_json::to_value(&computed).unwrap();
        assert_eq!(value["analysis"]["attributes"]["default"]["angular"], 0.25);
        assert!(value["analysis"]["attributes"]["default"]["boring"].is_null());
        assert_eq!(
            value["analysis"]["attributes"]["custom"]["retro poster"],
            0.75
        );
        let parsed: ComputedData = serde_json::from_value(value).unwrap();
        let attrs = parsed.analysis.unwrap().attributes.unwrap();
        assert_eq!(attrs.default.get("angular"), Some(&Some(0.25)));
        assert_eq!(attrs.default.get("boring"), Some(&None));
        assert_eq!(attrs.custom.get("retro poster"), Some(&Some(0.75)));
    }
}

impl FontMetadata {
    /// Builds the filesystem-safe identifier for a `(family, weight, style)`.
    ///
    /// The weight is prefixed — with an `i` marker for italics, e.g.
    /// `700i_Inter` — and path separators in the family name are replaced
    /// with underscores so the result is safe to use as a directory name and
    /// as a stable map key. Upright names keep the pre-italic `700_Inter`
    /// form. Marking the weight rather than suffixing the family keeps names
    /// unique even for families whose own name ends in "Italic".
    pub fn generate_safe_name(family: &str, weight: i32, style: FontStyle) -> String {
        let style_marker = match style {
            FontStyle::Normal => "",
            FontStyle::Italic => "i",
        };
        format!(
            "{}{}_{}",
            weight,
            style_marker,
            family
                .replace(' ', "_")
                .replace('/', "_")
                .replace('\\', "_")
        )
    }
}

/// Inputs handed to [`crate::rendering::FontRenderer`] for a render pass.
///
/// Unlike the other types here this is purely in-memory plumbing and is never
/// serialised; `output_dir` is the session directory under which `samples/`
/// is written.
#[derive(Debug, Clone)]
pub struct RenderConfig {
    pub text: String,
    pub font_size: f32,
    pub output_dir: PathBuf,
}
