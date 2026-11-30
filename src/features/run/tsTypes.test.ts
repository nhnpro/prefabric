import { describe, expect, it } from "vitest";
import type { RunConfig } from "@/platform/ipc";
import { denoCommand, denoParamsFrom, denoType, nodeCommand, nodeParamsFrom, nodeType, vitestCommand } from "./tsTypes";
import { formParams } from "./types";
import { jsParser } from "./testing/js";

function cfg(kind: string, command: string, args: string[]): RunConfig {
  return {
    id: `${kind}:1`,
    name: kind,
    kind,
    command,
    args,
    cwd: null,
    env: {},
    debugAdapter: "js-debug",
    detected: true,
    isTest: false,
  };
}

describe("tsTypes", () => {
  it("builds and round-trips Node.js and Deno configurations", () => {
    const nodeCfg = cfg("node", "node", ["--watch", "src/index.ts", "--port", "3000"]);
    expect(nodeCommand(nodeParamsFrom(nodeCfg)!)).toEqual({
      command: "node",
      args: ["--watch", "src/index.ts", "--port", "3000"],
    });
    expect(formParams(nodeCfg, nodeType)).toEqual(nodeParamsFrom(nodeCfg));

    const denoCfg = cfg("deno", "deno", ["run", "--allow-net", "main.ts", "--serve"]);
    expect(denoCommand(denoParamsFrom(denoCfg)!)).toEqual({
      command: "deno",
      args: ["run", "--allow-net", "main.ts", "--serve"],
    });
    expect(formParams(denoCfg, denoType)).toEqual(denoParamsFrom(denoCfg));

    expect(vitestCommand({ runner: "vitest", target: "src/app.test.ts", filter: "adds" })).toEqual({
      command: "npx",
      args: ["vitest", "run", "src/app.test.ts", "-t", "adds"],
    });
  });

  it("parses bun test, deno test, and node --test output into test events", () => {
    const bun = jsParser();
    expect(bun.feed("src/math.test.ts:")).toEqual([]);
    expect(bun.feed("(pass) math > adds [1.50ms]")).toEqual([
      { type: "result", path: ["src/math.test.ts", "math", "adds"], status: "passed", durationMs: 1.5 },
    ]);
    expect(bun.feed("(fail) math > divides [2.00ms]")).toEqual([
      { type: "result", path: ["src/math.test.ts", "math", "divides"], status: "failed", durationMs: 2 },
    ]);

    const deno = jsParser();
    expect(deno.feed("running 2 tests from ./src/app_test.ts")).toEqual([]);
    expect(deno.feed("adds numbers ... ok (3ms)")).toEqual([
      { type: "result", path: ["src/app_test.ts", "adds numbers"], status: "passed", durationMs: 3 },
    ]);
    expect(deno.feed("ok | 1 passed | 0 failed | 1 ignored (10ms)")).toEqual([
      { type: "summary", passed: 1, failed: 0, skipped: 1, durationMs: 10 },
    ]);

    const node = jsParser();
    expect(node.feed("ok 1 - adds numbers")).toEqual([{ type: "result", path: ["adds numbers"], status: "passed" }]);
    expect(node.feed("not ok 2 - fails cleanly")).toEqual([
      { type: "result", path: ["fails cleanly"], status: "failed" },
    ]);
    expect(node.feed("ℹ pass 1")).toEqual([{ type: "summary", passed: 1 }]);
    expect(node.feed("ℹ fail 1")).toEqual([{ type: "summary", failed: 1 }]);
  });
});
