/**
 * Rust language feature: rust-analyzer custom commands (Expand Macro Recursively,
 * Open External Documentation, Reload Cargo Workspace) and the read-only macro expansion view.
 */
import { registerActions } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { openExternalUrl } from "@/platform/openUrl";
import {
  editorService,
  notifications,
  registerEditorKind,
  registerMenuGroup,
  type MenuGroupContext,
} from "@/workbench/contributions";
import { MacroExpansionView, type MacroExpansionData } from "./MacroExpansionView";

export const RUST_EXPAND_MACRO = "rust.expandMacro";
export const RUST_OPEN_EXTERNAL_DOCS = "rust.openExternalDocs";
export const RUST_RELOAD_WORKSPACE = "rust.reloadWorkspace";
export const RUST_MACRO_KIND = "rust-macro-expansion";

async function expandMacro() {
  const cursor = editorService().activeCursor();
  if (!cursor) return;
  try {
    const expanded = await call(commands.lspRustExpandMacro(cursor.doc, { line: cursor.line, col: cursor.col }));
    if (!expanded) {
      notifications().notify({ level: "info", title: "Expand Macro", body: "No Rust macro found at the cursor." });
      return;
    }
    await editorService().openInput(
      {
        key: `${RUST_MACRO_KIND}:${expanded.name}`,
        kind: RUST_MACRO_KIND,
        data: expanded,
      },
      { focus: true },
    );
  } catch (e) {
    notifications().notify({
      level: "warning",
      title: "Expand Macro failed",
      body: e instanceof Error ? e.message : String(e),
    });
  }
}

async function openExternalDocs() {
  const cursor = editorService().activeCursor();
  if (!cursor) return;
  try {
    const url = await call(commands.lspRustExternalDocs(cursor.doc, { line: cursor.line, col: cursor.col }));
    if (!url) {
      notifications().notify({
        level: "info",
        title: "Rust Documentation",
        body: "No external documentation URL found for the symbol at the cursor.",
      });
      return;
    }
    await openExternalUrl(url);
  } catch (e) {
    notifications().notify({
      level: "warning",
      title: "Rust Documentation",
      body: e instanceof Error ? e.message : String(e),
    });
  }
}

async function reloadWorkspace() {
  try {
    await call(commands.lspRustReloadWorkspace());
    notifications().notify({ level: "info", title: "Rust", body: "Cargo workspace reloaded." });
  } catch (e) {
    notifications().notify({
      level: "warning",
      title: "Reload Cargo Workspace failed",
      body: e instanceof Error ? e.message : String(e),
    });
  }
}

export function activate(): () => void {
  const disposers = [
    registerEditorKind({
      kind: RUST_MACRO_KIND,
      component: MacroExpansionView,
      title: (input) => {
        const name = (input.data as MacroExpansionData | undefined)?.name ?? "macro";
        return tx`Macro: ${name}`;
      },
      icon: () => "file-rust",
    }),
    registerActions([
      {
        id: RUST_EXPAND_MACRO,
        title: "Expand Macro Recursively",
        category: "Rust",
        icon: "file-rust",
        when: "editorLangId == 'rust'",
        keywords: ["rust", "macro", "expand", "rust-analyzer"],
        run: () => expandMacro(),
      },
      {
        id: RUST_OPEN_EXTERNAL_DOCS,
        title: "Open Rust Documentation",
        category: "Rust",
        icon: "external-link",
        when: "editorLangId == 'rust'",
        keywords: ["rust", "docs", "docs.rs", "documentation", "external"],
        run: () => openExternalDocs(),
      },
      {
        id: RUST_RELOAD_WORKSPACE,
        title: "Reload Cargo Workspace",
        category: "Rust",
        icon: "refresh",
        keywords: ["rust", "cargo", "reload", "workspace", "rust-analyzer"],
        run: () => reloadWorkspace(),
      },
    ]),
    registerMenuGroup({
      id: "rust.editor",
      menus: ["editor"],
      order: 65,
      items: (_menu, ctx: MenuGroupContext) => {
        const [path] = ctx.paths;
        if (!path || !path.toLowerCase().endsWith(".rs")) return [];
        return [
          { kind: "action", action: RUST_EXPAND_MACRO },
          { kind: "action", action: RUST_OPEN_EXTERNAL_DOCS },
        ];
      },
    }),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
