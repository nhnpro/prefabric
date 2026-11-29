import { EditorState, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { textFromString } from "./sync/DocSync";
import {
  clearClipboardHistory,
  clipboardHistory,
  MAX_CLIPBOARD_ENTRY_CHARS,
  recordClipboard,
} from "./clipboardHistory";
import { findResultLines } from "./cm/find";
import { HEAVY_LIMIT } from "@/editor/api";
import { lspExtensions } from "@/editor/lsp";

describe("large-file frontend optimizations", () => {
  it("textFromString matches Text.of(split) across multi-batch boundaries and edge cases", () => {
    // > 262_144 chars and > 8192 lines (exercises multiple CHUNK_LINES batches)
    const lines = Array.from({ length: 10_000 }, (_, i) => `line-${i.toString().padStart(5, "0")}: ${"x".repeat(25)}`);
    const cases = [
      "",
      "\n",
      "single-line",
      `${lines.join("\n")}`,
      `${lines.join("\n")}\n`,
      "a".repeat(400_000),
      `${"a".repeat(300_000)}\n${"b".repeat(50_000)}\n`,
    ];
    for (const input of cases) {
      const fast = textFromString(input);
      const expected = Text.of(input.split("\n"));
      expect(fast.lines).toBe(expected.lines);
      expect(fast.length).toBe(expected.length);
      expect(fast.toString()).toBe(expected.toString());
    }
  });

  it("recordClipboard skips pinning oversized copies while keeping normal entries", () => {
    clearClipboardHistory();
    recordClipboard("small snippet");
    recordClipboard("x".repeat(MAX_CLIPBOARD_ENTRY_CHARS + 1));
    expect(clipboardHistory()).toEqual([{ text: "small snippet", linewise: false }]);
    clearClipboardHistory();
  });

  it("findResultLines truncates very long lines around the match with accurate textOffset", () => {
    const prefix = "a".repeat(5_000);
    const suffix = "b".repeat(5_000);
    const state = EditorState.create({ doc: `${prefix}NEEDLE${suffix}` });
    const results = findResultLines(state, {
      search: "NEEDLE",
      replace: "",
      caseSensitive: true,
      wholeWord: false,
      regexp: false,
    });
    expect(results).toHaveLength(1);
    const r = results[0]!;
    expect(r.line).toBe(0);
    expect(r.text.length).toBeLessThanOrEqual(2_000);
    expect(r.textOffset).toBeGreaterThan(0);
    expect(r.ranges).toHaveLength(1);
    const [from, to] = r.ranges[0]!;
    expect(r.text.slice(from, to)).toBe("NEEDLE");
    expect(r.textOffset + from).toBe(5_000);
  });

  it("HEAVY_LIMIT aligns with 5 MiB and lspExtensions skips heavy plugins on large files", () => {
    expect(HEAVY_LIMIT).toBe(5 * 1024 * 1024);
    const largeExt = lspExtensions({
      doc: 1,
      path: "/repo/Big.cs",
      language: "csharp",
      uiMode: null,
      readOnly: false,
      large: true,
    });
    const normalExt = lspExtensions({
      doc: 2,
      path: "/repo/Small.cs",
      language: "csharp",
      uiMode: null,
      readOnly: false,
    });
    expect(largeExt).toHaveLength(1);
    expect(normalExt.length).toBeGreaterThan(10);
  });
});
