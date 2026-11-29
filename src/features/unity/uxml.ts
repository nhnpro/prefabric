/**
 * Unity UI Toolkit UXML editor intelligence:
 * - Element completion for `<ui:...>` (runtime UIElements) and `<uie:...>` (Editor controls).
 * - Attribute & enum-value completion on UXML tags.
 * - Linked `.uss` class-name completion inside `class="..."` from `<Style src="..." />`.
 * - Go to Definition on `<Style src="..." />` / `<Template src="..." />` and on `class="..."`
 *   tokens (jumping to the `.class` selector in the linked `.uss` file).
 */
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import { CONTRIBUTED_DEFINITION, type ContributedDefinition } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { editorService, notifications } from "@/workbench/contributions";

const isUxmlFile = (path: string) => path.toLowerCase().endsWith(".uxml");

type UxmlEntry = readonly [name: string, doc: string];

function toCompletions(items: readonly UxmlEntry[], kind: string): Completion[] {
  return items.map(([name, doc]) => ({ label: name, type: kind, info: doc }));
}

const UI_ELEMENTS: readonly UxmlEntry[] = [
  ["UXML", "Root Unity UI Toolkit UXML document element."],
  ["Style", "Links a Unity Style Sheet (.uss) via `src` or `path`."],
  ["Template", "Declares a reusable UXML template via `name` and `src`."],
  ["Instance", "Instantiates a declared `<Template>` by `template` name."],
  ["AttributeOverrides", "Overrides attributes on a named element inside an `<Instance>`."],
  ["VisualElement", "Base container element in Unity UI Toolkit."],
  ["Label", "Displays read-only text."],
  ["Button", "Clickable button control."],
  ["Toggle", "Boolean checkbox toggle."],
  ["TextField", "Editable single-line or multi-line text input."],
  ["IntegerField", "Editable 32-bit integer input."],
  ["FloatField", "Editable float input."],
  ["LongField", "Editable 64-bit integer input."],
  ["DoubleField", "Editable double-precision input."],
  ["Vector2Field", "Editable 2D vector input."],
  ["Vector3Field", "Editable 3D vector input."],
  ["Vector4Field", "Editable 4D vector input."],
  ["Vector2IntField", "Editable 2D integer vector input."],
  ["Vector3IntField", "Editable 3D integer vector input."],
  ["RectField", "Editable Rect input."],
  ["BoundsField", "Editable Bounds input."],
  ["Slider", "Floating-point range slider."],
  ["SliderInt", "Integer range slider."],
  ["MinMaxSlider", "Two-handle range slider."],
  ["ScrollView", "Scrollable container view."],
  ["Scroller", "Scrollbar slider control."],
  ["ListView", "Virtualized vertical list view."],
  ["MultiColumnListView", "Virtualized multi-column table view."],
  ["TreeView", "Virtualized hierarchical tree view."],
  ["MultiColumnTreeView", "Virtualized multi-column tree view."],
  ["DropdownField", "Popup dropdown selection control."],
  ["EnumField", "Enum value dropdown control."],
  ["Foldout", "Collapsible header and content container."],
  ["Image", "Displays a Texture, Sprite, or VectorImage."],
  ["ProgressBar", "Horizontal progress indicator."],
  ["RadioButton", "Single radio button option."],
  ["RadioButtonGroup", "Mutually exclusive group of radio buttons."],
  ["TabView", "Container managing tabbed content views."],
  ["Tab", "Individual tab page inside a TabView."],
  ["TwoPaneSplitView", "Resizable two-pane split container."],
  ["HelpBox", "Styled info/warning/error message box."],
  ["Box", "Container with box styling."],
  ["GroupBox", "Container with optional title label."],
  ["IMGUIContainer", "Hosts legacy OnGUI IMGUI rendering inside UI Toolkit."],
];

