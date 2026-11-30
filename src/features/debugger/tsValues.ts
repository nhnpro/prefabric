/** Compact debugger variable visualizers for JavaScript / TypeScript runtime types. */
import type { ShownValue } from "./values";

/** Formats Map, Set, TypedArray, Buffer, Date, and RegExp summaries from js-debug. */
export function tsShownValue(value: string, typeName: string | null | undefined): ShownValue | null {
  const v = value.trim();
  const t = typeName?.trim() ?? "";
  if (!v) return null;

  // `Map(3) { ... }` / `Set(2) { ... }`
  const mapSet = /^(Map|Set)\((\d+)\)(?:\s+(.*))?$/s.exec(v);
  if (mapSet) {
    const rest = mapSet[3]?.trim() ?? "";
    const size = ["size =", mapSet[2]!].join(" ");
    return { label: `{${mapSet[1]!}}`, text: rest ? `${size} ${rest}` : size };
  }

  // `Uint8Array(16) [ ... ]`, `Float32Array(4) [...]`, `Buffer(8) [...]`
  const typed = /^((?:Uint|Int|Float|BigInt|BigUint)\d+(?:Clamped)?Array|Buffer)\((\d+)\)(?:\s+(.*))?$/s.exec(v);
  if (typed) {
    const rest = typed[3]?.trim() ?? "";
    const len = ["length =", typed[2]!].join(" ");
    return { label: `{${typed[1]!}}`, text: rest ? `${len} ${rest}` : len };
  }

  // Date ISO string or js-debug Date object.
  if (t === "Date" || /^Date\s/.test(v)) {
    return { label: "{Date}", text: v.replace(/^Date\s+/, "") };
  }

  if (t === "RegExp" && /^\/.*\/[dgimsuvy]*$/.test(v)) {
    return { label: "{RegExp}", text: v };
  }

  return null;
}
