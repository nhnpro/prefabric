//! `rust-analyzer` custom LSP extensions: recursive macro expansion, external
//! documentation lookup (`docs.rs` / `doc.rust-lang.org`), and workspace reload.

use crate::{DEFAULT_TIMEOUT, LspManager, Target};
use ide_core::{DocId, IdeError, IdeResult, Pos};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;
use std::time::Duration;

const SERVER: &str = "rust-analyzer";
const RELOAD_TIMEOUT: Duration = Duration::from_secs(60);

/// Result of `rust-analyzer/expandMacro`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExpandedMacro {
    pub name: String,
    pub expansion: String,
}

fn parse_external_docs(value: Value) -> Option<String> {
    match value {
        Value::String(s) if !s.trim().is_empty() => Some(s),
        Value::Object(map) => ["web", "local"]
            .into_iter()
            .find_map(|key| map.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()))
            .map(str::to_owned),
        _ => None,
    }
}

impl LspManager {
    async fn rust_analyzer_target(&self, doc: DocId) -> IdeResult<(crate::DocSnap, Target)> {
        let snap = self.snapshot(doc)?;
        let servers: Vec<_> = snap.servers.iter().filter(|s| s.name == SERVER).cloned().collect();
        if servers.is_empty() {
            return Err(IdeError::unavailable("rust-analyzer is not attached to this document"));
        }
        let targets = self.ready_targets(&servers, |_| true).await;
        let target =
            targets.into_iter().next().ok_or_else(|| IdeError::unavailable("rust-analyzer is not ready yet"))?;
        Ok((snap, target))
    }

    /// Expands the Rust macro at `pos` recursively (`rust-analyzer/expandMacro`).
    pub async fn rust_expand_macro(&self, doc: DocId, pos: Pos) -> IdeResult<Option<ExpandedMacro>> {
        let (snap, target) = self.rust_analyzer_target(doc).await?;
        let raw: Value = self
            .call(&target, "rust-analyzer/expandMacro", snap.pos_params(&target, pos), None, DEFAULT_TIMEOUT)
            .await?;
        if raw.is_null() {
            return Ok(None);
        }
        let parsed: ExpandedMacro =
            serde_json::from_value(raw).map_err(|e| IdeError::internal(format!("bad expandMacro response: {e}")))?;
        Ok(Some(parsed))
    }

    /// Returns the external documentation URL for the Rust symbol at `pos` (`rust-analyzer/externalDocs`).
    pub async fn rust_external_docs(&self, doc: DocId, pos: Pos) -> IdeResult<Option<String>> {
        let (snap, target) = self.rust_analyzer_target(doc).await?;
        let raw: Value = self
            .call(&target, "rust-analyzer/externalDocs", snap.pos_params(&target, pos), None, DEFAULT_TIMEOUT)
            .await?;
        Ok(parse_external_docs(raw))
    }

    /// Reloads Cargo metadata across every running `rust-analyzer` instance (`rust-analyzer/reloadWorkspace`).
    pub async fn rust_reload_workspace(&self) -> IdeResult<()> {
        let targets: Vec<Target> = self
            .servers
            .lock()
            .iter()
            .filter(|s| s.name == SERVER)
            .filter_map(|s| s.running().map(|run| Target { server: s.clone(), run }))
            .collect();
        if targets.is_empty() {
            return Err(IdeError::unavailable("No rust-analyzer instance is running for this project"));
        }
        for target in &targets {
            let _: Value =
                self.call(target, "rust-analyzer/reloadWorkspace", Value::Null, None, RELOAD_TIMEOUT).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_external_docs_string_and_object() {
        assert_eq!(parse_external_docs(Value::Null), None);
        assert_eq!(parse_external_docs(json!("")), None);
        assert_eq!(
            parse_external_docs(json!("https://doc.rust-lang.org/std/vec/struct.Vec.html")),
            Some("https://doc.rust-lang.org/std/vec/struct.Vec.html".into())
        );
        assert_eq!(
            parse_external_docs(json!({
                "web": "https://docs.rs/serde/latest/serde/",
                "local": "file:///tmp/serde/index.html"
            })),
            Some("https://docs.rs/serde/latest/serde/".into())
        );
        assert_eq!(
            parse_external_docs(json!({ "local": "file:///tmp/serde/index.html" })),
            Some("file:///tmp/serde/index.html".into())
        );
    }
}
