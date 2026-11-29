//! Decompiling .NET assemblies (`.dll` / `.exe`) into read-only virtual documents via `ilspycmd`.
//!
//! URI format: `dotnet-ilspy:<hex of UTF-8 JSON>/<display-name>`
//! where the JSON payload is `{"path": "<abs path>", "il": false, "type": null}`.

use crate::Host;
use ide_core::{IdeError, IdeResult};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Command;

const MAX_URI_HEX: usize = 32_768;
const MAX_OUTPUT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Deserialize, PartialEq, Eq)]
struct DecompileTarget {
    path: PathBuf,
    #[serde(default)]
    il: bool,
    #[serde(default, rename = "type")]
    type_name: Option<String>,
}

fn decode_target(uri: &str) -> IdeResult<DecompileTarget> {
    let encoded = uri
        .strip_prefix("dotnet-ilspy:")
        .and_then(|s| s.split('/').next())
        .ok_or_else(|| IdeError::invalid("invalid .NET decompile URI"))?;
    if encoded.is_empty()
        || encoded.len() > MAX_URI_HEX
        || !encoded.len().is_multiple_of(2)
        || !encoded.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(IdeError::invalid("invalid .NET decompile URI"));
    }
    let bytes: Vec<u8> = (0..encoded.len())
        .step_by(2)
        .map(|i| {
            u8::from_str_radix(&encoded[i..i + 2], 16).map_err(|_| IdeError::invalid("invalid .NET decompile URI"))
        })
        .collect::<IdeResult<_>>()?;
    serde_json::from_slice(&bytes).map_err(|e| IdeError::invalid(e.to_string()))
}

fn is_assembly_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("dll") || e.eq_ignore_ascii_case("exe"))
}

fn find_ilspycmd() -> Option<PathBuf> {
    let path_env = std::env::var_os("PATH").unwrap_or_default();
    if let Some(found) = ide_run::which::find_executable("ilspycmd", &path_env) {
        return Some(found);
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let bin = if cfg!(windows) { "ilspycmd.exe" } else { "ilspycmd" };
    let candidate = PathBuf::from(home).join(".dotnet").join("tools").join(bin);
    candidate.is_file().then_some(candidate)
}

fn truncate_output(mut text: String) -> String {
    if text.len() <= MAX_OUTPUT_BYTES {
        return text;
    }
    let mut end = MAX_OUTPUT_BYTES;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    text.push_str(&format!(
        "\n\n// Output truncated at {} MiB. Filter to a specific type to inspect more.\n",
        MAX_OUTPUT_BYTES / (1024 * 1024)
    ));
    text
}

/// Decompiles a `.dll` / `.exe` referenced by a `dotnet-ilspy:` URI into a read-only [`ide_lsp::types::VirtualDocument`].
pub async fn decompile_virtual_document(
    host: &Host,
    window: &str,
    uri: &str,
) -> IdeResult<ide_lsp::types::VirtualDocument> {
    host.require_trust(window)?;
    let target = decode_target(uri)?;
    if !is_assembly_path(&target.path) {
        return Err(IdeError::invalid("only .dll and .exe assemblies can be decompiled"));
    }
    if !target.path.is_file() {
        return Err(IdeError::not_found(format!("assembly not found: {}", target.path.display())));
    }
    let uri_owned = uri.to_owned();
    host.blocking(move || {
        let Some(ilspy) = find_ilspycmd() else {
            return Err(IdeError::unavailable(
                "Decompiling .NET assemblies requires ilspycmd. Install it with: dotnet tool install --global ilspycmd",
            ));
        };
        let mut cmd = Command::new(&ilspy);
        if target.il {
            cmd.arg("-il");
        }
        if let Some(ref ty) = target.type_name
            && !ty.trim().is_empty()
        {
            cmd.args(["-t", ty.trim()]);
        }
        cmd.arg(&target.path);
        let out = ide_core::process::prepare(&mut cmd)
            .output()
            .map_err(|e| IdeError::unavailable(format!("failed to run ilspycmd: {e}")))?;
        if !out.status.success() {
            let err = ide_core::output_encoding::decode_tool_output(&out.stderr).trim().to_owned();
            let err = if err.is_empty() {
                ide_core::output_encoding::decode_tool_output(&out.stdout).trim().to_owned()
            } else {
                err
            };
            return Err(IdeError::internal(format!("ilspycmd failed: {err}")));
        }
        let text = truncate_output(String::from_utf8_lossy(&out.stdout).into_owned());
        let stem = target.path.file_stem().and_then(|s| s.to_str()).unwrap_or("Assembly");
        let file_name = target.path.file_name().and_then(|s| s.to_str()).unwrap_or("Assembly.dll");
        let (ext, lang, mode_label) = if target.il { ("il", "plaintext", "IL") } else { ("cs", "csharp", "C#") };
        let title = match target.type_name.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(ty) => format!("{}.{ext}", ty.rsplit('.').next().unwrap_or(ty)),
            None => format!("{stem}.{ext}"),
        };
        Ok(ide_lsp::types::VirtualDocument {
            uri: uri_owned,
            language_id: ide_core::LanguageId(lang.to_owned()),
            text,
            title,
            description: Some(format!("{file_name} · {mode_label} (ilspycmd)")),
            decompiled: true,
            encoding: "utf-8".to_owned(),
            has_bom: false,
            can_reload_encoding: false,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_encode(s: &str) -> String {
        s.bytes().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn decodes_valid_uri_and_rejects_malformed() {
        let json = r#"{"path":"/app/bin/MyLib.dll","il":true,"type":"MyLib.Calc"}"#;
        let uri = format!("dotnet-ilspy:{}/Calc.il", hex_encode(json));
        let target = decode_target(&uri).unwrap();
        assert_eq!(
            target,
            DecompileTarget {
                path: PathBuf::from("/app/bin/MyLib.dll"),
                il: true,
                type_name: Some("MyLib.Calc".to_owned()),
            }
        );
        assert!(decode_target("dotnet-ilspy:zz/Foo.cs").is_err());
        assert!(decode_target("dotnet-ilspy:/Foo.cs").is_err());
        assert!(decode_target("other:1234/Foo.cs").is_err());
    }

    #[test]
    fn checks_assembly_extensions() {
        assert!(is_assembly_path(Path::new("/a/Foo.dll")));
        assert!(is_assembly_path(Path::new("/a/App.EXE")));
        assert!(!is_assembly_path(Path::new("/a/Program.cs")));
    }
}
