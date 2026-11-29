import { describe, expect, it } from "vitest";
import { dotnetDecompileOf, isVirtualUri, virtualContainer, virtualName } from "@/platform/virtualDocs";
import { dotnetDecompileUri, isDotnetAssembly } from "./decompile";

describe(".NET assembly decompilation", () => {
  it("recognizes .dll and .exe assembly paths", () => {
    expect(isDotnetAssembly("/proj/bin/Debug/MyGame.dll")).toBe(true);
    expect(isDotnetAssembly("/proj/bin/Release/Tool.EXE")).toBe(true);
    expect(isDotnetAssembly("/proj/Program.cs")).toBe(false);
  });

  it("round-trips dotnet-ilspy: virtual URIs for C# and IL", () => {
    const csUri = dotnetDecompileUri("/proj/bin/MyLib.dll", false);
    expect(isVirtualUri(csUri)).toBe(true);
    expect(virtualName(csUri)).toBe("MyLib.cs");
    expect(virtualContainer(csUri)).toBe("MyLib.dll · C#");
    expect(dotnetDecompileOf(csUri)).toEqual({ path: "/proj/bin/MyLib.dll", il: false });

    const ilUri = dotnetDecompileUri("/proj/bin/MyLib.dll", true, "MyLib.Calc");
    expect(virtualName(ilUri)).toBe("Calc.il");
    expect(virtualContainer(ilUri)).toBe("MyLib.dll · IL");
    expect(dotnetDecompileOf(ilUri)).toEqual({ path: "/proj/bin/MyLib.dll", il: true, type: "MyLib.Calc" });
  });
});
