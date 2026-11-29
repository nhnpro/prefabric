/**
 * One-click Quick Fixes for Unity hot-path performance & allocation warnings:
 * - `tag-comparison`: `expr.tag == "X"` → `expr.CompareTag("X")` (`!=` → `!expr.CompareTag("X")`)
 * - `shader-string`: extract `private static readonly int FooId = Shader.PropertyToID("_Foo");`
 * - `animator-string`: extract `private static readonly int FooHash = Animator.StringToHash("Foo");`
 * - `camera-main`: cache `Camera.main` in a `private Camera _mainCamera;` field initialized in `Awake()`
 */
import type { ChangeSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Action } from "@/platform/actions";
import { activeEditor } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { registerMenuGroup, type MenuGroupContext } from "@/workbench/contributions";
import { classes, type ClassInfo } from "./csharp";
import type { HotPathIssue, MethodBody } from "./performance";

export const APPLY_UNITY_QUICK_FIX = "unity.quickFix";

export interface UnityQuickFix {
  label: string;
  changes: Array<{ from: number; to: number; insert: string }>;
}

function enclosingClass(text: string, pos: number): ClassInfo | null {
  return (
    classes(text)
      .filter((c) => c.bodyStart <= pos && pos <= c.bodyEnd)
      .sort((a, b) => b.bodyStart - a.bodyStart)[0] ?? null
  );
}

/** Detects the indentation used by the first non-empty line inside `cls` (defaults to 4 spaces). */
function memberIndent(text: string, cls: ClassInfo): string {
  const body = text.slice(cls.bodyStart, cls.bodyEnd);
  const m = /\n([ \t]+)\S/.exec(body);
  return m ? m[1]! : "    ";
}

/** Insertion offset right after the class's opening `{` newline (or right after `{`). */
function classTopInsertPos(text: string, cls: ClassInfo): { pos: number; leadingNewline: boolean } {
  const nl = text.indexOf("\n", cls.bodyStart);
  if (nl >= 0 && nl < cls.bodyEnd && !/\S/.test(text.slice(cls.bodyStart, nl))) {
    return { pos: nl + 1, leadingNewline: false };
  }
  return { pos: cls.bodyStart, leadingNewline: true };
}

/** Converts a Unity property/parameter name like `"_BaseColor"` or `"move_speed"` into `BaseColorId` / `MoveSpeedHash`. */
export function toCachedFieldName(raw: string, suffix: "Id" | "Hash", classBody: string): string {
  const parts = raw
    .replace(/^_+/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1));
  let base = (parts.join("") || "Cached") + suffix;
  if (/^\d/.test(base)) base = `_${base}`;
  let name = base;
  let n = 2;
  while (new RegExp(`\\b${name}\\b`).test(classBody)) {
    name = `${base}${n++}`;
  }
  return name;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fixTagComparison(text: string, issue: HotPathIssue): UnityQuickFix | null {
  const slice = text.slice(issue.from, issue.to);
  const isNotEqual = slice.includes("!=");
  if (!isNotEqual && !slice.includes("==")) return null;

  // Walk left from `.tag` to capture receiver expression (`other`, `hit.collider.gameObject`, etc.).
  let recvStart = issue.from;
  while (recvStart > 0 && /[A-Za-z0-9_.\s]/.test(text[recvStart - 1]!)) {
    if (/\s/.test(text[recvStart - 1]!)) break;
    recvStart--;
  }
  const receiver = text.slice(recvStart, issue.from).trim();
  if (!receiver) return null;

  // Walk right past `==` / `!=` to capture the compared expression (string literal or identifier/member chain).
  let rhsStart = issue.to;
  while (rhsStart < text.length && (text[rhsStart] === " " || text[rhsStart] === "\t")) rhsStart++;
  let rhsEnd = rhsStart;
  if (text[rhsStart] === '"' || (text[rhsStart] === "@" && text[rhsStart + 1] === '"')) {
    const verbatim = text[rhsStart] === "@";
    rhsEnd = verbatim ? rhsStart + 2 : rhsStart + 1;
    while (rhsEnd < text.length) {
      if (verbatim && text[rhsEnd] === '"' && text[rhsEnd + 1] === '"') {
        rhsEnd += 2;
      } else if (!verbatim && text[rhsEnd] === "\\") {
        rhsEnd += 2;
      } else if (text[rhsEnd] === '"') {
        rhsEnd++;
        break;
      } else if (text[rhsEnd] === "\n") {
        return null;
      } else {
        rhsEnd++;
      }
    }
  } else {
    while (rhsEnd < text.length && /[A-Za-z0-9_.]/.test(text[rhsEnd]!)) rhsEnd++;
  }
  const rhs = text.slice(rhsStart, rhsEnd).trim();
  if (!rhs) return null;

  const replacement = `${isNotEqual ? "!" : ""}${receiver}.CompareTag(${rhs})`;
  return {
    label: tx("Replace with CompareTag(...)"),
    changes: [{ from: recvStart, to: rhsEnd, insert: replacement }],
  };
}

