/**
 * Python tests (unittest): `python -m unittest` with either `discover` (and an optional
 * filename pattern) or explicit module / class / method targets.
 */
import type { RunConfig } from "@/platform/ipc";
import type { RunConfigTypeContribution } from "@/workbench/contributions";
import { formatArgs, parseArgs } from "./configs";
import { systemPython } from "./pythonTypes";

/** Index of `-m` when `unittest` follows it, else -1. */
export function unittestModuleIndex(args: readonly string[]): number {
  return args.findIndex((a, i) => a === "-m" && args[i + 1] === "unittest");
}

const DISCOVER_VALUE_FLAGS = new Set(["-s", "--start-directory", "-p", "--pattern", "-t", "--top-level-directory"]);

/** Leading positional arguments before the first flag. */
const positionalCount = (args: readonly string[]) => {
  const n = args.findIndex((a) => a.startsWith("-"));
  return n < 0 ? args.length : n;
};

/**
 * Rewrites a standalone `python -m unittest …` command line to run only `labels`
 * (e.g. `tests.test_math.MathTests.test_add`), stripping `discover` and discovery-only
 * flags while preserving interpreter args and general unittest flags (`-v`, `-f`, `-b`).
 */
export function unittestTestsOf(
  config: RunConfig,
  labels: readonly string[],
): Pick<RunConfig, "args" | "params"> | null {
  const at = unittestModuleIndex(config.args);
  if (at < 0 || !labels.length) return null;
  const prefix = config.args.slice(0, at + 2);
  const rest = config.args.slice(at + 2);
  const flags: string[] = [];
  let i = rest[0] === "discover" ? 1 : 0;
  while (i < rest.length) {
    const token = rest[i]!;
    if (DISCOVER_VALUE_FLAGS.has(token)) {
      i += 2;
      continue;
    }
    if (
      token.startsWith("--start-directory=") ||
      token.startsWith("--pattern=") ||
      token.startsWith("--top-level-directory=")
    ) {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) {
      flags.push(token);
      if (token === "-k" && i + 1 < rest.length) {
        flags.push(rest[i + 1]!);
        i += 2;
        continue;
      }
    }
    i += 1;
  }
  const args = [...prefix, ...flags, ...labels];
  return config.params?.target === undefined
    ? { args }
    : { args, params: { ...config.params, target: formatArgs([...labels]), pattern: "" } };
}

export const unittestType: RunConfigTypeContribution = {
  id: "unittest",
  label: "Python tests (unittest)",
  icon: "file-python",
  description: "Run Python tests with unittest",
  get defaults() {
    return { command: systemPython() };
  },
  debugAdapter: "debugpy",
  fields: [
    {
      key: "command",
      label: "Command",
      mono: true,
      placeholder: "python3",
      required: true,
      hint: "e.g. python3, .venv/bin/python, uv, poetry",
    },
    {
      key: "runnerArgs",
      label: "Runner arguments",
      mono: true,
      placeholder: "run python",
      hint: "e.g. `run python` for uv/poetry; empty calls the interpreter itself",
    },
    {
      key: "target",
      label: "Target",
      mono: true,
      placeholder: "tests.test_app",
      hint: "Module, class or dotted test path; empty runs unittest discover",
    },
    {
      key: "pattern",
      label: "File pattern",
      mono: true,
      placeholder: "test*.py",
      hint: "Filename glob for unittest discover (-p)",
      visible: (p) => !p.target?.trim(),
    },
    { key: "options", label: "Options", mono: true, placeholder: "e.g. -f --locals" },
  ],
  commandLine(p) {
    const runner = parseArgs(p.runnerArgs ?? "");
    const target = parseArgs(p.target ?? "");
    const options = parseArgs(p.options ?? "");
    const args = [...runner, "-m", "unittest"];
    if (target.length) {
      args.push(...target, ...options);
    } else {
      args.push("discover");
      if (p.pattern?.trim()) args.push("-p", p.pattern.trim());
      args.push(...options);
    }
    return { command: p.command?.trim() || systemPython(), args };
  },
  paramsFrom(c) {
    if (c.kind !== "unittest") return null;
    const at = unittestModuleIndex(c.args);
    if (at < 0) return null;
    const rest = c.args.slice(at + 2);
    if (rest[0] === "discover") {
      let options = rest.slice(1);
      let pattern = "";
      if ((options[0] === "-p" || options[0] === "--pattern") && options[1] !== undefined) {
        pattern = options[1];
        options = options.slice(2);
      }
      return {
        command: c.command,
        runnerArgs: formatArgs(c.args.slice(0, at)),
        target: "",
        pattern,
        options: formatArgs(options),
      };
    }
    const n = positionalCount(rest);
    return {
      command: c.command,
      runnerArgs: formatArgs(c.args.slice(0, at)),
      target: formatArgs(rest.slice(0, n)),
      pattern: "",
      options: formatArgs(rest.slice(n)),
    };
  },
};
