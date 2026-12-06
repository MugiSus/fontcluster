//! CLIP text encoder inference for freeform custom attribute prompts.
//!
//! Uses HuggingFace `tokenizers` to load the bundle's `tokenizer.json` and
//! ONNX Runtime (`ort`) to run `text_model.onnx` on CPU, producing L2-normalized
//! 512-dimensional embeddings in the same space as the vision embeddings.

use crate::core::ModelBundle;
use crate::error::{AppError, Result};
use ndarray::Array2;
use ort::{
    inputs,
    session::{builder::GraphOptimizationLevel, Session},
    value::Tensor,
};
use std::collections::HashMap;
use tokenizers::{PaddingDirection, PaddingParams, PaddingStrategy, Tokenizer, TruncationParams};

const CLIP_CONTEXT_LENGTH: usize = 77;
const CLIP_EMBEDDING_DIM: usize = 512;
const CLIP_EOS_TOKEN_ID: u32 = 49407;

/// Owns a loaded CLIP text encoder ONNX session and its BPE tokenizer.
pub struct TextEncoder {
    session: Session,
    tokenizer: Tokenizer,
}

impl TextEncoder {
    /// Loads `text_model.onnx` and `tokenizer.json` from a validated [`ModelBundle`].
    pub fn new(model: &ModelBundle) -> Result<Self> {
        let Some((text_model_path, tokenizer_path)) = model.text_encoder_paths() else {
            return Err(AppError::Processing(format!(
                "Model '{}' does not include a text encoder (text_model.onnx + tokenizer.json) required for custom attributes",
                model.manifest.id
            )));
        };

        let mut tokenizer = Tokenizer::from_file(&tokenizer_path).map_err(|error| {
            AppError::Processing(format!(
                "Failed to load tokenizer {}: {error}",
                tokenizer_path.display()
            ))
        })?;
        // Ensure OpenAI CLIP's fixed 77-token context length with zero padding
        // after EOS (49407), matching `clip.tokenize` and `text_model.onnx`.
        let _ = tokenizer.with_truncation(Some(TruncationParams {
            max_length: CLIP_CONTEXT_LENGTH,
            ..Default::default()
        }));
        tokenizer.with_padding(Some(PaddingParams {
            strategy: PaddingStrategy::Fixed(CLIP_CONTEXT_LENGTH),
            direction: PaddingDirection::Right,
            pad_id: 0,
            pad_type_id: 0,
            pad_token: "!".to_string(),
            ..Default::default()
        }));

        let session = (|| -> std::result::Result<Session, ort::Error> {
            Session::builder()?
                .with_optimization_level(GraphOptimizationLevel::Level3)?
                .with_intra_threads(4)?
                .commit_from_file(&text_model_path)
        })()
        .map_err(|error| {
            AppError::Processing(format!(
                "Failed to load text encoder {}: {error}",
                text_model_path.display()
            ))
        })?;

        Ok(Self { session, tokenizer })
    }

    /// Encodes a batch of unique prompt strings into L2-normalized 512-D embeddings.
    pub fn encode_prompts(&mut self, prompts: &[String]) -> Result<HashMap<String, Vec<f32>>> {
        let mut unique: Vec<String> = Vec::new();
        for prompt in prompts {
            if !prompt.is_empty() && !unique.contains(prompt) {
                unique.push(prompt.clone());
            }
        }
        if unique.is_empty() {
            return Ok(HashMap::new());
        }

        let batch_size = unique.len();
        let mut token_matrix = Array2::<i64>::zeros((batch_size, CLIP_CONTEXT_LENGTH));
        for (row_idx, prompt) in unique.iter().enumerate() {
            let encoding = self
                .tokenizer
                .encode(prompt.as_str(), true)
                .map_err(|error| {
                    AppError::Processing(format!("Failed to tokenize prompt '{prompt}': {error}"))
                })?;
            let row = format_clip_token_row(encoding.get_ids());
            for (col_idx, value) in row.into_iter().enumerate() {
                token_matrix[(row_idx, col_idx)] = value;
            }
        }

        let input_tensor = Tensor::from_array(token_matrix).map_err(|error| {
            AppError::Processing(format!("Failed to build text input tensor: {error}"))
        })?;
        let outputs = self.session.run(inputs![input_tensor]).map_err(|error| {
            AppError::Processing(format!("Text encoder inference failed: {error}"))
        })?;
        if outputs.len() == 0 {
            return Err(AppError::Processing(
                "Text encoder produced no output tensors".into(),
            ));
        }

        let extracted = outputs[0].try_extract_array::<f32>().map_err(|error| {
            AppError::Processing(format!("Failed to extract text embeddings: {error}"))
        })?;
        let shape = extracted.shape();
        if shape.len() != 2 || shape[0] != batch_size || shape[1] != CLIP_EMBEDDING_DIM {
            return Err(AppError::Processing(format!(
                "Unexpected text embedding shape {:?}, expected [{batch_size}, {CLIP_EMBEDDING_DIM}]",
                shape
            )));
        }

        let flat: Vec<f32> = extracted.iter().copied().collect();
        let mut embeddings = HashMap::with_capacity(batch_size);
        for (idx, prompt) in unique.into_iter().enumerate() {
            let start = idx * CLIP_EMBEDDING_DIM;
            let normalized = normalize_embedding(&flat[start..start + CLIP_EMBEDDING_DIM])
                .ok_or_else(|| {
                    AppError::Processing(format!(
                        "Text encoder produced a non-finite or zero-norm embedding for '{prompt}'"
                    ))
                })?;
            embeddings.insert(prompt, normalized);
        }
        Ok(embeddings)
    }
}

