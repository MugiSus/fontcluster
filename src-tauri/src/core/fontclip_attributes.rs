//! Cosine scores for FontCLIP's 35 trained attribute prompts.
//! Rows are ordered alphabetically, matching the O'Donovan CSV header with
//! FontCLIP's untrained `capitals` and `monospace` attributes excluded.
//! The FP32 asset contains normalized encode_text("{attribute} font")
//! vectors from yukistavailable/FontCLIP (3d4c6af), official ViT-B/32 checkpoint,
//! with its text LoRA enabled (r=256, alpha=1024, Q/K/V/output).
use crate::config::AttributeAxisConfig;
use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

const DIM: usize = 512;
const ATTRIBUTE_COUNT: usize = 35;
pub const MODEL_ID: &str = "fontclip-vit-b32-v1";

/// True when `model_id` belongs to the FontCLIP ViT-B/32 family whose embedding
/// space matches the bundled 35 prompt vectors.
pub fn supports_model(model_id: &str) -> bool {
    model_id == MODEL_ID || model_id.starts_with("fontclip-vit-b32-")
}

pub const ATTRIBUTES: [&str; ATTRIBUTE_COUNT] = [
    "angular",
    "artistic",
    "attention-grabbing",
    "attractive",
    "bad",
    "boring",
    "calm",
    "charming",
    "clumsy",
    "complex",
    "cursive",
    "delicate",
    "disorderly",
    "display",
    "dramatic",
    "formal",
    "fresh",
    "friendly",
    "gentle",
    "graceful",
    "happy",
    "italic",
    "legible",
    "modern",
    "playful",
    "pretentious",
    "serif",
    "sharp",
    "sloppy",
    "soft",
    "strong",
    "technical",
    "thin",
    "warm",
    "wide",
];

const PROMPTS: &[u8; ATTRIBUTE_COUNT * DIM * 4] =
    include_bytes!("../../resources/fontclip-prompt-embeddings.f32");

static TEXT: LazyLock<Vec<f32>> = LazyLock::new(|| {
    PROMPTS
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
});

/// True when `id` is one of the 35 built-in FontCLIP attribute axes.
pub fn is_builtin(id: &str) -> bool {
    ATTRIBUTES.binary_search(&id).is_ok()
}

/// Computes cosine scores for built-in attributes according to `selected`.
///
/// Enabled built-in attributes receive `Some(score)`. Built-in attributes that
/// are disabled (or omitted from `selected`) receive `None`, which serializes
/// as `null` in `computed.json`.
pub fn attribute_scores_for(
    embedding: &[f32],
    selected: &[AttributeAxisConfig],
) -> Option<BTreeMap<String, Option<f32>>> {
    if embedding.len() != DIM {
        return None;
    }
    let norm = embedding.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return None;
    }
    let enabled_by_id: HashMap<&str, bool> = selected
        .iter()
        .map(|attr| (attr.id.as_str(), attr.enabled))
        .collect();
    Some(
        ATTRIBUTES
            .iter()
            .zip(TEXT.chunks_exact(DIM))
            .map(|(&attribute, row)| {
                let is_enabled = enabled_by_id.get(attribute).copied().unwrap_or(false);
                let score = is_enabled.then(|| {
                    let dot = row
                        .iter()
                        .zip(embedding)
                        .map(|(a, b)| a * b)
                        .sum::<f32>();
                    dot / norm
                });
                (attribute.to_string(), score)
            })
            .collect(),
    )
}

/// Computes cosine scores for custom (non-builtin) attributes according to `selected`.
///
/// Enabled custom attributes receive `Some(score)` using their unit-normalized
/// text embedding from `custom_embeddings`. Disabled custom attributes receive
/// `None` (`null` in `computed.json`).
pub fn custom_attribute_scores_for(
    embedding: &[f32],
    selected: &[AttributeAxisConfig],
    custom_embeddings: &HashMap<String, Vec<f32>>,
) -> Option<BTreeMap<String, Option<f32>>> {
    if embedding.len() != DIM {
        return None;
    }
    let norm = embedding.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return None;
    }
    let mut scores = BTreeMap::new();
    for attr in selected {
        if is_builtin(&attr.id) {
            continue;
        }
        let score = if attr.enabled {
            custom_embeddings
                .get(&attr.id)
                .filter(|row| row.len() == DIM)
                .map(|row| {
                    let dot: f32 = row.iter().zip(embedding).map(|(a, b)| a * b).sum();
                    dot / norm
                })
        } else {
            None
        };
        scores.insert(attr.id.clone(), score);
    }
    Some(scores)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::default_analysis_attributes;

    #[test]
    fn attributes_are_sorted_and_exclude_untrained_prompts() {
        assert!(ATTRIBUTES.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(!ATTRIBUTES.contains(&"capitals"));
        assert!(!ATTRIBUTES.contains(&"monospace"));
    }

    #[test]
    fn returns_finite_cosine_scores_and_nulls_disabled_attributes() {
        let mut vector = vec![0.0f32; DIM];
        vector[0] = 1.0;
        let mut selected = default_analysis_attributes();
        selected[0].enabled = false; // "angular"
        let scores = attribute_scores_for(&vector, &selected).expect("valid 512-d vector");
        assert_eq!(scores.len(), ATTRIBUTE_COUNT);
        assert_eq!(scores.get("angular"), Some(&None));
        for &attribute in &ATTRIBUTES[1..] {
            let score = scores
                .get(attribute)
                .and_then(|v| *v)
                .expect("enabled attribute must have a score");
            assert!(score.is_finite() && (-1.0001..=1.0001).contains(&score));
        }
    }

    #[test]
    fn rejects_invalid_length_and_zero_or_non_finite_vectors() {
        let selected = default_analysis_attributes();
        assert!(attribute_scores_for(&[], &selected).is_none());
        assert!(attribute_scores_for(&vec![0.0f32; DIM - 1], &selected).is_none());
        assert!(attribute_scores_for(&vec![0.0f32; DIM], &selected).is_none());

        let mut nan_vec = vec![0.0f32; DIM];
        nan_vec[0] = f32::NAN;
        assert!(attribute_scores_for(&nan_vec, &selected).is_none());
    }

    #[test]
    fn custom_attribute_scores_compute_enabled_and_null_disabled() {
        let mut image_vec = vec![0.0f32; DIM];
        image_vec[0] = 2.0;

        let mut text_vec = vec![0.0f32; DIM];
        text_vec[0] = 1.0;

        let selected = vec![
            AttributeAxisConfig {
                id: "serif".to_string(),
                enabled: true,
            },
            AttributeAxisConfig {
                id: "retro poster".to_string(),
                enabled: true,
            },
            AttributeAxisConfig {
                id: "cyberpunk".to_string(),
                enabled: false,
            },
        ];
        let custom_embeddings = HashMap::from([("retro poster".to_string(), text_vec)]);
        let scores = custom_attribute_scores_for(&image_vec, &selected, &custom_embeddings)
            .expect("valid embedding");

        assert!(!scores.contains_key("serif"));
        assert!((scores.get("retro poster").unwrap().unwrap() - 1.0).abs() < 1e-6);
        assert_eq!(scores.get("cyberpunk"), Some(&None));
    }
}