const UIE_ELEMENTS: readonly UxmlEntry[] = [
  ["ObjectField", "Unity Editor object reference picker."],
  ["PropertyField", "Binds and renders a SerializedProperty in the Editor Inspector."],
  ["InspectorElement", "Auto-generates an Inspector UI for a SerializedObject."],
  ["ColorField", "Unity Editor color picker field."],
  ["CurveField", "AnimationCurve editor field."],
  ["GradientField", "Gradient editor field."],
  ["LayerField", "Single Unity Layer dropdown."],
  ["LayerMaskField", "Bitmask Unity Layer selector."],
  ["MaskField", "Generic bitmask selector."],
  ["TagField", "Unity Tag dropdown selector."],
  ["EnumFlagsField", "Multi-select enum flags dropdown."],
  ["Toolbar", "Unity Editor horizontal toolbar container."],
  ["ToolbarButton", "Button styled for an Editor Toolbar."],
  ["ToolbarMenu", "Dropdown menu button inside an Editor Toolbar."],
  ["ToolbarSearchField", "Search input styled for an Editor Toolbar."],
  ["ToolbarPopupSearchField", "Search input with popup menu in an Editor Toolbar."],
  ["ToolbarToggle", "Toggle button inside an Editor Toolbar."],
  ["ToolbarSpacer", "Flexible or fixed spacer inside an Editor Toolbar."],
  ["ToolbarBreadcrumbs", "Breadcrumb navigation bar inside an Editor Toolbar."],
];

const UXML_ATTRS: readonly UxmlEntry[] = [
  ["name", 'Element identifier queried via UQuery (`Q<T>("name")`).'],
  ["class", "Space-separated USS class names applied to this element."],
  ["style", "Inline USS style declarations."],
  ["text", "Text content for Label, Button, Toggle, Foldout, etc."],
  ["value", "Initial value of an input or toggle control."],
  ["label", "Field label shown beside input controls."],
  ["tooltip", "Hover tooltip text."],
  ["binding-path", "SerializedProperty path for Unity data binding."],
  ["data-source-path", "Runtime data binding property path (Unity 6+)."],
  ["src", "Asset path or `project://database/...` URL for `<Style>` or `<Template>`."],
  ["path", "Resources-relative asset path for `<Style>` or `<Template>`."],
  ["template", "Template name referenced by `<Instance>`."],
  ["picking-mode", "Pointer hit-testing mode (`Position` or `Ignore`)."],
  ["focusable", "Whether the element can receive keyboard focus (`true` / `false`)."],
  ["tabindex", "Keyboard Tab navigation order."],
  ["usage-hints", "Rendering optimization hints (`None`, `DynamicTransform`, `GroupTransform`, `MaskContainer`)."],
  ["view-data-key", "Key for persisting UI view state across reloads."],
  ["display-tooltip-when-elided", "Shows full text as tooltip when ellipsized."],
  ["enable-rich-text", "Enables rich-text tags inside text elements."],
  ["low-value", "Minimum slider value."],
  ["high-value", "Maximum slider value."],
  ["direction", "Control orientation (`Horizontal` or `Vertical`)."],
  ["mode", "ScrollView scroll mode (`Vertical`, `Horizontal`, `VerticalAndHorizontal`)."],
  ["horizontal-scroller-visibility", "Horizontal scrollbar policy (`Auto`, `AlwaysVisible`, `Hidden`)."],
  ["vertical-scroller-visibility", "Vertical scrollbar policy (`Auto`, `AlwaysVisible`, `Hidden`)."],
  ["fixed-item-height", "Row height in pixels for virtualized ListView / TreeView."],
  ["selection-type", "ListView / TreeView selection mode (`None`, `Single`, `Multiple`)."],
  ["reorderable", "Allows drag-reordering items in a ListView."],
  ["show-border", "Displays a border around ListView / TreeView."],
  ["multiline", "Allows multi-line text entry in TextField."],
  ["readonly", "Prevents editing a TextField."],
  ["is-password-field", "Masks TextField input characters."],
];

const ATTR_VALUES: Record<string, readonly string[]> = {
  "picking-mode": ["Position", "Ignore"],
  direction: ["Horizontal", "Vertical"],
  mode: ["Vertical", "Horizontal", "VerticalAndHorizontal"],
  "selection-type": ["None", "Single", "Multiple"],
  "horizontal-scroller-visibility": ["Auto", "AlwaysVisible", "Hidden"],
  "vertical-scroller-visibility": ["Auto", "AlwaysVisible", "Hidden"],
  "usage-hints": ["None", "DynamicTransform", "GroupTransform", "MaskContainer", "DynamicColor"],
  focusable: ["true", "false"],
  multiline: ["true", "false"],
  readonly: ["true", "false"],
  "enable-rich-text": ["true", "false"],
  reorderable: ["true", "false"],
  "show-border": ["true", "false"],
  "is-password-field": ["true", "false"],
};

