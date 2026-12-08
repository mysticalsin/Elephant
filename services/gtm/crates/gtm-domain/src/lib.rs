// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Clean-room core domain crate for Elephant GTM (`services/gtm`).
//!
//! Contains canonical M1–M10 DTOs, live-send safety gates, cryptographic approval
//! binding and anti-rubber-stamping health evaluation, deterministic non-LLM
//! humanizer and compliance firewall, explainable 7-dimension fit scoring and
//! verbatim citation verification, untrusted-text fencing and 6-language
//! deterministic reply classification, email/LinkedIn warmup & pacing engines,
//! Kanban fractional indexing, A/B statistical significance testing, executive
//! ROI separation, and bounded zero-panic parsers for untrusted external payloads.

pub mod analytics;
pub mod approval;
pub mod classifier;
pub mod handoff;
pub mod humanizer;
pub mod pacing;
pub mod scoring;
pub mod types;

#[cfg(test)]
mod fuzz_parsers;

pub use analytics::*;
pub use approval::*;
pub use classifier::*;
pub use handoff::*;
pub use humanizer::*;
pub use pacing::*;
pub use scoring::*;
pub use types::*;