/// Normalizes tokenized IDs to a fixed 77-element CLIP row (`int64`), ensuring
/// truncated inputs still terminate with `<|endoftext|>` (49407) so `argmax`
/// pooling selects the EOS token position.
fn format_clip_token_row(ids: &[u32]) -> [i64; CLIP_CONTEXT_LENGTH] {
    let mut row = [0_i64; CLIP_CONTEXT_LENGTH];
    let count = ids.len().min(CLIP_CONTEXT_LENGTH);
    for (slot, &id) in row.iter_mut().zip(ids.iter().take(count)) {
        *slot = i64::from(id);
    }
    // Truncation may drop EOS when a prompt exceeds 75 content tokens.
    if !row.contains(&i64::from(CLIP_EOS_TOKEN_ID)) {
        row[CLIP_CONTEXT_LENGTH - 1] = i64::from(CLIP_EOS_TOKEN_ID);
    }
    row
}

fn normalize_embedding(values: &[f32]) -> Option<Vec<f32>> {
    if values.len() != CLIP_EMBEDDING_DIM {
        return None;
    }
    let norm = values.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return None;
    }
    let inv = 1.0 / norm;
    let normalized: Vec<f32> = values.iter().map(|v| v * inv).collect();
    normalized.iter().all(|v| v.is_finite()).then_some(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_clip_token_row_pads_with_zeros_and_preserves_eos_on_truncation() {
        let short = format_clip_token_row(&[49406, 123, 456, 49407]);
        assert_eq!(short[0], 49406);
        assert_eq!(short[3], 49407);
        assert!(short[4..].iter().all(|&id| id == 0));

        let long_ids: Vec<u32> = (0..90).map(|i| i + 1).collect();
        let truncated = format_clip_token_row(&long_ids);
        assert_eq!(truncated[CLIP_CONTEXT_LENGTH - 1], i64::from(CLIP_EOS_TOKEN_ID));
    }

    #[test]
    fn normalize_embedding_scales_to_unit_norm_and_rejects_invalid_vectors() {
        let mut raw = vec![0.0f32; CLIP_EMBEDDING_DIM];
        raw[0] = 3.0;
        raw[1] = 4.0;
        let unit = normalize_embedding(&raw).expect("valid vector");
        assert!((unit[0] - 0.6).abs() < 1e-6);
        assert!((unit[1] - 0.8).abs() < 1e-6);

        assert!(normalize_embedding(&vec![0.0f32; CLIP_EMBEDDING_DIM]).is_none());
        assert!(normalize_embedding(&[1.0, 2.0]).is_none());
    }

    #[test]
    #[ignore = "requires an installed FontCLIP model bundle with text_model.onnx and tokenizer.json"]
    fn encoded_builtin_prompts_match_bundled_fontclip_embeddings() {
        let model = crate::core::resolve_model(crate::config::DEFAULT_MODEL_ID)
            .expect("installed FontCLIP model");
        let mut encoder = TextEncoder::new(&model).expect("text encoder loads");
        let prompts: Vec<String> = crate::core::fontclip_attributes::ATTRIBUTES
            .iter()
            .map(|attr| format!("{attr} font"))
            .collect();
        let encoded = encoder.encode_prompts(&prompts).expect("encode prompts");
        let raw = include_bytes!("../../resources/fontclip-prompt-embeddings.f32");
        let expected: Vec<f32> = raw
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();

        let mut min_cos = 1.0_f32;
        for (idx, prompt) in prompts.iter().enumerate() {
            let actual = encoded.get(prompt).expect("prompt embedding present");
            let reference = &expected[idx * CLIP_EMBEDDING_DIM..(idx + 1) * CLIP_EMBEDDING_DIM];
            let cos: f32 = actual.iter().zip(reference).map(|(a, b)| a * b).sum();
            min_cos = min_cos.min(cos);
            assert!(
                cos > 0.999,
                "prompt '{prompt}' cosine similarity too low: {cos}"
            );
        }
        println!("All 35 prompts matched bundled FontCLIP embeddings! min cosine = {min_cos:.6}");
    }
}