const UI_ELEMENT_COMPLETIONS = toCompletions(UI_ELEMENTS, "type");
const UIE_ELEMENT_COMPLETIONS = toCompletions(UIE_ELEMENTS, "type");
const ALL_ELEMENT_COMPLETIONS = [...UI_ELEMENT_COMPLETIONS, ...UIE_ELEMENT_COMPLETIONS];
const ATTR_COMPLETIONS = toCompletions(UXML_ATTRS, "property");

function norm(p: string): string {
  return p.replaceAll("\\", "/");
}

function dirname(p: string): string {
  const n = norm(p);
  const i = n.lastIndexOf("/");
  return i > 0 ? n.slice(0, i) : "";
}

function joinPath(base: string, rel: string): string {
  const parts = `${norm(base)}/${norm(rel)}`.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
    } else {
      out.push(part);
    }
  }
  return (norm(base).startsWith("/") ? "/" : "") + out.join("/");
}

/** Strips `project://database/` prefix and `?fileID=...` query params from Unity UXML `src` URLs. */
export function normalizeUxmlSrc(raw: string): string {
  const noQuery = raw.trim().split("?")[0]!;
  const decoded = noQuery.replace(/%20/g, " ");
  return norm(decoded).replace(/^project:\/\/database\/+/i, "");
}

/** Candidate filesystem paths for a UXML `src` / `path` attribute (before PackageCache lookup). */
export function uxmlAssetCandidates(fromFile: string, projectRoot: string | null, rawSrc: string): string[] {
  const clean = normalizeUxmlSrc(rawSrc).replace(/^\/+/, "");
  if (!clean) return [];
  const out: string[] = [];
  const dir = dirname(fromFile);
  if (dir && !clean.startsWith("Assets/") && !clean.startsWith("Packages/")) {
    out.push(joinPath(dir, clean));
  }
  if (projectRoot) {
    const root = norm(projectRoot).replace(/\/+$/, "");
    if (clean.startsWith("Assets/") || clean.startsWith("Packages/")) {
      out.push(joinPath(root, clean));
    } else if (!clean.startsWith("./") && !clean.startsWith("../")) {
      out.push(joinPath(root, `Assets/${clean}`));
    }
  }
  return [...new Set(out)];
}

export type UxmlLinkRef =
  | { kind: "src"; target: string; from: number; to: number }
  | { kind: "class"; className: string; from: number; to: number };

/** Extracts a navigable `src`/`path` attribute or `class` token covering `pos` on a single line. */
export function uxmlLinkAtLine(line: string, lineFrom: number, pos: number): UxmlLinkRef | null {
  const col = pos - lineFrom;
  // 1. `<Style src="..." />` or `<Template src="..." />`
  for (const m of line.matchAll(/\b(?:src|path)\s*=\s*"([^"]+)"/g)) {
    const quoteIdx = m.index + m[0].indexOf('"');
    const valStart = quoteIdx + 1;
    const valEnd = valStart + m[1]!.length;
    if (col >= valStart - 1 && col <= valEnd + 1) {
      return { kind: "src", target: m[1]!, from: lineFrom + valStart, to: lineFrom + valEnd };
    }
  }
  // 2. `class="btn primary-btn"`
  for (const m of line.matchAll(/\bclass\s*=\s*"([^"]*)"/g)) {
    const quoteIdx = m.index + m[0].indexOf('"');
    const valStart = quoteIdx + 1;
    const valEnd = valStart + m[1]!.length;
    if (col < valStart || col > valEnd) continue;
    for (const tok of m[1]!.matchAll(/[A-Za-z_-][A-Za-z0-9_-]*/g)) {
      const tStart = valStart + tok.index;
      const tEnd = tStart + tok[0].length;
      if (col >= tStart && col <= tEnd) {
        return { kind: "class", className: tok[0], from: lineFrom + tStart, to: lineFrom + tEnd };
      }
    }
  }
  return null;
}

