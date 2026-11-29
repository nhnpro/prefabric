/**
 * .NET assembly decompilation (C# and IL) via `ilspycmd`, opened in read-only virtual editor tabs.
 */
import type { Action } from "@/platform/actions";
import { getContext } from "@/platform/context";
import { editorService, registerMenuGroup, type MenuGroupContext } from "@/workbench/contributions";

export const DECOMPILE_CSHARP = "dotnet.decompileCSharp";
export const DECOMPILE_IL = "dotnet.decompileIl";

export function isDotnetAssembly(path: string): boolean {
  return /\.(?:dll|exe)$/i.test(path);
}

/** Encodes a `.dll`/`.exe` target into a `dotnet-ilspy:` virtual document URI. */
export function dotnetDecompileUri(path: string, il: boolean, type?: string): string {
  const payload = JSON.stringify(type ? { path, il, type } : { path, il });
  const bytes = new TextEncoder().encode(payload);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const file = path.replaceAll("\\", "/").split("/").pop() ?? "Assembly.dll";
  const stem = file.replace(/\.(?:dll|exe)$/i, "") || "Assembly";
  const ext = il ? "il" : "cs";
  const name = type ? `${type.split(".").pop() ?? stem}.${ext}` : `${stem}.${ext}`;
  return `dotnet-ilspy:${hex}/${encodeURIComponent(name)}`;
}

function targetPath(arg: unknown): string | null {
  if (typeof arg === "string" && isDotnetAssembly(arg)) return arg;
  const ctxPath = getContext().editorPath;
  return typeof ctxPath === "string" && isDotnetAssembly(ctxPath) ? ctxPath : null;
}

async function openDecompiled(arg: unknown, il: boolean) {
  const path = targetPath(arg);
  if (!path) return;
  await editorService().openFile(dotnetDecompileUri(path, il), { focus: true });
}

export function decompileActions(): Action[] {
  return [
    {
      id: DECOMPILE_CSHARP,
      title: "Decompile .NET Assembly (C#)",
      category: "Build",
      icon: "file-csharp",
      keywords: ["dotnet", "decompile", "ilspy", "dll", "assembly", "csharp"],
      when: "projectOpen",
      run: ({ arg }) => openDecompiled(arg, false),
    },
    {
      id: DECOMPILE_IL,
      title: "Show .NET Assembly IL",
      category: "Build",
      icon: "file-code",
      keywords: ["dotnet", "decompile", "ilspy", "il", "msil", "dll", "assembly"],
      when: "projectOpen",
      run: ({ arg }) => openDecompiled(arg, true),
    },
  ];
}

/** Project View context menu items for `.dll` / `.exe` assemblies. */
export function decompileMenus(): () => void {
  return registerMenuGroup({
    id: "dotnet.decompile",
    menus: ["projectView"],
    order: 47,
    items: (_menu, ctx: MenuGroupContext) => {
      const [path] = ctx.paths;
      if (ctx.paths.length !== 1 || !path || !isDotnetAssembly(path)) return [];
      return [
        { kind: "action", action: DECOMPILE_CSHARP, arg: path },
        { kind: "action", action: DECOMPILE_IL, arg: path },
      ];
    },
  });
}
