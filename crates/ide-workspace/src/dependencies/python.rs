use super::{DependencyUpdate, ManifestDependency};
use serde::Deserialize;
use std::cmp::Ordering;
use std::collections::HashMap;
use toml_edit::{Array, Document, Item, TableLike};

/// Normalizes a Python package name per PEP 503 (`[-_.]+` → `-`, ASCII lowercase).
/// Returns `None` when the name is not a valid PyPI distribution identifier.
pub fn normalize_name(name: &str) -> Option<String> {
    if name.is_empty() || name.len() > 128 {
        return None;
    }
    let bytes = name.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() || !bytes[bytes.len() - 1].is_ascii_alphanumeric() {
        return None;
    }
    let mut out = String::with_capacity(name.len());
    let mut prev_sep = false;
    for &b in bytes {
        if b.is_ascii_alphanumeric() {
            out.push((b as char).to_ascii_lowercase());
            prev_sep = false;
        } else if matches!(b, b'-' | b'_' | b'.') {
            if !prev_sep {
                out.push('-');
                prev_sep = true;
            }
        } else {
            return None;
        }
    }
    Some(out)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum PreKind {
    Alpha,
    Beta,
    Rc,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Pep440 {
    epoch: u64,
    release: Vec<u64>,
    pre: Option<(PreKind, u64)>,
    post: Option<u64>,
    dev: Option<u64>,
}

impl Pep440 {
    fn is_prerelease(&self) -> bool {
        self.pre.is_some() || self.dev.is_some()
    }

    fn parse(raw: &str) -> Option<Self> {
        let s = raw.trim().trim_start_matches('v').trim_start_matches('V');
        if s.is_empty() {
            return None;
        }
        // Drop local version label (`+...`) for ordering.
        let s = s.split_once('+').map_or(s, |(base, _)| base);
        let (epoch, mut rest) = match s.split_once('!') {
            Some((ep, after)) => (ep.parse::<u64>().ok()?, after),
            None => (0, s),
        };
        // Parse release segment: dot-separated digits.
        let release_end = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
        let release_part = rest[..release_end].trim_end_matches('.');
        if release_part.is_empty() {
            return None;
        }
        let mut release = Vec::new();
        for seg in release_part.split('.') {
            release.push(seg.parse::<u64>().ok()?);
        }
        rest = &rest[release_part.len()..];

        let mut pre = None;
        let mut post = None;
        let mut dev = None;

        // Parse optional pre / post / dev suffixes (e.g. `a1`, `.rc2`, `.post1`, `.dev0`).
        while !rest.is_empty() {
            let trimmed = rest.trim_start_matches(['.', '-', '_']);
            let lower = trimmed.to_ascii_lowercase();
            if let Some((kind, prefix)) = [
                (PreKind::Alpha, "alpha"),
                (PreKind::Beta, "beta"),
                (PreKind::Rc, "rc"),
                (PreKind::Alpha, "a"),
                (PreKind::Beta, "b"),
                (PreKind::Rc, "c"),
            ]
            .into_iter()
            .find(|(_, p)| lower.starts_with(p))
            {
                let after = trimmed[prefix.len()..].trim_start_matches(['.', '-', '_']);
                let digits_len = after.bytes().take_while(u8::is_ascii_digit).count();
                let num = if digits_len > 0 { after[..digits_len].parse::<u64>().ok()? } else { 0 };
                pre = Some((kind, num));
                rest = &after[digits_len..];
            } else if let Some(prefix_len) =
                ["post", "rev", "r"].into_iter().find_map(|p| lower.starts_with(p).then_some(p.len()))
            {
                let after = trimmed[prefix_len..].trim_start_matches(['.', '-', '_']);
                let digits_len = after.bytes().take_while(u8::is_ascii_digit).count();
                let num = if digits_len > 0 { after[..digits_len].parse::<u64>().ok()? } else { 0 };
                post = Some(num);
                rest = &after[digits_len..];
            } else if lower.starts_with("dev") {
                let after = trimmed[3..].trim_start_matches(['.', '-', '_']);
                let digits_len = after.bytes().take_while(u8::is_ascii_digit).count();
                let num = if digits_len > 0 { after[..digits_len].parse::<u64>().ok()? } else { 0 };
                dev = Some(num);
                rest = &after[digits_len..];
            } else {
                return None;
            }
        }

        Some(Self { epoch, release, pre, post, dev })
    }

    fn release_cmp(&self, other: &Self) -> Ordering {
        let len = self.release.len().max(other.release.len());
        for i in 0..len {
            let a = self.release.get(i).copied().unwrap_or(0);
            let b = other.release.get(i).copied().unwrap_or(0);
            match a.cmp(&b) {
                Ordering::Equal => continue,
                ord => return ord,
            }
        }
        Ordering::Equal
    }

    fn phase_key(&self) -> PhaseKey {
        // PEP 440 ordering:
        // .devN < pre (.devN < final < .postN) < final < .postN
        let (rank, pre, post, dev) = match (self.pre, self.post, self.dev) {
            (None, None, Some(d)) => (0, None, None, Some(d)),
            (Some(p), None, Some(d)) => (1, Some(p), None, Some(d)),
            (Some(p), None, None) => (2, Some(p), None, None),
            (Some(p), Some(po), d) => (3, Some(p), Some(po), d),
            (None, None, None) => (4, None, None, None),
            (None, Some(po), Some(d)) => (5, None, Some(po), Some(d)),
            (None, Some(po), None) => (6, None, Some(po), None),
        };
        PhaseKey { rank, pre, post, dev }
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct PhaseKey {
    rank: u8,
    pre: Option<(PreKind, u64)>,
    post: Option<u64>,
    dev: Option<u64>,
}

impl Ord for Pep440 {
    fn cmp(&self, other: &Self) -> Ordering {
        self.epoch
            .cmp(&other.epoch)
            .then_with(|| self.release_cmp(other))
            .then_with(|| self.phase_key().cmp(&other.phase_key()))
    }
}

impl PartialOrd for Pep440 {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Parses PyPI's `/pypi/{pkg}/json` document into non-yanked versions in descending PEP 440 order.
pub fn pypi_versions(text: &str) -> Option<Vec<String>> {
    #[derive(Deserialize)]
    struct ReleaseFile {
        #[serde(default)]
        yanked: bool,
    }
    #[derive(Deserialize)]
    struct Package {
        releases: HashMap<String, Vec<ReleaseFile>>,
    }
    let pkg: Package = serde_json::from_str(text).ok()?;
    let mut parsed: Vec<(Pep440, String)> = pkg
        .releases
        .into_iter()
        .filter(|(_, files)| !files.is_empty() && !files.iter().all(|f| f.yanked))
        .filter_map(|(version, _)| Pep440::parse(&version).map(|p| (p, version)))
        .collect();
    parsed.sort_unstable_by(|(a, _), (b, _)| b.cmp(a));
    parsed.dedup_by(|(a, _), (b, _)| a == b);
    Some(parsed.into_iter().map(|(_, v)| v).collect())
}

/// Extracts dependencies with UTF-16 specifier offsets from `pyproject.toml` (`is_toml = true`)
/// or `requirements*.txt` (`is_toml = false`).
pub fn dependencies(text: &str, is_toml: bool) -> Vec<ManifestDependency> {
    let mut out = if is_toml { parse_pyproject(text) } else { parse_requirements(text) };
    out.sort_unstable_by_key(|d| d.from);
    out
}

pub fn dependency_at(text: &str, is_toml: bool, offset: u32) -> Option<ManifestDependency> {
    dependencies(text, is_toml).into_iter().find(|d| d.from <= offset && offset <= d.to)
}

fn utf16_offset(text: &str, byte_offset: usize) -> u32 {
    text[..byte_offset].encode_utf16().count() as u32
}

/// Parses a single PEP 508 requirement string (e.g. `requests[security]>=2.28.0,<3; python_version >= "3.8"`),
/// returning `(normalized_package, specifier_start_in_s, specifier_end_in_s)`.
fn parse_pep508(s: &str) -> Option<(String, usize, usize)> {
    let trimmed_start = s.len() - s.trim_start().len();
    let body = &s[trimmed_start..];
    // Strip environment marker (`; ...`).
    let without_marker = body.split_once(';').map_or(body, |(before, _)| before);
    let trimmed = without_marker.trim_end();
    if trimmed.is_empty() || trimmed.contains('@') || trimmed.contains("://") {
        return None;
    }

    // Package name runs until `[`, whitespace, or comparator character.
    let name_end =
        trimmed.find(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_' | '.')).unwrap_or(trimmed.len());
    let package = normalize_name(&trimmed[..name_end])?;
    let mut cursor = name_end;

    // Optional `[extra1, extra2]`.
    let after_name = &trimmed[cursor..];
    let ws = after_name.len() - after_name.trim_start().len();
    cursor += ws;
    if trimmed[cursor..].starts_with('[') {
        let close = trimmed[cursor..].find(']')?;
        cursor += close + 1;
    }

    // Optional parentheses around version specifier (legacy PEP 508).
    let after_extras = &trimmed[cursor..];
    let ws2 = after_extras.len() - after_extras.trim_start().len();
    cursor += ws2;
    let spec_raw = &trimmed[cursor..];
    if spec_raw.is_empty() {
        return None;
    }
    let (spec_inner, inner_offset) = if spec_raw.starts_with('(') && spec_raw.ends_with(')') {
        (&spec_raw[1..spec_raw.len() - 1], 1)
    } else {
        (spec_raw, 0)
    };
    let spec_trimmed_start = spec_inner.len() - spec_inner.trim_start().len();
    let spec = spec_inner.trim();
    if spec.is_empty() || !spec.starts_with(['=', '>', '<', '~', '!']) {
        return None;
    }
    let start = trimmed_start + cursor + inner_offset + spec_trimmed_start;
    let end = start + spec.len();
    Some((package, start, end))
}

fn parse_requirements(text: &str) -> Vec<ManifestDependency> {
    let mut out = Vec::new();
    let mut offset = 0usize;
    for raw_line in text.split_inclusive('\n') {
        let line_no_nl = raw_line.trim_end_matches(['\r', '\n']);
        // Strip `#` comments when at start of line or preceded by whitespace.
        let code = strip_requirements_comment(line_no_nl);
        let trimmed = code.trim_start();
        if !trimmed.is_empty()
            && !trimmed.starts_with('-')
            && !trimmed.starts_with('.')
            && !trimmed.starts_with('/')
            && !trimmed.ends_with('\\')
            && let Some((package, start, end)) = parse_pep508(code)
        {
            out.push(ManifestDependency {
                package,
                requirement: code[start..end].to_owned(),
                from: utf16_offset(text, offset + start),
                to: utf16_offset(text, offset + end),
            });
        }
        offset += raw_line.len();
    }
    out
}

fn strip_requirements_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'#' && (i == 0 || bytes[i - 1].is_ascii_whitespace()) {
            return &line[..i];
        }
    }
    line
}

fn parse_pyproject(text: &str) -> Vec<ManifestDependency> {
    let Ok(doc) = text.parse::<Document<String>>() else { return Vec::new() };
    let mut out = Vec::new();

    // PEP 621: `[project]` dependencies and optional-dependencies.
    if let Some(project) = doc.get("project").and_then(Item::as_table_like) {
        if let Some(deps) = project.get("dependencies").and_then(Item::as_array) {
            collect_pep508_array(deps, text, &mut out);
        }
        if let Some(opt) = project.get("optional-dependencies").and_then(Item::as_table_like) {
            for (_, group) in opt.iter() {
                if let Some(arr) = group.as_array() {
                    collect_pep508_array(arr, text, &mut out);
                }
            }
        }
    }

    // PEP 735: `[dependency-groups]`.
    if let Some(groups) = doc.get("dependency-groups").and_then(Item::as_table_like) {
        for (_, group) in groups.iter() {
            if let Some(arr) = group.as_array() {
                collect_pep508_array(arr, text, &mut out);
            }
        }
    }

    // Poetry: `[tool.poetry.dependencies]`, `[tool.poetry.dev-dependencies]`, `[tool.poetry.group.*.dependencies]`.
    if let Some(tool) = doc.get("tool").and_then(Item::as_table_like)
        && let Some(poetry) = tool.get("poetry").and_then(Item::as_table_like)
    {
        for section in ["dependencies", "dev-dependencies"] {
            if let Some(deps) = poetry.get(section).and_then(Item::as_table_like) {
                collect_poetry_table(deps, text, &mut out);
            }
        }
        if let Some(groups) = poetry.get("group").and_then(Item::as_table_like) {
            for (_, group) in groups.iter() {
                if let Some(group_table) = group.as_table_like()
                    && let Some(deps) = group_table.get("dependencies").and_then(Item::as_table_like)
                {
                    collect_poetry_table(deps, text, &mut out);
                }
            }
        }
    }

    out
}

fn collect_pep508_array(array: &Array, text: &str, out: &mut Vec<ManifestDependency>) {
    for value in array.iter() {
        let Some(s) = value.as_str() else { continue };
        let Some(span) = value.span() else { continue };
        let Some(raw) = text.get(span.clone()) else { continue };
        let delimiter = if raw.starts_with("\"\"\"") || raw.starts_with("'''") { 3 } else { 1 };
        if span.end < span.start + 2 * delimiter {
            continue;
        }
        let inner_start = span.start + delimiter;
        let inner_end = span.end - delimiter;
        let Some(inner_raw) = text.get(inner_start..inner_end) else { continue };
        // Only map offsets when the TOML string contains no escape transformations.
        if inner_raw != s {
            continue;
        }
        if let Some((package, start, end)) = parse_pep508(inner_raw) {
            out.push(ManifestDependency {
                package,
                requirement: inner_raw[start..end].to_owned(),
                from: utf16_offset(text, inner_start + start),
                to: utf16_offset(text, inner_start + end),
            });
        }
    }
}

fn collect_poetry_table(table: &dyn TableLike, text: &str, out: &mut Vec<ManifestDependency>) {
    for (name, item) in table.iter() {
        if name.eq_ignore_ascii_case("python") {
            continue;
        }
        let Some(package) = normalize_name(name) else { continue };
        let value = if let Some(dep) = item.as_table_like() {
            if ["path", "git", "url"].iter().any(|k| dep.contains_key(k)) {
                continue;
            }
            let Some(version) = dep.get("version") else { continue };
            version
        } else {
            item
        };
        let Some(requirement) = value.as_str() else { continue };
        let trimmed = requirement.trim();
        if trimmed.is_empty() || trimmed == "*" {
            continue;
        }
        let Some(span) = value.span() else { continue };
        let Some(raw) = text.get(span.clone()) else { continue };
        let delimiter = if raw.starts_with("\"\"\"") || raw.starts_with("'''") { 3 } else { 1 };
        if span.end < span.start + 2 * delimiter {
            continue;
        }
        out.push(ManifestDependency {
            package,
            requirement: requirement.to_owned(),
            from: utf16_offset(text, span.start + delimiter),
            to: utf16_offset(text, span.end - delimiter),
        });
    }
}

#[derive(Clone, Debug)]
struct Clause {
    op: &'static str,
    version: Pep440,
    wildcard: bool,
    precision: usize,
}

fn parse_clause(raw: &str) -> Option<Clause> {
    let s = raw.trim();
    let (op, rest) = ["===", "==", "!=", "~=", ">=", "<=", ">", "<", "^", "~"]
        .into_iter()
        .find_map(|op| s.strip_prefix(op).map(|r| (op, r.trim())))
        .unwrap_or(("==", s));
    let (version_str, wildcard) = match rest.strip_suffix(".*") {
        Some(prefix) => (prefix, true),
        None => (rest, false),
    };
    let version = Pep440::parse(version_str)?;
    let precision = version.release.len();
    Some(Clause { op, version, wildcard, precision })
}

fn clause_matches(c: &Clause, v: &Pep440) -> bool {
    match c.op {
        "===" | "==" => {
            if c.wildcard {
                c.version.epoch == v.epoch
                    && c.version
                        .release
                        .iter()
                        .enumerate()
                        .all(|(i, &seg)| v.release.get(i).copied().unwrap_or(0) == seg)
            } else {
                v == &c.version
            }
        }
        "!=" => !clause_matches(&Clause { op: "==", ..c.clone() }, v),
        ">=" => v >= &c.version,
        "<=" => v <= &c.version,
        ">" => v > &c.version,
        "<" => v < &c.version,
        "~=" => {
            // PEP 440 compatible release: `~=X.Y.Z` ≡ `>=X.Y.Z, ==X.Y.*`; `~=X.Y` ≡ `>=X.Y, ==X.*`.
            if v < &c.version {
                return false;
            }
            let prefix_len = c.precision.saturating_sub(1).max(1);
            c.version.epoch == v.epoch
                && c.version.release[..prefix_len]
                    .iter()
                    .enumerate()
                    .all(|(i, &seg)| v.release.get(i).copied().unwrap_or(0) == seg)
        }
        "^" => {
            // Poetry caret: allows updates that do not modify the left-most non-zero digit.
            if v < &c.version || c.version.epoch != v.epoch {
                return false;
            }
            let first_nonzero = c.version.release.iter().position(|&d| d != 0).unwrap_or(c.version.release.len());
            let lock_len = (first_nonzero + 1).min(c.version.release.len());
            c.version.release[..lock_len]
                .iter()
                .enumerate()
                .all(|(i, &seg)| v.release.get(i).copied().unwrap_or(0) == seg)
        }
        "~" => {
            // Poetry tilde: allows patch-level changes when minor is given, minor-level when only major is given.
            if v < &c.version || c.version.epoch != v.epoch {
                return false;
            }
            let lock_len = if c.precision >= 2 { 2 } else { 1 };
            c.version.release[..lock_len]
                .iter()
                .enumerate()
                .all(|(i, &seg)| v.release.get(i).copied().unwrap_or(0) == seg)
        }
        _ => false,
    }
}

/// Computes an outdated-dependency update for a Python version specifier against descending PyPI `versions`.
pub fn update(requirement: &str, versions: &[String]) -> Option<DependencyUpdate> {
    let clauses: Vec<Clause> = requirement.split(',').map(parse_clause).collect::<Option<Vec<_>>>()?;
    if clauses.is_empty() {
        return None;
    }
    let allow_pre = clauses.iter().any(|c| c.version.is_prerelease());
    let (latest_parsed, latest_str) = versions
        .iter()
        .filter_map(|v| Pep440::parse(v).map(|p| (p, v)))
        .filter(|(p, _)| allow_pre || !p.is_prerelease())
        .max_by(|(a, _), (b, _)| a.cmp(b))?;

    if clauses.iter().all(|c| clause_matches(c, &latest_parsed)) {
        return None;
    }
    // Never suggest a downgrade when the manifest already pins an unreleased/future version.
    if clauses.iter().any(|c| !matches!(c.op, "<" | "<=" | "!=") && latest_parsed <= c.version) {
        return None;
    }

    let replacement = if clauses.len() == 1 {
        let c = &clauses[0];
        let trimmed = requirement.trim();
        let has_explicit_op =
            ["===", "==", "!=", "~=", ">=", "<=", ">", "<", "^", "~"].iter().any(|op| trimmed.starts_with(op));
        let prefix = if has_explicit_op { c.op } else { "" };
        if c.wildcard && !latest_parsed.is_prerelease() {
            let parts: Vec<String> =
                (0..c.precision).map(|i| latest_parsed.release.get(i).copied().unwrap_or(0).to_string()).collect();
            format!("{prefix}{}.*", parts.join("."))
        } else if matches!(c.op, "~=" | "^" | "~")
            && !latest_parsed.is_prerelease()
            && c.precision < latest_parsed.release.len()
        {
            let parts: Vec<String> =
                (0..c.precision).map(|i| latest_parsed.release.get(i).copied().unwrap_or(0).to_string()).collect();
            format!("{prefix}{}", parts.join("."))
        } else {
            format!("{prefix}{latest_str}")
        }
    } else {
        format!(">={latest_str}")
    };

    Some(DependencyUpdate { latest: latest_str.clone(), replacement })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pep503_normalizes_and_validates_names() {
        assert_eq!(normalize_name("Typing_Extensions").as_deref(), Some("typing-extensions"));
        assert_eq!(normalize_name("zope.interface").as_deref(), Some("zope-interface"));
        assert_eq!(normalize_name("foo__bar..baz").as_deref(), Some("foo-bar-baz"));
        assert_eq!(normalize_name("-bad"), None);
        assert_eq!(normalize_name("bad/name"), None);
        assert_eq!(normalize_name(""), None);
    }

    #[test]
    fn parses_pypi_releases_skipping_yanked_and_sorting_descending() {
        let json = r#"{
            "releases": {
                "1.0.0": [{"yanked": false}],
                "2.0.0a1": [{"yanked": false}],
                "2.0.0": [{"yanked": false}],
                "2.1.0": [{"yanked": true}],
                "1.10.0": [{"yanked": false}],
                "0.9.0": []
            }
        }"#;
        assert_eq!(pypi_versions(json).unwrap(), vec!["2.0.0", "2.0.0a1", "1.10.0", "1.0.0"]);
    }

    #[test]
    fn parses_requirements_txt_with_utf16_offsets() {
        let text = "# 中文 😀\nrequests[security]==2.28.0 # comment\n-r base.txt\n-e ./local\npytest>=7.0,<8.0; python_version >= \"3.8\"\nflask\n";
        let deps = dependencies(text, false);
        assert_eq!(deps.len(), 2);
        assert_eq!(deps[0].package, "requests");
        assert_eq!(deps[0].requirement, "==2.28.0");
        let utf16: Vec<u16> = text.encode_utf16().collect();
        assert_eq!(String::from_utf16_lossy(&utf16[deps[0].from as usize..deps[0].to as usize]), "==2.28.0");
        assert_eq!(deps[1].package, "pytest");
        assert_eq!(deps[1].requirement, ">=7.0,<8.0");
        assert_eq!(String::from_utf16_lossy(&utf16[deps[1].from as usize..deps[1].to as usize]), ">=7.0,<8.0");
    }

    #[test]
    fn parses_pyproject_pep621_and_poetry() {
        let text = r#"
[project]
name = "demo"
dependencies = [
    "fastapi>=0.100,<0.110",
    "uvicorn[standard]==0.23.0; sys_platform != 'win32'",
]

[project.optional-dependencies]
dev = ["ruff~=0.4.0"]

[dependency-groups]
test = [{include-group = "dev"}, "pytest==8.1.0"]

[tool.poetry.dependencies]
python = "^3.11"
httpx = "^0.25.0"
local = { path = "../local" }
pydantic = { version = "^2.6.0", extras = ["email"] }
"#;
        let deps = dependencies(text, true);
        let pairs: Vec<(&str, &str)> = deps.iter().map(|d| (d.package.as_str(), d.requirement.as_str())).collect();
        assert_eq!(
            pairs,
            vec![
                ("fastapi", ">=0.100,<0.110"),
                ("uvicorn", "==0.23.0"),
                ("ruff", "~=0.4.0"),
                ("pytest", "==8.1.0"),
                ("httpx", "^0.25.0"),
                ("pydantic", "^2.6.0"),
            ]
        );
        let utf16: Vec<u16> = text.encode_utf16().collect();
        for d in &deps {
            assert_eq!(String::from_utf16_lossy(&utf16[d.from as usize..d.to as usize]), d.requirement);
        }
    }

    #[test]
    fn computes_updates_without_false_positives_or_downgrades() {
        let versions: Vec<String> =
            ["2.32.3", "2.32.0", "2.31.0", "3.0.0a1", "1.9.0"].into_iter().map(String::from).collect();

        // Exact pin gets updated to latest stable (ignores 3.0.0a1).
        let u = update("==2.31.0", &versions).unwrap();
        assert_eq!(u.latest, "2.32.3");
        assert_eq!(u.replacement, "==2.32.3");

        // Unbounded `>=` already allows latest → no warning.
        assert!(update(">=2.28.0", &versions).is_none());

        // Upper-bounded range excluding latest → suggests update.
        let u = update(">=1.0,<2.0", &versions).unwrap();
        assert_eq!(u.replacement, ">=2.32.3");

        // Compatible release `~=2.31.0` excludes `2.32.3` → suggests `~=2.32.3`.
        let u = update("~=2.31.0", &versions).unwrap();
        assert_eq!(u.replacement, "~=2.32.3");

        // Compatible release `~=2.31` allows `2.32.3` → no warning.
        assert!(update("~=2.31", &versions).is_none());

        // Poetry caret `^1.9.0` excludes `2.32.3` → suggests `^2.32.3`.
        let u = update("^1.9.0", &versions).unwrap();
        assert_eq!(u.replacement, "^2.32.3");

        // Poetry caret `^2.31.0` allows `2.32.3` → no warning.
        assert!(update("^2.31.0", &versions).is_none());

        // Future version pin → never suggests downgrade.
        assert!(update("==9.0.0", &versions).is_none());
    }
}