/** Extracts all `<Style src="..." />` URLs declared in a UXML document. */
export function linkedStyleSources(uxmlText: string): string[] {
  const out: string[] = [];
  for (const m of uxmlText.matchAll(/<\s*(?:[A-Za-z_]\w*:)?Style\b[^>]*\bsrc\s*=\s*"([^"]+)"/g)) {
    out.push(m[1]!);
  }
  return out;
}

/** Extracts `.class-name` selectors and their 0-based line numbers from USS source text. */
export function ussClassesIn(ussText: string): Array<{ name: string; line: number; col: number }> {
  // Blank block comments `/* ... */` preserving newlines so line numbers stay exact.
  const cleaned = ussText.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const found: Array<{ name: string; line: number; col: number }> = [];
  const seen = new Set<string>();
  const lines = cleaned.split("\n");
  let braceDepth = 0;
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx]!;
    // Only scan selector portions at brace depth 0 (outside declaration blocks `{ ... }`).
    let segStart = 0;
    for (let i = 0; i <= rawLine.length; i++) {
      const ch = rawLine[i];
      if (ch === "{" || i === rawLine.length) {
        if (braceDepth === 0) {
          const seg = rawLine.slice(segStart, i);
          for (const m of seg.matchAll(/\.([A-Za-z_-][A-Za-z0-9_-]*)/g)) {
            const name = m[1]!;
            if (!seen.has(name)) {
              seen.add(name);
              found.push({ name, line: lineIdx, col: segStart + m.index + 1 });
            }
          }
        }
        if (ch === "{") braceDepth++;
        segStart = i + 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
        segStart = i + 1;
      }
    }
  }
  return found;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await call(commands.fsProbe(path));
    return true;
  } catch {
    return false;
  }
}

async function resolvePackageCache(projectRoot: string, rawSrc: string): Promise<string | null> {
  const clean = normalizeUxmlSrc(rawSrc).replace(/^\/+/, "");
  const m = /^Packages\/([^/]+)\/(.+)$/.exec(clean);
  if (!m) return null;
  const [, pkgName, rest] = m;
  const cacheDir = joinPath(projectRoot, "Library/PackageCache");
  const entries = await call(commands.fsReadDir(cacheDir)).catch(() => null);
  if (!entries) return null;
  const prefix = `${pkgName}@`;
  for (const entry of entries) {
    if (entry.kind !== "dir" && !(entry.kind === "symlink" && entry.targetKind === "dir")) continue;
    if (entry.name === pkgName || entry.name.startsWith(prefix)) {
      const candidate = joinPath(`${cacheDir}/${entry.name}`, rest!);
      if (await fileExists(candidate)) return candidate;
    }
  }
  return null;
}

async function resolveUxmlAsset(fromFile: string, rawSrc: string): Promise<string | null> {
  const projectRoot = useProject.getState().project?.root ?? null;
  for (const candidate of uxmlAssetCandidates(fromFile, projectRoot, rawSrc)) {
    if (await fileExists(candidate)) return candidate;
  }
  if (projectRoot) {
    return resolvePackageCache(projectRoot, rawSrc);
  }
  return null;
}

