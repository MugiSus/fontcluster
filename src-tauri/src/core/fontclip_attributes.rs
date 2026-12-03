//! Cosine scores for the original FontCLIP paper's 37 attribute prompts.
//! Rows are ordered alphabetically, matching the O'Donovan CSV header.
//! The FP32 asset contains normalized encode_text("This is a {attribute} font.")
//! vectors from yukistavailable/FontCLIP (3d4c6af), official ViT-B/32 checkpoint,
//! with its text LoRA enabled (r=256, alpha=1024, Q/K/V/output).
use std::sync::LazyLock;

const DIM: usize = 512;
pub const MODEL_ID: &str = "fontclip-vit-b32-v1";
const PROMPTS: &[u8; 37 * DIM * 4] =
    include_bytes!("../../resources/fontclip-prompt-embeddings.f32");

static TEXT: LazyLock<Vec<f32>> = LazyLock::new(|| {
    PROMPTS
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
});

pub fn attribute_scores(bytes: &[u8]) -> Option<Vec<f32>> {
    if bytes.len() != DIM * 4 {
        return None;
    }
    let image: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    let norm = image.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return None;
    }
    Some(
        TEXT.chunks_exact(DIM)
            .map(|row| row.iter().zip(&image).map(|(a, b)| a * b).sum::<f32>() / norm)
            .collect(),
    )
}
