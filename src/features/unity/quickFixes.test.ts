import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import type { MessageData } from "./messages";
import type { UnityDeps } from "./bases";
import { analyzeUnityHotPaths } from "./performance";
import { unityQuickFixFor } from "./quickFixes";

const DATA: MessageData = {
  unity: "6000.3",
  types: {
    MonoBehaviour: {
      base: null,
      docs: "https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/monobehaviour",
      messages: [],
    },
  },
};

const deps: UnityDeps = {
  data: async () => DATA,
  supertypes: async () => [],
  text: async () => "",
};

function applyFix(doc: string, changes: Array<{ from: number; to: number; insert: string }>): string {
  const state = EditorState.create({ doc });
  return state.update({ changes }).state.doc.toString();
}

describe("Unity hot-path Quick Fixes", () => {
  it("rewrites .tag == and .tag != to CompareTag(...)", async () => {
    const code = [
      "public class Trigger : MonoBehaviour {",
      "  void Update() {",
      '    if (other.gameObject.tag == "Player") {}',
      '    if (other.tag != "Enemy") {}',
      "  }",
      "}",
    ].join("\n");
    const res = await analyzeUnityHotPaths("/proj/Assets/Trigger.cs", code, deps);
    const eq = res.issues.find((i) => i.rule === "tag-comparison")!;
    const fixEq = unityQuickFixFor(code, eq)!;
    expect(applyFix(code, fixEq.changes)).toContain('if (other.gameObject.CompareTag("Player")) {}');

    const neq = res.issues.filter((i) => i.rule === "tag-comparison")[1]!;
    const fixNeq = unityQuickFixFor(code, neq)!;
    expect(applyFix(code, fixNeq.changes)).toContain('if (!other.CompareTag("Enemy")) {}');
  });

  it("extracts Shader.PropertyToID and Animator.StringToHash static readonly fields and reuses existing ones", async () => {
    const code = [
      "public class Fx : MonoBehaviour {",
      "    void Update() {",
      '        mat.SetFloat("_GlowIntensity", 1f);',
      '        animator.SetTrigger("Attack");',
      "    }",
      "}",
    ].join("\n");
    const res = await analyzeUnityHotPaths("/proj/Assets/Fx.cs", code, deps);
    const shaderIssue = res.issues.find((i) => i.rule === "shader-string")!;
    const afterShader = applyFix(code, unityQuickFixFor(code, shaderIssue)!.changes);
    expect(afterShader).toContain(
      'private static readonly int GlowIntensityId = Shader.PropertyToID("_GlowIntensity");',
    );
    expect(afterShader).toContain("mat.SetFloat(GlowIntensityId, 1f);");

    const res2 = await analyzeUnityHotPaths("/proj/Assets/Fx.cs", afterShader, deps);
    const animIssue = res2.issues.find((i) => i.rule === "animator-string")!;
    const afterAnim = applyFix(afterShader, unityQuickFixFor(afterShader, animIssue)!.changes);
    expect(afterAnim).toContain('private static readonly int AttackHash = Animator.StringToHash("Attack");');
    expect(afterAnim).toContain("animator.SetTrigger(AttackHash);");

    // Reuses an already-declared field instead of duplicating it.
    const reuseDoc = [
      "public class Fx : MonoBehaviour {",
      '    private static readonly int ExistingGlow = Shader.PropertyToID("_Glow");',
      "    void Update() {",
      '        mat.SetFloat("_Glow", 2f);',
      "    }",
      "}",
    ].join("\n");
    const res3 = await analyzeUnityHotPaths("/proj/Assets/Fx.cs", reuseDoc, deps);
    const reused = applyFix(reuseDoc, unityQuickFixFor(reuseDoc, res3.issues[0]!)!.changes);
    expect(reused).toContain("mat.SetFloat(ExistingGlow, 2f);");
    expect(reused.match(/Shader\.PropertyToID/g)).toHaveLength(1);
  });

  it("caches Camera.main in a new Awake() or inserts into an existing Awake()", async () => {
    const withoutAwake = [
      "public class Cam : MonoBehaviour {",
      "    void Update() {",
      "        var p = Camera.main.transform.position;",
      "    }",
      "}",
    ].join("\n");
    const r1 = await analyzeUnityHotPaths("/proj/Assets/Cam.cs", withoutAwake, deps);
    const fixed1 = applyFix(withoutAwake, unityQuickFixFor(withoutAwake, r1.issues[0]!)!.changes);
    expect(fixed1).toContain("private Camera _mainCamera;");
    expect(fixed1).toContain("private void Awake()");
    expect(fixed1).toContain("_mainCamera = Camera.main;");
    expect(fixed1).toContain("var p = _mainCamera.transform.position;");

    const withAwake = [
      "public class Cam : MonoBehaviour {",
      "    void Awake() {",
      "        Init();",
      "    }",
      "    void Update() {",
      "        var p = Camera.main.transform.position;",
      "    }",
      "}",
    ].join("\n");
    const r2 = await analyzeUnityHotPaths("/proj/Assets/Cam.cs", withAwake, deps);
    const fixed2 = applyFix(withAwake, unityQuickFixFor(withAwake, r2.issues[0]!)!.changes);
    expect(fixed2).toContain("private Camera _mainCamera;");
    expect(fixed2.match(/\bAwake\s*\(/g)).toHaveLength(1);
    expect(fixed2).toContain("_mainCamera = Camera.main;");
    expect(fixed2).toContain("var p = _mainCamera.transform.position;");
  });
});
