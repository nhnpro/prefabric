/** Compact debugger variable summaries for Rust types (and extensible to TS/Python). */
import type { ShownValue } from "./values";

/** Shortens verbose Rust stdlib paths like `alloc::vec::Vec<i32, alloc::alloc::Global>` to `Vec<i32>`. */
function shortRustType(typeName: string): string {
  return typeName
    .replace(/,\s*alloc::alloc::Global\b/g, "")
    .replace(/,\s*std::hash::random::RandomState\b/g, "")
    .replace(/\b(?:alloc|core|std)::(?:[a-z_]+::)+/g, "");
}

/** Rust stdlib visualizers for CodeLLDB / LLDB variable views. */
export function languageShownValue(value: string, typeName: string | null | undefined): ShownValue | null {
  if (!typeName) return null;
  const t = typeName.trim();
  const v = value.trim();

  // Rust String / &str: show cleanly without noisy `alloc::string::String` wrapper.
  if (/^(?:alloc::string::String|&str|&mut str)$/.test(t) && /^".*"$/s.test(v)) {
    return { label: null, text: v };
  }

  // Rust Vec / VecDeque / HashMap / BTreeMap / HashSet / BTreeSet.
  if (
    /^(?:alloc::vec::Vec|alloc::collections::(?:vec_deque::VecDeque|btree::map::BTreeMap|btree::set::BTreeSet)|std::collections::hash::(?:map::HashMap|set::HashSet))</.test(
      t,
    )
  ) {
    const short = shortRustType(t);
    const sizeMatch = /^\(?(?:size|len)\s*=\s*(\d+)\)?(.*)$/s.exec(v);
    if (sizeMatch) {
      const rest = sizeMatch[2]!.trim();
      const head = ["len =", sizeMatch[1]!].join(" ");
      return { label: `{${short}}`, text: rest ? `${head} ${rest}` : head };
    }
    return { label: `{${short}}`, text: v };
  }

  // Rust Option<T> / Result<T, E>.
  if (/^(?:core::option::Option|core::result::Result)</.test(t)) {
    return { label: `{${shortRustType(t)}}`, text: v };
  }

  return null;
}
