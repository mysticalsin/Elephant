// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Deterministic `OpenAPI` 3.1 contract generator for Elephant GTM core.
//!
//! Usage:
//! - `gtm-openapi` -> writes pretty deterministic JSON to stdout
//! - `gtm-openapi --out <path>` -> writes pretty deterministic JSON to `<path>`

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use gtm_http::openapi::GtmApiDoc;
use utoipa::OpenApi as _;

fn parse_out_path() -> Result<Option<PathBuf>> {
    let mut args = std::env::args().skip(1);
    match args.next().as_deref() {
        None => Ok(None),
        Some("--out") => {
            let path = args
                .next()
                .context("expected file path after `--out`")?;
            Ok(Some(PathBuf::from(path)))
        }
        Some(other) => bail!("unexpected argument `{other}` (expected `--out <path>`)"),
    }
}

fn main() -> Result<()> {
    let out_path = parse_out_path()?;
    let doc = GtmApiDoc::openapi();
    let mut json = serde_json::to_string_pretty(&doc)
        .context("failed to serialize GtmApiDoc OpenAPI 3.1 JSON")?;
    json.push('\n');

    match out_path {
        Some(path) => {
            if let Some(parent) = path.parent()
                && !parent.as_os_str().is_empty()
            {
                fs::create_dir_all(parent).with_context(|| {
                    format!("failed to create parent directory `{}`", parent.display())
                })?;
            }
            fs::write(&path, json)
                .with_context(|| format!("failed to write OpenAPI JSON to `{}`", path.display()))?;
        }
        None => {
            print!("{json}");
        }
    }

    Ok(())
}
