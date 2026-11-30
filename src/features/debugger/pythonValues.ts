/**
 * Compact debugger variable visualizers for common Python scientific and data types:
 * NumPy ndarray, Pandas DataFrame/Series, PyTorch Tensor, Polars DataFrame/Series, and pathlib.Path.
 */
import type { ShownValue } from "./values";

function shortType(typeName: string): string {
  const dot = typeName.lastIndexOf(".");
  return dot >= 0 ? typeName.slice(dot + 1) : typeName;
}

function isPolars(typeName: string, value: string): boolean {
  return typeName.startsWith("polars.") || /^shape:\s*\(\d+/.test(value.trimStart());
}

function formatPolarsDataFrame(value: string): ShownValue | null {
  const m = /shape:\s*(\(\d+,\s*\d+\))/.exec(value);
  if (!m) return null;
  return { label: "{DataFrame}", text: m[1]! };
}

function formatPolarsSeries(value: string): ShownValue | null {
  const shape = /shape:\s*(\(\d+,\))/.exec(value)?.[1];
  const header = /Series:\s*('[^']*'|"[^"]*")\s*(\[[^\]]+\])/.exec(value);
  if (!shape && !header) return null;
  const parts: string[] = [];
  if (header?.[1]) parts.push(header[1]);
  if (shape) parts.push(shape);
  if (header?.[2]) parts.push(header[2]);
  return { label: "{Series}", text: parts.join(" ") };
}

function formatPandasDataFrame(value: string): ShownValue | null {
  if (isPolars("pandas", value)) return formatPolarsDataFrame(value);
  const dim = /\[(\d+)\s+rows?\s+x\s+(\d+)\s+columns?\]/.exec(value);
  const lines = value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (dim) {
    const summary = `${dim[1]} × ${dim[2]}`;
    const first = lines[0];
    if (first && !first.startsWith("[") && !first.startsWith("Empty")) {
      const cols = first.split(/\s+/).filter((c) => c !== "...");
      if (cols.length > 0 && cols.length <= 6) {
        return { label: "{DataFrame}", text: `${summary} [${cols.join(", ")}]` };
      }
    }
    return { label: "{DataFrame}", text: summary };
  }
  const empty = /^Empty DataFrame\b/.test(value.trimStart());
  if (empty) {
    const cols = /Columns:\s*\[([^\]]*)\]/.exec(value)?.[1]?.trim();
    return { label: "{DataFrame}", text: cols ? `0 × [${cols}]` : "0 × 0" };
  }
  return null;
}

function formatPandasSeries(value: string): ShownValue | null {
  if (isPolars("pandas", value)) return formatPolarsSeries(value);
  const dtype = /\bdtype:\s*([^\s,]+)/.exec(value)?.[1];
  if (!dtype) return null;
  const name = /\bName:\s*([^,\n]+)/.exec(value)?.[1]?.trim();
  const length = /\bLength:\s*(\d+)/.exec(value)?.[1];
  const parts: string[] = [];
  if (name) parts.push(name);
  if (length) parts.push(`(${length},)`);
  parts.push(dtype);
  return { label: "{Series}", text: parts.join(" ") };
}

function formatNumpyArray(value: string): ShownValue | null {
  const trimmed = value.trim();
  const shape = /\bshape\s*[:=]\s*(\([^)]*\))/.exec(trimmed)?.[1];
  const dtype = /\bdtype\s*[:=]\s*['"]?([<>|]?[A-Za-z0-9_]+)['"]?/.exec(trimmed)?.[1];
  if (shape || dtype) {
    const parts: string[] = [];
    if (shape) parts.push(shape);
    if (dtype) parts.push(dtype);
    return { label: "{ndarray}", text: parts.join(" ") };
  }
  const flat = trimmed.replace(/\s*\n\s*/g, " ");
  if (flat.startsWith("array(") && flat.endsWith(")")) {
    const inner = flat.slice(6, -1).trim();
    const compact = inner.length > 64 ? `${inner.slice(0, 63)}…` : inner;
    return { label: "{ndarray}", text: compact };
  }
  return null;
}

function formatTorchTensor(value: string, short: string): ShownValue | null {
  const trimmed = value.trim();
  const flat = trimmed.replace(/\s*\n\s*/g, " ");
  const size = /torch\.Size\(\[([^\]]*)\]\)/.exec(flat)?.[1];
  const dtype = /\bdtype\s*=\s*(?:torch\.)?([A-Za-z0-9_]+)/.exec(flat)?.[1];
  const device = /\bdevice\s*=\s*['"]([^'"]+)['"]/.exec(flat)?.[1];
  if (size !== undefined || dtype || device) {
    const parts: string[] = [];
    if (size !== undefined) parts.push(`(${size})`);
    if (dtype) parts.push(dtype);
    if (device) parts.push(device);
    return { label: `{${short}}`, text: parts.join(" ") };
  }
  if (flat.startsWith("tensor(") && flat.endsWith(")")) {
    const inner = flat.slice(7, -1).trim();
    const compact = inner.length > 64 ? `${inner.slice(0, 63)}…` : inner;
    return { label: `{${short}}`, text: compact };
  }
  return null;
}

function formatPath(value: string, short: string): ShownValue | null {
  const m = /^(?:PosixPath|WindowsPath|PurePosixPath|PureWindowsPath|Path)\((['"].*['"])\)$/.exec(value.trim());
  if (!m) return null;
  return { label: `{${short}}`, text: m[1]! };
}

/** Compact summary for Python scientific/data types, or null to fall back to default rendering. */
export function pythonShownValue(value: string, typeName: string | null | undefined): ShownValue | null {
  if (!typeName) return null;
  const short = shortType(typeName);
  if (short === "DataFrame") {
    return isPolars(typeName, value) ? formatPolarsDataFrame(value) : formatPandasDataFrame(value);
  }
  if (short === "Series") {
    return isPolars(typeName, value) ? formatPolarsSeries(value) : formatPandasSeries(value);
  }
  if (short === "ndarray") {
    return formatNumpyArray(value);
  }
  if (short === "Tensor" || short === "Parameter") {
    return formatTorchTensor(value, short);
  }
  if (
    short === "PosixPath" ||
    short === "WindowsPath" ||
    short === "PurePosixPath" ||
    short === "PureWindowsPath" ||
    short === "Path"
  ) {
    return formatPath(value, short);
  }
  return null;
}
