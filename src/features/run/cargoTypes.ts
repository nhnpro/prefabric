/** Structured Cargo run configuration type (run, test, bench, clippy, build, check, nextest). */
import type { RunConfig } from "@/platform/ipc";
import type { RunConfigTypeContribution } from "@/workbench/contributions";
import { formatArgs, parseArgs } from "./configs";
import { commandName } from "./commandName";

const SUBCOMMANDS = ["run", "test", "bench", "clippy", "build", "check", "nextest run"] as const;
const TARGET_FLAGS: Record<string, string> = {
  bin: "--bin",
  example: "--example",
  test: "--test",
  bench: "--bench",
};

const on = (v: string | undefined) => v === "true";

function cargoPackages(configs: readonly RunConfig[]): string[] {
  const out = new Set<string>();
  for (const c of configs) {
    if (c.kind !== "cargo") continue;
    const idx = c.args.findIndex((a) => a === "-p" || a === "--package");
    if (idx >= 0 && c.args[idx + 1]) out.add(c.args[idx + 1]!);
  }
  return [...out];
}

export function cargoCommand(p: Readonly<Record<string, string>>): { command: string; args: string[] } {
  const args: string[] = [];
  const toolchain = p.toolchain?.trim();
  if (toolchain) args.push(toolchain.startsWith("+") ? toolchain : `+${toolchain}`);
  const sub = (p.subcommand || "run").trim();
  args.push(...sub.split(/\s+/).filter(Boolean));
  if (p.package?.trim()) args.push("-p", p.package.trim());
  const targetFlag = TARGET_FLAGS[p.targetKind || ""];
  if (targetFlag && p.target?.trim()) args.push(targetFlag, p.target.trim());
  if (on(p.allFeatures)) args.push("--all-features");
  else if (p.features?.trim()) args.push("--features", p.features.trim());
  if (on(p.release)) args.push("--release");
  if (p.cargoArgs?.trim()) args.push(...parseArgs(p.cargoArgs));
  if (p.programArgs?.trim()) args.push("--", ...parseArgs(p.programArgs));
  return { command: p.executable?.trim() || "cargo", args };
}

export function cargoParamsFrom(c: RunConfig): Record<string, string> | null {
  if (!/^cargo(\.exe)?$/i.test(commandName(c.command))) return null;
  let i = 0;
  let toolchain = "";
  if (c.args[0]?.startsWith("+")) {
    toolchain = c.args[0]!;
    i = 1;
  }
  let subcommand = "";
  if (c.args[i] === "nextest" && c.args[i + 1] === "run") {
    subcommand = "nextest run";
    i += 2;
  } else if (c.args[i] && (SUBCOMMANDS as readonly string[]).includes(c.args[i]!)) {
    subcommand = c.args[i]!;
    i += 1;
  } else {
    return null;
  }
  const p: Record<string, string> = {
    subcommand,
    targetKind: "default",
    ...(c.command === "cargo" ? {} : { executable: c.command }),
    ...(toolchain ? { toolchain } : {}),
  };
  const extra: string[] = [];
  for (; i < c.args.length; i++) {
    const arg = c.args[i]!;
    if (arg === "--") {
      p.programArgs = formatArgs(c.args.slice(i + 1));
      break;
    }
    if ((arg === "-p" || arg === "--package") && c.args[i + 1] && !p.package) {
      p.package = c.args[++i]!;
    } else if (
      (arg === "--bin" || arg === "--example" || arg === "--test" || arg === "--bench") &&
      c.args[i + 1] &&
      p.targetKind === "default"
    ) {
      p.targetKind = arg.slice(2);
      p.target = c.args[++i]!;
    } else if (arg === "--all-features" && !p.allFeatures) {
      p.allFeatures = "true";
    } else if ((arg === "--features" || arg === "-F") && c.args[i + 1] && !p.features) {
      p.features = c.args[++i]!;
    } else if ((arg === "--release" || arg === "-r") && !p.release) {
      p.release = "true";
    } else {
      extra.push(arg);
    }
  }
  if (extra.length) p.cargoArgs = formatArgs(extra);
  return p;
}

export const cargoType: RunConfigTypeContribution = {
  id: "cargo",
  label: "Cargo",
  icon: "file-rust",
  description: "Run, test, benchmark, check or lint a Rust Cargo project",
  debugAdapter: "codelldb",
  defaults: { subcommand: "run", targetKind: "default" },
  fields: [
    {
      key: "subcommand",
      label: "Command",
      control: "select",
      options: [
        { value: "run", label: "run" },
        { value: "test", label: "test" },
        { value: "bench", label: "bench" },
        { value: "clippy", label: "clippy" },
        { value: "build", label: "build" },
        { value: "check", label: "check" },
        { value: "nextest run", label: "nextest run" },
      ],
    },
    {
      key: "package",
      label: "Package (-p)",
      mono: true,
      placeholder: "Default package",
      suggestions: cargoPackages,
    },
    {
      key: "targetKind",
      label: "Target",
      control: "select",
      options: [
        { value: "default", label: "Default" },
        { value: "bin", label: "Binary (--bin)" },
        { value: "example", label: "Example (--example)" },
        { value: "test", label: "Integration test (--test)" },
        { value: "bench", label: "Benchmark (--bench)" },
      ],
    },
    {
      key: "target",
      label: "Target name",
      mono: true,
      required: true,
      placeholder: "Target name",
      visible: (p) => !!p.targetKind && p.targetKind !== "default",
    },
    {
      key: "features",
      label: "Features",
      mono: true,
      placeholder: "Comma-separated features",
      visible: (p) => !on(p.allFeatures),
    },
    {
      key: "allFeatures",
      label: "Enable all features (--all-features)",
      control: "checkbox",
    },
    {
      key: "release",
      label: "Release profile (--release)",
      control: "checkbox",
    },
    {
      key: "toolchain",
      label: "Toolchain override",
      mono: true,
      placeholder: "e.g. +nightly (empty uses project default)",
    },
    {
      key: "cargoArgs",
      label: "Additional Cargo options",
      mono: true,
      placeholder: "e.g. --workspace --no-default-features",
    },
    {
      key: "programArgs",
      label: "Program / test arguments (after --)",
      mono: true,
      placeholder: "e.g. --nocapture",
    },
  ],
  commandLine: cargoCommand,
  paramsFrom: cargoParamsFrom,
};
