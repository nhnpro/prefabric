import { describe, expect, it } from "vitest";
import { enforceTabLimit, initialTabsState, openTab, togglePin, type Tab } from "./model/tabs";

function fileInput(i: number) {
  const path = `/repo/src/File${i}.ts`;
  return { kind: "file" as const, key: path, path };
}

describe("many-tabs scalability", () => {
  it("enforceTabLimit evicts excess tabs in one pass while respecting pinned, active, keep, protected, and unchanged policy", () => {
    let state = initialTabsState();
    const paneId = state.activePane;
    for (let i = 0; i < 200; i++) {
      state = openTab(state, paneId, fileInput(i), { preview: false }).state;
    }
    const tabs = state.panes[paneId]!.tabs;
    // Pin the first two tabs and mark tab 5 dirty.
    state = togglePin(state, paneId, tabs[0]!.id);
    state = togglePin(state, paneId, tabs[1]!.id);
    const dirtyId = tabs[5]!.id;
    const protectedId = tabs[10]!.id;
    const keepId = tabs[15]!.id;
    const activeId = state.panes[paneId]!.active!;

    const next = enforceTabLimit(
      state,
      paneId,
      30,
      "unchanged",
      (t: Tab) => t.id === dirtyId,
      keepId,
      (t: Tab) => t.id === protectedId,
    );

    const remaining = next.panes[paneId]!.tabs;
    const remainingIds = new Set(remaining.map((t) => t.id));
    // 2 pinned + 30 unpinned = 32 tabs
    expect(remaining.filter((t) => !t.pinned)).toHaveLength(30);
    expect(remaining).toHaveLength(32);
    expect(remainingIds.has(tabs[0]!.id)).toBe(true);
    expect(remainingIds.has(tabs[1]!.id)).toBe(true);
    expect(remainingIds.has(dirtyId)).toBe(true);
    expect(remainingIds.has(protectedId)).toBe(true);
    expect(remainingIds.has(keepId)).toBe(true);
    expect(remainingIds.has(activeId)).toBe(true);
    // Most recently used tabs (end of open sequence) are kept; oldest clean tabs are evicted.
    expect(remainingIds.has(tabs[199]!.id)).toBe(true);
    expect(remainingIds.has(tabs[2]!.id)).toBe(false);
    expect(remainingIds.has(tabs[3]!.id)).toBe(false);
  });

  it("enforceTabLimit with lru policy evicts oldest tabs regardless of dirty flag", () => {
    let state = initialTabsState();
    const paneId = state.activePane;
    for (let i = 0; i < 50; i++) {
      state = openTab(state, paneId, fileInput(i), { preview: false }).state;
    }
    const oldestId = state.panes[paneId]!.tabs[0]!.id;
    const next = enforceTabLimit(state, paneId, 10, "lru", (t: Tab) => t.id === oldestId);
    const remaining = next.panes[paneId]!.tabs;
    expect(remaining).toHaveLength(10);
    expect(remaining.some((t) => t.id === oldestId)).toBe(false);
  });
});