function fixStringIdCall(
  text: string,
  issue: HotPathIssue,
  helperCall: "Shader.PropertyToID" | "Animator.StringToHash",
  suffix: "Id" | "Hash",
  label: string,
): UnityQuickFix | null {
  const cls = enclosingClass(text, issue.from);
  if (!cls) return null;
  const openParen = text.indexOf("(", issue.to);
  if (openParen < 0 || openParen > issue.to + 16) return null;
  const afterParen = text.slice(openParen + 1);
  const strMatch = /^\s*"((?:[^"\\]|\\.)+)"/.exec(afterParen);
  if (!strMatch) return null;
  const literalText = strMatch[1]!;
  const litStart = openParen + 1 + strMatch[0].indexOf('"');
  const litEnd = litStart + literalText.length + 2;

  const classBody = text.slice(cls.bodyStart, cls.bodyEnd);
  const existingRe = new RegExp(
    `\\bint\\s+([A-Za-z_]\\w*)\\s*=\\s*${escapeRe(helperCall)}\\s*\\(\\s*"${escapeRe(literalText)}"\\s*\\)`,
  );
  const existing = existingRe.exec(classBody);
  if (existing) {
    return {
      label,
      changes: [{ from: litStart, to: litEnd, insert: existing[1]! }],
    };
  }

  const fieldName = toCachedFieldName(literalText, suffix, classBody);
  const indent = memberIndent(text, cls);
  const top = classTopInsertPos(text, cls);
  const decl = `${top.leadingNewline ? "\n" : ""}${indent}private static readonly int ${fieldName} = ${helperCall}("${literalText}");\n`;
  return {
    label,
    changes: [
      { from: top.pos, to: top.pos, insert: decl },
      { from: litStart, to: litEnd, insert: fieldName },
    ],
  };
}

function findAwakeMethod(text: string, cls: ClassInfo, methods?: readonly MethodBody[]): MethodBody | null {
  if (methods) {
    return methods.find((m) => m.name === "Awake" && text[m.bodyStart] === "{") ?? null;
  }
  const body = text.slice(cls.bodyStart, cls.bodyEnd);
  const m = /\bvoid\s+Awake\s*\(\s*\)\s*\{/.exec(body);
  if (!m) return null;
  const bodyStart = cls.bodyStart + m.index + m[0].length - 1;
  let depth = 0;
  let bodyEnd = cls.bodyEnd;
  for (let i = bodyStart; i < cls.bodyEnd; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) {
      bodyEnd = i + 1;
      break;
    }
  }
  return { name: "Awake", nameAt: cls.bodyStart + m.index, bodyStart, bodyEnd };
}

