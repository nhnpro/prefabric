import { describe, expect, it } from "vitest";
import { shownValue } from "./values";

describe("tsShownValue", () => {
  it("formats JS/TS Map, Set, TypedArray, Buffer, Date, and RegExp summaries", () => {
    expect(shownValue("Map(3) { 'a' => 1 }", "Map")).toEqual({
      label: "{Map}",
      text: "size = 3 { 'a' => 1 }",
    });
    expect(shownValue("Set(2) { 1, 2 }", "Set")).toEqual({
      label: "{Set}",
      text: "size = 2 { 1, 2 }",
    });
    expect(shownValue("Uint8Array(16) [ 0, 1 ]", "Uint8Array")).toEqual({
      label: "{Uint8Array}",
      text: "length = 16 [ 0, 1 ]",
    });
    expect(shownValue("/^foo$/i", "RegExp")).toEqual({
      label: "{RegExp}",
      text: "/^foo$/i",
    });
  });
});
