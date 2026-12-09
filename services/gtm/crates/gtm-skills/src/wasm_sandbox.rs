// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Zero-capability WebAssembly sandbox for deterministic GTM scoring skills.
//!
//! Security guarantees:
//! - Powered by `wasmtime` with `consume_fuel(true)` and `epoch_interruption(true)`.
//! - Zero WASI, zero filesystem, zero network, zero environment variables, zero imports.
//! - Enforces [`wasmtime::StoreLimits`] memory, instance, table, and memory-count caps.
//! - Allocates and drops a fresh [`wasmtime::Store`] per invocation.
//! - Runs a scoped epoch watchdog thread that interrupts runaway executions cleanly
//!   and is joined immediately on completion with zero thread leaks.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use utoipa::ToSchema;
use wasmtime::{Config, Engine, Instance, Module, Store, StoreLimits, StoreLimitsBuilder, Trap};

use crate::seed_skills::SkillArtifact;

/// Default maximum WebAssembly instruction fuel per invocation (`10_000_000`).
pub const DEFAULT_MAX_WASM_FUEL: u64 = 10_000_000;

/// Default maximum linear memory per invocation (`32 MiB`).
pub const DEFAULT_MAX_WASM_MEMORY_BYTES: usize = 32 * 1024 * 1024;

/// Default wall-clock epoch timeout per invocation (`2000 ms`).
pub const DEFAULT_EPOCH_TIMEOUT_MS: u64 = 2000;

/// Sandbox execution limits for a single WASM skill invocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct WasmSandboxConfig {
    pub max_fuel: u64,
    pub max_memory_bytes: usize,
    pub epoch_timeout_ms: u64,
}

impl Default for WasmSandboxConfig {
    fn default() -> Self {
        Self {
            max_fuel: DEFAULT_MAX_WASM_FUEL,
            max_memory_bytes: DEFAULT_MAX_WASM_MEMORY_BYTES,
            epoch_timeout_ms: DEFAULT_EPOCH_TIMEOUT_MS,
        }
    }
}

impl WasmSandboxConfig {
    /// Builds a clamped sandbox configuration from a [`SkillArtifact`]'s declared
    /// limits, never exceeding Elephant's safe default ceilings.
    pub fn for_artifact(artifact: &SkillArtifact) -> Self {
        let defaults = Self::default();
        let max_fuel = if artifact.max_wasm_fuel == 0 {
            defaults.max_fuel
        } else {
            artifact.max_wasm_fuel.min(defaults.max_fuel)
        };
        let max_memory_bytes = if artifact.max_wasm_memory_bytes == 0 {
            defaults.max_memory_bytes
        } else {
            artifact
                .max_wasm_memory_bytes
                .min(defaults.max_memory_bytes)
        };
        Self {
            max_fuel,
            max_memory_bytes,
            epoch_timeout_ms: defaults.epoch_timeout_ms,
        }
    }
}

/// Errors returned when compiling, instantiating, or executing a WASM scoring skill.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum WasmSandboxError {
    #[error("failed to initialize wasmtime engine: {0}")]
    EngineInit(String),

    #[error("failed to compile WebAssembly module: {0}")]
    ModuleCompile(String),

    #[error("WebAssembly module declares forbidden host/WASI imports: {0:?}")]
    ForbiddenImports(Vec<String>),

    #[error("WebAssembly memory limit exceeded: {0}")]
    MemoryLimitExceeded(String),

    #[error("failed to instantiate WebAssembly module: {0}")]
    InstantiationFailed(String),

    #[error("WebAssembly module missing required export `score(i32) -> i32`: {0}")]
    MissingExport(String),

    #[error("WebAssembly execution trapped due to fuel exhaustion")]
    FuelExhausted,

    #[error("WebAssembly execution trapped due to epoch timeout")]
    Timeout,

    #[error("WebAssembly execution trapped: {0}")]
    ExecutionTrapped(String),
}

struct SandboxStoreState {
    limits: StoreLimits,
}

fn is_memory_limit_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("memory")
        && (lower.contains("limit")
            || lower.contains("minimum size")
            || lower.contains("exceed")
            || lower.contains("grow")
            || lower.contains("resource limiter"))
}

