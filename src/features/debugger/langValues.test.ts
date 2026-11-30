import { describe, expect, it } from "vitest";
import { shownValue } from "./values";

describe("languageShownValue (Rust)", () => {
  it("formats Rust stdlib strings, collections, Option, and Result cleanly", () => {
    expect(shownValue('"hello"', "alloc::string::String")).toEqual({ label: null, text: '"hello"' });
    expect(shownValue('"world"', "&str")).toEqual({ label: null, text: '"world"' });
    expect(shownValue("(size=3) [1, 2, 3]", "alloc::vec::Vec<i32, alloc::alloc::Global>")).toEqual({
      label: "{Vec<i32>}",
      text: "len = 3 [1, 2, 3]",
    });
    expect(
      shownValue(
        "(size=2)",
        "std::collections::hash::map::HashMap<alloc::string::String, i32, std::hash::random::RandomState>",
      ),
    ).toEqual({
      label: "{HashMap<String, i32>}",
      text: "len = 2",
    });
    expect(shownValue("Some(42)", "core::option::Option<i32>")).toEqual({
      label: "{Option<i32>}",
      text: "Some(42)",
    });
  });
});
