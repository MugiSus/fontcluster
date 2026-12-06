//! Cosine scores for FontCLIP's 35 trained attribute prompts.
//! Rows are ordered alphabetically, matching the O'Donovan CSV header with
//! FontCLIP's untrained `capitals` and `monospace` attributes excluded.
//! The FP32 asset contains normalized encode_text("{attribute} font")
//! vectors from yukistavailable/FontCLIP (3d4c6af), official ViT-B/32 checkpoint,
//! with its text LoRA enabled (r=256, alpha=1024, Q/K/V/output).
use std::collections::BTreeMap;
use std::sync::LazyLock;

const DIM: usize = 512;
const ATTRIBUTE_COUNT: usize = 35;
pub const MODEL_ID: &str = "fontclip-vit-b32-v1";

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

pub fn attribute_scores(embedding: &[f32]) -> Option<BTreeMap<String, f32>> {
    if embedding.len() != DIM {
        return None;
    }
    let norm = embedding.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return None;
    }
    Some(
        ATTRIBUTES
            .iter()
            .zip(TEXT.chunks_exact(DIM))
            .map(|(attribute, row)| {
                let dot = row
                    .iter()
                    .zip(embedding)
                    .map(|(a, b)| a * b)
                    .sum::<f32>();
                ((*attribute).to_string(), dot / norm)
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attributes_are_sorted_and_exclude_untrained_prompts() {
        assert!(ATTRIBUTES.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(!ATTRIBUTES.contains(&"capitals"));
        assert!(!ATTRIBUTES.contains(&"monospace"));
    }

    #[test]
    fn returns_finite_cosine_scores_for_all_trained_attributes() {
        let mut vector = vec![0.0f32; DIM];
        vector[0] = 1.0;
        let scores = attribute_scores(&vector).expect("valid 512-d vector");
        assert_eq!(scores.len(), ATTRIBUTE_COUNT);
        for attribute in ATTRIBUTES {
            let score = scores
                .get(attribute)
                .copied()
                .expect("every trained attribute must be present");
            assert!(score.is_finite() && (-1.0001..=1.0001).contains(&score));
        }
    }

    #[test]
    fn rejects_invalid_length_and_zero_or_non_finite_vectors() {
        assert!(attribute_scores(&[]).is_none());
        assert!(attribute_scores(&vec![0.0f32; DIM - 1]).is_none());
        assert!(attribute_scores(&vec![0.0f32; DIM]).is_none());

        let mut nan_vec = vec![0.0f32; DIM];
        nan_vec[0] = f32::NAN;
        assert!(attribute_scores(&nan_vec).is_none());
    }
}