/// Executes a pure, zero-capability WebAssembly module exporting
/// `score(i32) -> i32` inside a freshly allocated `wasmtime::Store`.
pub fn run_wasm_score_skill(
    wasm_bytes: &[u8],
    input_score: i32,
    cfg: &WasmSandboxConfig,
) -> Result<i32, WasmSandboxError> {
    let mut engine_cfg = Config::new();
    engine_cfg.consume_fuel(true);
    engine_cfg.epoch_interruption(true);

    let engine =
        Engine::new(&engine_cfg).map_err(|e| WasmSandboxError::EngineInit(e.to_string()))?;

    let module = Module::new(&engine, wasm_bytes)
        .map_err(|e| WasmSandboxError::ModuleCompile(e.to_string()))?;

    // Deny ALL host/WASI imports up front (zero FS, zero network, zero env vars).
    let imports: Vec<String> = module
        .imports()
        .map(|imp| format!("{}::{}", imp.module(), imp.name()))
        .collect();
    if !imports.is_empty() {
        return Err(WasmSandboxError::ForbiddenImports(imports));
    }

    let limits = StoreLimitsBuilder::new()
        .memory_size(cfg.max_memory_bytes)
        .instances(1)
        .memories(1)
        .tables(1)
        .trap_on_grow_failure(true)
        .build();

    // Fresh Store per invocation; dropped automatically at end of scope.
    let mut store = Store::new(&engine, SandboxStoreState { limits });
    store.limiter(|state| &mut state.limits);
    store
        .set_fuel(cfg.max_fuel)
        .map_err(|e| WasmSandboxError::EngineInit(e.to_string()))?;
    store.set_epoch_deadline(1);

    let instance = Instance::new(&mut store, &module, &[]).map_err(|err| {
        let msg = format!("{err:#}");
        if is_memory_limit_error(&msg) {
            WasmSandboxError::MemoryLimitExceeded(msg)
        } else {
            WasmSandboxError::InstantiationFailed(msg)
        }
    })?;

    let score_fn = instance
        .get_typed_func::<i32, i32>(&mut store, "score")
        .map_err(|e| WasmSandboxError::MissingExport(e.to_string()))?;

    // Lightweight scoped epoch ticker to enforce wall-clock timeout without leaks.
    let engine_for_ticker = engine.clone();
    let stop_signal = Arc::new((Mutex::new(false), Condvar::new()));
    let stop_for_ticker = Arc::clone(&stop_signal);
    let timeout = Duration::from_millis(cfg.epoch_timeout_ms.max(1));

    let ticker_handle = std::thread::Builder::new()
        .name("gtm-wasm-epoch-ticker".to_string())
        .spawn(move || {
            let (lock, cvar) = &*stop_for_ticker;
            if let Ok(guard) = lock.lock() {
                let wait_res = cvar.wait_timeout_while(guard, timeout, |stopped| !*stopped);
                if let Ok((guard, _)) = wait_res
                    && !*guard
                {
                    engine_for_ticker.increment_epoch();
                }
            }
        })
        .map_err(|e| WasmSandboxError::EngineInit(e.to_string()))?;

    let call_result = score_fn.call(&mut store, input_score);

    // Signal ticker to exit immediately and join before returning.
    {
        let (lock, cvar) = &*stop_signal;
        if let Ok(mut stopped) = lock.lock() {
            *stopped = true;
            cvar.notify_all();
        }
    }
    let _ = ticker_handle.join();

    match call_result {
        Ok(value) => Ok(value),
        Err(err) => {
            if let Some(trap) = err.downcast_ref::<Trap>() {
                match trap {
                    Trap::OutOfFuel => return Err(WasmSandboxError::FuelExhausted),
                    Trap::Interrupt => return Err(WasmSandboxError::Timeout),
                    Trap::MemoryOutOfBounds => {
                        return Err(WasmSandboxError::MemoryLimitExceeded(trap.to_string()));
                    }
                    _ => {}
                }
            }
            let msg = format!("{err:#}");
            if is_memory_limit_error(&msg) {
                Err(WasmSandboxError::MemoryLimitExceeded(msg))
            } else {
                Err(WasmSandboxError::ExecutionTrapped(msg))
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::seed_skills::SEED_SIGNAL_SCORER_WASM;

    /// Real minimal WASM binary with an infinite loop inside `score(i32) -> i32`:
    /// `(module (func (export "score") (param i32) (result i32) (loop $L br $L) i32.const 0))`
    const INFINITE_LOOP_WASM: &[u8] = &[
        0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00, // magic + version
        0x01, 0x06, 0x01, 0x60, 0x01, 0x7F, 0x01, 0x7F, // type (i32) -> i32
        0x03, 0x02, 0x01, 0x00, // func 0 -> type 0
        0x07, 0x09, 0x01, 0x05, b's', b'c', b'o', b'r', b'e', 0x00, 0x00, // export "score"
        0x0A, 0x0B, 0x01, 0x09, // code section: 1 body, len 9
        0x00, // 0 locals
        0x03, 0x40, // loop (void)
        0x0C, 0x00, //   br 0
        0x0B, // end loop
        0x41, 0x00, // i32.const 0
        0x0B, // end func
    ];

    /// Real minimal WASM binary declaring 1 page (64 KiB) of linear memory and
    /// attempting `memory.grow(600)` (+38.4 MiB > 32 MiB cap) inside `score`:
    /// `(module (memory 1) (func (export "score") (param i32) (result i32) i32.const 600 memory.grow))`
    const MEMORY_GROW_OOM_WASM: &[u8] = &[
        0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00, // magic + version
        0x01, 0x06, 0x01, 0x60, 0x01, 0x7F, 0x01, 0x7F, // type (i32) -> i32
        0x03, 0x02, 0x01, 0x00, // func 0 -> type 0
        0x05, 0x03, 0x01, 0x00, 0x01, // memory: min=1 page (64 KiB)
        0x07, 0x09, 0x01, 0x05, b's', b'c', b'o', b'r', b'e', 0x00, 0x00, // export "score"
        0x0A, 0x09, 0x01, 0x07, // code section: 1 body, len 7
        0x00, // 0 locals
        0x41, 0xD8, 0x04, // i32.const 600 (SLEB128)
        0x40, 0x00, // memory.grow 0
        0x0B, // end func
    ];

    /// Real minimal WASM binary declaring initial memory of 600 pages (38.4 MiB > 32 MiB):
    /// `(module (memory 600) (func (export "score") (param i32) (result i32) i32.const 0))`
    const INITIAL_OOM_WASM: &[u8] = &[
        0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00, // magic + version
        0x01, 0x06, 0x01, 0x60, 0x01, 0x7F, 0x01, 0x7F, // type (i32) -> i32
        0x03, 0x02, 0x01, 0x00, // func 0 -> type 0
        0x05, 0x04, 0x01, 0x00, 0xD8, 0x04, // memory: min=600 pages (38.4 MiB)
        0x07, 0x09, 0x01, 0x05, b's', b'c', b'o', b'r', b'e', 0x00, 0x00, // export "score"
        0x0A, 0x06, 0x01, 0x04, // code section: 1 body, len 4
        0x00, // 0 locals
        0x41, 0x00, // i32.const 0
        0x0B, // end func
    ];

    /// Real minimal WASM binary attempting to import `env::leak`:
    const FORBIDDEN_IMPORT_WASM: &[u8] = &[
        0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00, // magic + version
        0x01, 0x06, 0x01, 0x60, 0x01, 0x7F, 0x01, 0x7F, // type (i32) -> i32
        0x02, 0x0C, 0x01, 0x03, b'e', b'n', b'v', 0x04, b'l', b'e', b'a', b'k', 0x00,
        0x00, // import env::leak func type 0
        0x07, 0x09, 0x01, 0x05, b's', b'c', b'o', b'r', b'e', 0x00, 0x00, // export "score"
    ];

    #[test]
    fn valid_scoring_wasm_module_returns_expected_bounded_boost() {
        let cfg = WasmSandboxConfig::default();
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, i32::MIN, &cfg).unwrap(), 0);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, -25, &cfg).unwrap(), 0);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 0, &cfg).unwrap(), 0);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 1, &cfg).unwrap(), 16);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 50, &cfg).unwrap(), 65);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 84, &cfg).unwrap(), 99);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 85, &cfg).unwrap(), 100);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, 120, &cfg).unwrap(), 100);
        assert_eq!(run_wasm_score_skill(SEED_SIGNAL_SCORER_WASM, i32::MAX, &cfg).unwrap(), 100);
    }

    #[test]
    fn malicious_infinite_loop_traps_via_fuel_exhaustion() {
        let cfg = WasmSandboxConfig {
            max_fuel: 50_000,
            max_memory_bytes: DEFAULT_MAX_WASM_MEMORY_BYTES,
            epoch_timeout_ms: 5_000,
        };
        let err = run_wasm_score_skill(INFINITE_LOOP_WASM, 42, &cfg).unwrap_err();
        assert_eq!(err, WasmSandboxError::FuelExhausted);
    }

    #[test]
    fn malicious_infinite_loop_traps_via_epoch_timeout_when_fuel_is_huge() {
        let cfg = WasmSandboxConfig {
            max_fuel: u64::MAX / 4,
            max_memory_bytes: DEFAULT_MAX_WASM_MEMORY_BYTES,
            epoch_timeout_ms: 50,
        };
        let err = run_wasm_score_skill(INFINITE_LOOP_WASM, 42, &cfg).unwrap_err();
        assert_eq!(err, WasmSandboxError::Timeout);
    }

    #[test]
    fn malicious_memory_grow_oom_traps_via_store_limits() {
        let cfg = WasmSandboxConfig::default();
        let err = run_wasm_score_skill(MEMORY_GROW_OOM_WASM, 10, &cfg).unwrap_err();
        assert!(
            matches!(err, WasmSandboxError::MemoryLimitExceeded(_)),
            "expected MemoryLimitExceeded for runtime memory.grow(>32MiB), got {err:?}"
        );
    }

    #[test]
    fn malicious_initial_memory_oom_rejected_via_store_limits() {
        let cfg = WasmSandboxConfig::default();
        let err = run_wasm_score_skill(INITIAL_OOM_WASM, 10, &cfg).unwrap_err();
        assert!(
            matches!(err, WasmSandboxError::MemoryLimitExceeded(_)),
            "expected MemoryLimitExceeded for initial memory(>32MiB), got {err:?}"
        );
    }

    #[test]
    fn malicious_host_import_rejected_zero_capabilities() {
        let cfg = WasmSandboxConfig::default();
        let err = run_wasm_score_skill(FORBIDDEN_IMPORT_WASM, 10, &cfg).unwrap_err();
        assert_eq!(
            err,
            WasmSandboxError::ForbiddenImports(vec!["env::leak".to_string()])
        );
    }
}
