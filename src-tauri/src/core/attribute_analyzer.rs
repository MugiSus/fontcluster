//! Attribute analysis stage: scores each vectorized font's `vector.bin`
//! embedding against the configured attribute axes and persists the results in
//! `computed.json`.
use crate::commands::progress::progress_events;
use crate::config::{AnalysisData, AttributeScores, ProcessStatus, ProgressStage};
use crate::core::fontclip_attributes;
use crate::core::session::{load_computed_data, save_computed_data};
use crate::core::text_encoder::TextEncoder;
use crate::core::{AppState, EventSink, ModelBundle};
use crate::error::{AppError, Result};
use bytemuck;
use std::collections::HashMap;
use std::fs;
use std::sync::atomic::Ordering;

/// Projects every vectorized font embedding in the active session onto the
/// configured attribute axes, writing `computed.analysis.attributes` into each
/// sample's `computed.json`.
///
/// Built-in FontCLIP attributes use the bundled prompt embeddings without
/// loading ONNX Runtime. Enabled custom prompts are encoded once per run using
/// the model bundle's `text_model.onnx` and `tokenizer.json`.
pub async fn analyze_attributes(
    events: &impl EventSink,
    state: &AppState,
    model: Option<&ModelBundle>,
) -> Result<()> {
    let session_dir = state.get_session_dir()?;
    let (model_id, attributes) = {
        let guard = state
            .current_session
            .lock()
            .map_err(|_| AppError::Processing("Lock poisoned".into()))?;
        let session = guard
            .as_ref()
            .ok_or_else(|| AppError::Processing("No active session".into()))?;
        (
            session.algorithm.vectorizing.model_id.clone(),
            session.algorithm.analysis.attributes.clone(),
        )
    };

    let samples_dir = session_dir.join("samples");
    let mut sample_ids = Vec::new();
    if samples_dir.exists() {
        for entry in fs::read_dir(&samples_dir)? {
            let path = entry?.path();
            if path.is_dir() {
                if let Some(safe_name) = path.file_name().and_then(|name| name.to_str()) {
                    sample_ids.push(safe_name.to_string());
                }
            }
        }
    }

    progress_events::reset_progress(events, state, ProgressStage::Analysis);
    progress_events::set_progress_denominator(
        events,
        state,
        ProgressStage::Analysis,
        sample_ids.len() as i32,
    );

    let is_fontclip = fontclip_attributes::supports_model(&model_id);
    let enabled_custom_prompts: Vec<String> = attributes
        .iter()
        .filter(|attr| attr.enabled && !fontclip_attributes::is_builtin(&attr.id))
        .map(|attr| attr.id.clone())
        .collect();
    let model_owned = model.cloned();
    let state_clone = state.clone();
    let events_clone = events.clone();
    tokio::task::spawn_blocking(move || -> Result<()> {
        let custom_embeddings: HashMap<String, Vec<f32>> = if !enabled_custom_prompts.is_empty() {
            let bundle = model_owned.as_ref().ok_or_else(|| {
                AppError::Processing(
                    "Custom attributes require an installed model bundle with text_model.onnx and tokenizer.json"
                        .into(),
                )
            })?;
            let mut encoder = TextEncoder::new(bundle)?;
            encoder.encode_prompts(&enabled_custom_prompts)?
        } else {
            HashMap::new()
        };

        let mut pending_progress = 0;
        for safe_name in sample_ids {
            if state_clone.is_cancelled.load(Ordering::Relaxed) {
                break;
            }
            let vector_path = samples_dir.join(&safe_name).join("vector.bin");
            let mut computed = load_computed_data(&session_dir, &safe_name).unwrap_or_default();
            if vector_path.exists() {
                let bytes = fs::read(&vector_path).map_err(|error| {
                    AppError::Io(format!(
                        "Failed to read vector {}: {error}",
                        vector_path.display()
                    ))
                })?;
                if bytes.len() % std::mem::size_of::<f32>() == 0 {
                    let embedding: Vec<f32> = bytemuck::cast_slice(&bytes).to_vec();
                    let default = if is_fontclip {
                        fontclip_attributes::attribute_scores_for(&embedding, &attributes)
                    } else {
                        Some(Default::default())
                    };
                    let custom = fontclip_attributes::custom_attribute_scores_for(
                        &embedding,
                        &attributes,
                        &custom_embeddings,
                    );
                    computed.analysis = match (default, custom) {
                        (Some(default), Some(custom))
                            if !default.is_empty() || !custom.is_empty() =>
                        {
                            Some(AnalysisData {
                                attributes: Some(AttributeScores { default, custom }),
                            })
                        }
                        _ => None,
                    };
                } else {
                    computed.analysis = None;
                }
            } else {
                computed.analysis = None;
            }
            save_computed_data(&session_dir, &safe_name, &computed)?;
            pending_progress += 1;
            if pending_progress >= 32 {
                progress_events::increase_numerator(
                    &events_clone,
                    &state_clone,
                    ProgressStage::Analysis,
                    pending_progress,
                );
                pending_progress = 0;
            }
        }
        if pending_progress > 0 {
            progress_events::increase_numerator(
                &events_clone,
                &state_clone,
                ProgressStage::Analysis,
                pending_progress,
            );
        }
        Ok(())
    })
    .await
    .map_err(|error| AppError::Processing(error.to_string()))??;

    if state.is_cancelled.load(Ordering::Relaxed) {
        return Ok(());
    }

    state.update_status(|status| status.process_status = ProcessStatus::Analyzed)?;
    Ok(())
}
