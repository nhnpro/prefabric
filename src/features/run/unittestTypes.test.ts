import { describe, expect, it } from "vitest";
import type { RunConfig } from "@/platform/ipc";
import { coverageSupports } from "../coverage/model";
import { profilerSupports } from "../profiler/model";
import { frameworkFor, withTestReporting } from "./testing";
import { rerunFailedConfig } from "./testing/rerun";
import { unittestType } from "./unittestTypes";

function makeConfig(overrides: Partial<RunConfig>): RunConfig {
  return {
    id: "ut",
    name: "unittest",
    kind: "unittest",
    command: "python3",
    args: ["-m", "unittest", "discover"],
    cwd: null,
    env: {},
    detected: true,
    isTest: true,
    debugAdapter: "debugpy",
    ...overrides,
  };
}

describe("unittestType", () => {
  it("builds discover command line with optional pattern and options", () => {
    expect(
      unittestType.commandLine({
        command: "uv",
        runnerArgs: "run python",
        target: "",
        pattern: "test_*_api.py",
        options: "-f",
      }),
    ).toEqual({
      command: "uv",
      args: ["run", "python", "-m", "unittest", "discover", "-p", "test_*_api.py", "-f"],
    });
  });

  it("builds targeted command line and round-trips through paramsFrom", () => {
    const line = unittestType.commandLine({
      command: "python3",
      runnerArgs: "",
      target: "tests.test_math.MathTests",
      pattern: "ignored.py",
      options: "--locals",
    });
    expect(line).toEqual({
      command: "python3",
      args: ["-m", "unittest", "tests.test_math.MathTests", "--locals"],
    });
    expect(unittestType.paramsFrom!(makeConfig({ command: line!.command, args: line!.args }))).toEqual({
      command: "python3",
      runnerArgs: "",
      target: "tests.test_math.MathTests",
      pattern: "",
      options: "--locals",
    });
  });

  it("round-trips discover command lines through paramsFrom", () => {
    const cfg = makeConfig({
      command: "poetry",
      args: ["run", "python", "-m", "unittest", "discover", "-p", "test_*.py", "-b"],
    });
    expect(unittestType.paramsFrom!(cfg)).toEqual({
      command: "poetry",
      runnerArgs: "run python",
      target: "",
      pattern: "test_*.py",
      options: "-b",
    });
  });
});

describe("standalone unittest framework routing, reporting, and rerun", () => {
  it("routes unittest kind and python -m unittest commands to unittest framework", () => {
    expect(frameworkFor(makeConfig({}))).toBe("unittest");
    expect(frameworkFor(makeConfig({ kind: "python", args: ["-m", "unittest", "tests.test_a"] }))).toBe("unittest");
    expect(frameworkFor(makeConfig({ kind: "shell", command: "uv", args: ["run", "python", "-m", "unittest"] }))).toBe(
      "unittest",
    );
  });

  it("adds -v for standalone unittest and -v 2 for Django manage.py test", () => {
    const standalone = withTestReporting(makeConfig({}));
    expect(standalone.args).toEqual(["-m", "unittest", "discover", "-v"]);
    expect(withTestReporting(standalone).args).toEqual(["-m", "unittest", "discover", "-v"]);

    const django = withTestReporting(makeConfig({ kind: "django-test", args: ["manage.py", "test"] }));
    expect(django.args).toEqual(["manage.py", "test", "-v", "2"]);
  });

  it("reruns only failed tests for standalone unittest discover runs", () => {
    const cfg = makeConfig({
      command: "uv",
      args: ["run", "python", "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py", "-f"],
      params: { command: "uv", runnerArgs: "run python", target: "", pattern: "test_*.py", options: "-f" },
    });
    const rerun = rerunFailedConfig(cfg, [
      ["tests.test_math", "MathTests", "test_add"],
      ["tests.test_math", "MathTests", "test_sub"],
    ]);
    expect(rerun).not.toBeInstanceOf(Promise);
    const derived = rerun as RunConfig;
    expect(derived.args).toEqual([
      "run",
      "python",
      "-m",
      "unittest",
      "-f",
      "tests.test_math.MathTests.test_add",
      "tests.test_math.MathTests.test_sub",
    ]);
    expect(derived.params?.target).toBe("tests.test_math.MathTests.test_add tests.test_math.MathTests.test_sub");
  });
});

describe("Python project manager coverage and profiler eligibility", () => {
  it("enables coverage and profiling for pdm, pixi, pipenv, hatch, rye, and unittest", () => {
    for (const mgr of ["uv", "poetry", "pdm", "pixi", "pipenv", "hatch", "rye"]) {
      const cfg = makeConfig({ kind: "shell", command: mgr, args: ["run", "pytest"] });
      expect(coverageSupports(cfg)).toBe(true);
      expect(profilerSupports(cfg, false)).toBe(true);
    }
    const ut = makeConfig({});
    expect(coverageSupports(ut)).toBe(true);
    expect(profilerSupports(ut, false)).toBe(true);
  });
});