function fixCameraMain(text: string, issue: HotPathIssue, methods?: readonly MethodBody[]): UnityQuickFix | null {
  const cls = enclosingClass(text, issue.from);
  if (!cls) return null;
  const classBody = text.slice(cls.bodyStart, cls.bodyEnd);
  const label = tx("Cache Camera.main in Awake()");
  const awake = findAwakeMethod(text, cls, methods);

  // Reuse an existing cached Camera field only if it is already assigned `Camera.main` inside Awake/Start.
  if (awake) {
    const awakeSlice = text.slice(awake.bodyStart, awake.bodyEnd);
    const assigned = /\b([A-Za-z_]\w*)\s*=\s*Camera\s*\.\s*main\b/.exec(awakeSlice);
    if (assigned && new RegExp(`\\bCamera\\s+${escapeRe(assigned[1]!)}\\b`).test(classBody)) {
      return {
        label,
        changes: [{ from: issue.from, to: issue.to, insert: assigned[1]! }],
      };
    }
  }

  let fieldName = "_mainCamera";
  let n = 2;
  while (new RegExp(`\\b${fieldName}\\b`).test(classBody)) {
    fieldName = `_mainCamera${n++}`;
  }
  const indent = memberIndent(text, cls);
  const top = classTopInsertPos(text, cls);
  const bodyIndent = `${indent}${indent.startsWith("\t") ? "\t" : "    "}`;

  const changes: Array<{ from: number; to: number; insert: string }> = [];
  if (awake) {
    changes.push({
      from: top.pos,
      to: top.pos,
      insert: `${top.leadingNewline ? "\n" : ""}${indent}private Camera ${fieldName};\n`,
    });
    const awakeNl = text.indexOf("\n", awake.bodyStart + 1);
    const awakePos = awakeNl >= 0 && awakeNl < awake.bodyEnd ? awakeNl + 1 : awake.bodyStart + 1;
    const prefix = awakeNl >= 0 && awakeNl < awake.bodyEnd ? "" : "\n";
    changes.push({
      from: awakePos,
      to: awakePos,
      insert: `${prefix}${bodyIndent}${fieldName} = Camera.main;\n`,
    });
  } else {
    const block =
      `${top.leadingNewline ? "\n" : ""}` +
      `${indent}private Camera ${fieldName};\n\n` +
      `${indent}private void Awake()\n` +
      `${indent}{\n` +
      `${bodyIndent}${fieldName} = Camera.main;\n` +
      `${indent}}\n`;
    changes.push({ from: top.pos, to: top.pos, insert: block });
  }
  changes.push({ from: issue.from, to: issue.to, insert: fieldName });
  changes.sort((a, b) => a.from - b.from);
  return { label, changes };
}

/** Computes a quick fix for a Unity hot-path issue when an automatic rewrite is safe. */
export function unityQuickFixFor(text: string, issue: HotPathIssue): UnityQuickFix | null {
  switch (issue.rule) {
    case "tag-comparison":
      return fixTagComparison(text, issue);
    case "shader-string":
      return fixStringIdCall(text, issue, "Shader.PropertyToID", "Id", tx("Extract Shader.PropertyToID field"));
    case "animator-string":
      return fixStringIdCall(text, issue, "Animator.StringToHash", "Hash", tx("Extract Animator.StringToHash field"));
    case "camera-main":
      return fixCameraMain(text, issue);
    default:
      return null;
  }
}

/** Applies `fix` atomically to a CodeMirror view. */
export function applyUnityQuickFix(view: { dispatch: (tr: { changes: ChangeSpec }) => void }, fix: UnityQuickFix) {
  view.dispatch({ changes: fix.changes });
}

export function unityQuickFixAction(getIssues: (view: EditorView) => readonly HotPathIssue[]): Action {
  return {
    id: APPLY_UNITY_QUICK_FIX,
    title: "Apply Unity Quick Fix",
    category: "Unity",
    icon: "bulb-fix",
    keywords: ["unity", "quick fix", "comparetag", "propertytoid", "stringtohash", "camera", "performance"],
    when: "editorFocus",
    run: () => {
      const ed = activeEditor();
      if (!ed || !useProject.getState().project?.unity || ed.ctx.language !== "csharp") return;
      const pos = ed.view.state.selection.main.head;
      const hit = getIssues(ed.view).find((i) => i.from <= pos && pos <= i.to);
      if (!hit) return;
      const fix = unityQuickFixFor(ed.view.state.doc.toString(), hit);
      if (fix) applyUnityQuickFix(ed.view, fix);
    },
  };
}

/** Shows the contextual Unity Quick Fix in the C# editor context menu when the caret is on a fixable warning. */
export function unityQuickFixMenus(getIssues: (view: EditorView) => readonly HotPathIssue[]): () => void {
  return registerMenuGroup({
    id: "unity.quickFix",
    menus: ["editor"],
    order: 44,
    items: (_menu, ctx: MenuGroupContext) => {
      const [path] = ctx.paths;
      if (!path || !useProject.getState().project?.unity || !path.toLowerCase().endsWith(".cs")) return [];
      const ed = activeEditor();
      if (!ed || ed.ctx.path !== path) return [];
      const pos = ed.view.state.selection.main.head;
      const hit = getIssues(ed.view).find((i) => i.from <= pos && pos <= i.to);
      if (!hit) return [];
      const fix = unityQuickFixFor(ed.view.state.doc.toString(), hit);
      if (!fix) return [];
      return [{ kind: "action", action: APPLY_UNITY_QUICK_FIX, label: fix.label }];
    },
  });
}
