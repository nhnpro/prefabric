import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import {
  linkedStyleSources,
  normalizeUxmlSrc,
  ussClassesIn,
  uxmlAssetCandidates,
  uxmlCompletionSource,
  uxmlLinkAtLine,
} from "./uxml";

describe("Unity UXML intelligence", () => {
  it("normalizes project://database URLs and computes candidate asset paths", () => {
    expect(normalizeUxmlSrc("project://database/Assets/UI/Main%20Menu.uss?fileID=7433441132597879392&guid=abc")).toBe(
      "Assets/UI/Main Menu.uss",
    );
    expect(uxmlAssetCandidates("/proj/Assets/UI/Hud.uxml", "/proj", "../Common/Theme.uss")).toEqual([
      "/proj/Assets/Common/Theme.uss",
    ]);
    expect(
      uxmlAssetCandidates("/proj/Assets/UI/Hud.uxml", "/proj", "project://database/Assets/UI/Theme.uss?fileID=1"),
    ).toEqual(["/proj/Assets/UI/Theme.uss"]);
  });

  it("extracts linked <Style> sources and USS class selectors with line numbers", () => {
    const uxml = [
      '<ui:UXML xmlns:ui="UnityEngine.UIElements">',
      '  <Style src="project://database/Assets/UI/Hud.uss?fileID=1" />',
      '  <ui:Style src="../Shared/Base.uss" />',
      "</ui:UXML>",
    ].join("\n");
    expect(linkedStyleSources(uxml)).toEqual(["project://database/Assets/UI/Hud.uss?fileID=1", "../Shared/Base.uss"]);

    const uss = [
      "/* .commented-out { color: red; } */",
      ".primary-btn, .secondary-btn {",
      "  padding: 4px;",
      "  background-image: url('foo.png');",
      "}",
      ".hud-panel > .title-label {",
      "  font-size: 16px;",
      "}",
    ].join("\n");
    expect(ussClassesIn(uss)).toEqual([
      { name: "primary-btn", line: 1, col: 1 },
      { name: "secondary-btn", line: 1, col: 15 },
      { name: "hud-panel", line: 5, col: 1 },
      { name: "title-label", line: 5, col: 14 },
    ]);
  });

  it("detects src/path and class links at cursor", () => {
    const styleLine = '  <Style src="Theme.uss" />';
    expect(uxmlLinkAtLine(styleLine, 0, styleLine.indexOf("Theme"))).toEqual({
      kind: "src",
      target: "Theme.uss",
      from: styleLine.indexOf("Theme.uss"),
      to: styleLine.indexOf("Theme.uss") + "Theme.uss".length,
    });

    const btnLine = '  <ui:Button class="btn primary-btn" text="Play" />';
    expect(uxmlLinkAtLine(btnLine, 0, btnLine.indexOf("primary") + 2)).toEqual({
      kind: "class",
      className: "primary-btn",
      from: btnLine.indexOf("primary-btn"),
      to: btnLine.indexOf("primary-btn") + "primary-btn".length,
    });
  });

  it("completes <ui:>, <uie:>, attributes, enum values, and linked USS classes", async () => {
    const source = uxmlCompletionSource("/proj/Assets/UI/Hud.uxml", async () => ["hud-panel", "primary-btn"]);

    const uiDoc = "<ui:But";
    const uiRes = await source(new CompletionContext(EditorState.create({ doc: uiDoc }), uiDoc.length, false));
    expect(uiRes?.options.some((o) => o.label === "Button")).toBe(true);
    expect(uiRes?.options.some((o) => o.label === "ObjectField")).toBe(false);

    const uieDoc = "<uie:Obj";
    const uieRes = await source(new CompletionContext(EditorState.create({ doc: uieDoc }), uieDoc.length, false));
    expect(uieRes?.options.some((o) => o.label === "ObjectField")).toBe(true);
    expect(uieRes?.options.some((o) => o.label === "Button")).toBe(false);

    const attrDoc = "<ui:Button pick";
    const attrRes = await source(new CompletionContext(EditorState.create({ doc: attrDoc }), attrDoc.length, false));
    expect(attrRes?.options.some((o) => o.label === "picking-mode")).toBe(true);

    const valDoc = '<ui:Button picking-mode="Pos';
    const valRes = await source(new CompletionContext(EditorState.create({ doc: valDoc }), valDoc.length, false));
    expect(valRes?.options.map((o) => o.label)).toEqual(["Position", "Ignore"]);

    const clsDoc = '<ui:UXML><Style src="Hud.uss" /><ui:Button class="pri" /></ui:UXML>';
    const clsPos = clsDoc.indexOf("pri") + 3;
    const clsRes = await source(new CompletionContext(EditorState.create({ doc: clsDoc }), clsPos, false));
    expect(clsRes?.options.map((o) => o.label)).toEqual(["hud-panel", "primary-btn"]);
  });
});
