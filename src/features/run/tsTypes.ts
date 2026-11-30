/** Structured TypeScript / JavaScript run configuration types (Node.js, Deno, Vitest / Jest). */
import type { RunConfig } from "@/platform/ipc";
import type { RunConfigTypeContribution } from "@/workbench/contributions";
import { formatArgs, parseArgs } from "./configs";
import { commandName } from "./commandName";

export function nodeCommand(p: Readonly<Record<string, string>>): { command: string; args: string[] } {
  const args = [...parseArgs(p.nodeOptions ?? "")];
  if (p.script?.trim()) args.push(p.script.trim());
  args.push(...parseArgs(p.args ?? ""));
  return { command: p.executable?.trim() || "node", args };
}

export function nodeParamsFrom(c: RunConfig): Record<string, string> | null {
  if (!/^node(?:js)?(\.exe)?$/i.test(commandName(c.command))) return null;
  const idx = c.args.findIndex((a) => !a.startsWith("-"));
  if (idx < 0) return null;
  return {
    ...(c.command === "node" ? {} : { executable: c.command }),
    nodeOptions: formatArgs(c.args.slice(0, idx)),
    script: c.args[idx]!,
    args: formatArgs(c.args.slice(idx + 1)),
  };
}

export const nodeType: RunConfigTypeContribution = {
  id: "node",
  label: "Node.js",
  icon: "file-js",
  description: "Run a JavaScript or TypeScript file with Node.js",
  debugAdapter: "js-debug",
  fields: [
    { key: "script", label: "JavaScript / TypeScript file", mono: true, required: true, browse: "file" },
    { key: "nodeOptions", label: "Node parameters", mono: true, placeholder: "e.g. --watch --env-file=.env" },
    { key: "args", label: "Application parameters", mono: true },
  ],
  commandLine: nodeCommand,
  paramsFrom: nodeParamsFrom,
};

const DENO_SUBCOMMANDS = ["run", "test", "task", "check", "lint"] as const;

export function denoCommand(p: Readonly<Record<string, string>>): { command: string; args: string[] } {
  const sub = (p.subcommand || "run").trim();
  const args: string[] = [sub];
  if (p.permissions?.trim()) args.push(...parseArgs(p.permissions));
  if (p.target?.trim()) args.push(p.target.trim());
  if (p.args?.trim()) args.push(...parseArgs(p.args));
  return { command: p.executable?.trim() || "deno", args };
}

export function denoParamsFrom(c: RunConfig): Record<string, string> | null {
  if (!/^deno(\.exe)?$/i.test(commandName(c.command))) return null;
  const sub = c.args[0];
  if (!sub || !(DENO_SUBCOMMANDS as readonly string[]).includes(sub)) return null;
  const rest = c.args.slice(1);
  const targetIdx = rest.findIndex((a) => !a.startsWith("-"));
  return {
    ...(c.command === "deno" ? {} : { executable: c.command }),
    subcommand: sub,
    permissions: targetIdx > 0 ? formatArgs(rest.slice(0, targetIdx)) : "",
    target: targetIdx >= 0 ? rest[targetIdx]! : "",
    args: targetIdx >= 0 ? formatArgs(rest.slice(targetIdx + 1)) : targetIdx < 0 ? formatArgs(rest) : "",
  };
}

export const denoType: RunConfigTypeContribution = {
  id: "deno",
  label: "Deno",
  icon: "file-ts",
  description: "Run, test, or execute tasks with Deno",
  debugAdapter: "js-debug",
  defaults: { subcommand: "run" },
  fields: [
    {
      key: "subcommand",
      label: "Command",
      control: "select",
      options: [
        { value: "run", label: "run" },
        { value: "test", label: "test" },
        { value: "task", label: "task" },
        { value: "check", label: "check" },
        { value: "lint", label: "lint" },
      ],
    },
    { key: "target", label: "Script or task", mono: true, placeholder: "e.g. main.ts or dev" },
    { key: "permissions", label: "Permissions / flags", mono: true, placeholder: "e.g. --allow-net --allow-read" },
    { key: "args", label: "Program arguments", mono: true },
  ],
  commandLine: denoCommand,
  paramsFrom: denoParamsFrom,
};

export function vitestCommand(p: Readonly<Record<string, string>>): { command: string; args: string[] } {
  const runner = p.runner === "jest" ? "jest" : "vitest";
  const args: string[] = [runner];
  if (runner === "vitest") args.push("run");
  if (p.target?.trim()) args.push(...parseArgs(p.target));
  if (p.filter?.trim()) args.push("-t", p.filter.trim());
  if (p.options?.trim()) args.push(...parseArgs(p.options));
  return { command: "npx", args };
}

export const vitestType: RunConfigTypeContribution = {
  id: "vitest",
  label: "Vitest / Jest",
  icon: "file-ts",
  description: "Run JavaScript / TypeScript tests with Vitest or Jest",
  debugAdapter: "js-debug",
  defaults: { runner: "vitest" },
  fields: [
    {
      key: "runner",
      label: "Test runner",
      control: "select",
      options: [
        { value: "vitest", label: "Vitest" },
        { value: "jest", label: "Jest" },
      ],
    },
    { key: "target", label: "Test file or directory", mono: true, placeholder: "All tests" },
    { key: "filter", label: "Test name pattern (-t)", mono: true, placeholder: "Optional regex" },
    { key: "options", label: "Runner options", mono: true },
  ],
  commandLine: vitestCommand,
};
