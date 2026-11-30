import { describe, expect, it } from "vitest";
import type { RunConfig } from "@/platform/ipc";
import { cargoCommand, cargoParamsFrom, cargoType } from "./cargoTypes";
import { formParams } from "./types";

function cfg(args: string[], command = "cargo"): RunConfig {
  return {
    id: "cargo:test",
    name: "cargo",
    kind: "cargo",
    command,
    args,
    cwd: null,
    env: {},
    debugAdapter: "codelldb",
    detected: true,
    isTest: args[0] === "test",
  };
}

describe("cargoType", () => {
  it("builds structured cargo commands with toolchain, package, target, features, release, and program args", () => {
    expect(
      cargoCommand({
        toolchain: "nightly",
        subcommand: "run",
        package: "server",
        targetKind: "example",
        target: "demo",
        features: "serde,tokio",
        release: "true",
        cargoArgs: "--locked",
        programArgs: "--port 8080",
      }),
    ).toEqual({
      command: "cargo",
      args: [
        "+nightly",
        "run",
        "-p",
        "server",
        "--example",
        "demo",
        "--features",
        "serde,tokio",
        "--release",
        "--locked",
        "--",
        "--port",
        "8080",
      ],
    });
  });

  it("round-trips detected cargo run, example, test, clippy, bench, and nextest commands", () => {
    const cases: string[][] = [
      ["run", "-p", "app", "--bin", "app"],
      ["run", "--example", "hello"],
      ["test", "--workspace"],
      ["clippy", "--workspace"],
      ["bench"],
      ["nextest", "run", "-p", "core", "--all-features", "--", "--nocapture"],
    ];
    for (const args of cases) {
      const config = cfg(args);
      const params = cargoParamsFrom(config);
      expect(params).not.toBeNull();
      expect(formParams(config, cargoType)).toEqual(params);
    }
  });
});