export function uxmlCompletionSource(
  fromFile: string,
  readLinkedClasses: (sources: readonly string[]) => Promise<string[]> = async (sources) => {
    const names = new Set<string>();
    for (const src of sources) {
      const resolved = await resolveUxmlAsset(fromFile, src);
      if (!resolved) continue;
      const text = await call(commands.fsReadText(resolved)).catch(() => null);
      if (!text) continue;
      for (const cls of ussClassesIn(text)) names.add(cls.name);
    }
    return [...names].sort();
  },
) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);

    // 1. Element tag name: `<ui:But`, `<uie:Obj`, `<Vis`
    const tagMatch = /<\s*(?:(ui|uie):)?([A-Za-z_]\w*)?$/.exec(before);
    if (tagMatch) {
      const ns = tagMatch[1];
      const prefix = tagMatch[2] ?? "";
      if (!prefix && !ns && !ctx.explicit) return null;
      const options =
        ns === "uie" ? UIE_ELEMENT_COMPLETIONS : ns === "ui" ? UI_ELEMENT_COMPLETIONS : ALL_ELEMENT_COMPLETIONS;
      return { from: ctx.pos - prefix.length, options, validFor: /^[A-Za-z_]\w*$/ };
    }

    // 2. Inside `class="..."` -> offer classes from linked `<Style src="..." />` stylesheets.
    const classMatch = /\bclass\s*=\s*"[^"]*$/.exec(before);
    if (classMatch) {
      const partial = /[A-Za-z0-9_-]*$/.exec(before)?.[0] ?? "";
      const sources = linkedStyleSources(ctx.state.doc.toString());
      if (!sources.length) return null;
      const names = await readLinkedClasses(sources);
      if (!names.length || ctx.aborted) return null;
      const options: Completion[] = names.map((name) => ({ label: name, type: "class" }));
      return { from: ctx.pos - partial.length, options, validFor: /^[A-Za-z0-9_-]*$/ };
    }

    // 3. Attribute enum values: `picking-mode="Pos`
    const attrValMatch = /\b([a-z-]+)\s*=\s*"([A-Za-z0-9_-]*)$/.exec(before);
    if (attrValMatch) {
      const values = ATTR_VALUES[attrValMatch[1]!];
      if (!values) return null;
      const partial = attrValMatch[2]!;
      const options: Completion[] = values.map((v) => ({ label: v, type: "enum" }));
      return { from: ctx.pos - partial.length, options, validFor: /^[A-Za-z0-9_-]*$/ };
    }

    // 4. Attribute names inside an open XML tag (last `<` is after last `>` on this line).
    const lastOpen = before.lastIndexOf("<");
    const lastClose = before.lastIndexOf(">");
    if (lastOpen > lastClose) {
      const attrMatch = /\s([a-z-]*)$/.exec(before);
      if (attrMatch) {
        const partial = attrMatch[1]!;
        if (!partial && !ctx.explicit) return null;
        return { from: ctx.pos - partial.length, options: ATTR_COMPLETIONS, validFor: /^[a-z-]*$/ };
      }
    }

    return null;
  };
}

async function openUxmlLink(fromFile: string, uxmlText: string, ref: UxmlLinkRef) {
  if (ref.kind === "src") {
    const resolved = await resolveUxmlAsset(fromFile, ref.target);
    if (resolved) {
      await editorService().openFile(resolved, { focus: true });
      return;
    }
    notifications().notify({
      level: "warning",
      title: tx`UXML asset '${ref.target}' not found in project`,
      key: "unity.uxml",
    });
    return;
  }

  // `class="my-btn"` -> search linked `<Style src="..." />` files for `.my-btn`.
  for (const src of linkedStyleSources(uxmlText)) {
    const resolved = await resolveUxmlAsset(fromFile, src);
    if (!resolved) continue;
    const text = await call(commands.fsReadText(resolved)).catch(() => null);
    if (!text) continue;
    const match = ussClassesIn(text).find((c) => c.name === ref.className);
    if (match) {
      await editorService().openFile(resolved, {
        selection: { line: match.line, col: match.col },
        focus: true,
      });
      return;
    }
  }
  notifications().notify({
    level: "info",
    title: tx`USS class '.${ref.className}' not found in linked stylesheets`,
    key: "unity.uxml",
  });
}

export function uxmlSupport(path: string): Extension {
  if (!isUxmlFile(path)) return [];
  const completion = uxmlCompletionSource(path);
  const definition: ContributedDefinition = (view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const hit = uxmlLinkAtLine(line.text, line.from, pos);
    if (!hit) return false;
    void openUxmlLink(path, view.state.doc.toString(), hit).catch((e) => console.debug("[uxml]", e));
    return true;
  };
  return [
    EditorState.languageData.of((state, pos) => {
      const line = state.doc.lineAt(pos);
      return [
        { openideaCompletion: completion },
        ...(uxmlLinkAtLine(line.text, line.from, pos) ? [{ [CONTRIBUTED_DEFINITION]: definition }] : []),
      ];
    }),
  ];
}
