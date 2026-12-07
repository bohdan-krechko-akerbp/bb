import { describe, expect, it } from "vitest";
import {
  makeSidebarEnvironment,
  makeSidebarThread,
  type SidebarThreadOverrides,
} from "./fixtures.js";
import { buildPinnedSidebarState } from "./pinned-sidebar-threads.js";
import type { SidebarThread } from "./sidebar-thread.js";

function createThread(overrides: SidebarThreadOverrides = {}): SidebarThread {
  return makeSidebarThread({
    id: "thr_1",
    projectId: "proj_1",
    title: "Thread",
    titleFallback: "Thread",
    lastReadAt: 0,
    latestAttentionAt: 2,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  });
}

function rootIds(state: ReturnType<typeof buildPinnedSidebarState>): string[] {
  return state.rootNodes.map((node) => node.thread.id);
}

describe("buildPinnedSidebarState", () => {
  it("drops an out-of-lifecycle pinned root with no in-lifecycle descendant", () => {
    const state = buildPinnedSidebarState({
      lifecycles: { includeActive: true, includeArchived: false },
      threads: [
        createThread({
          id: "thr_pinned_archived",
          pinnedAt: 1,
          archivedAt: 5,
        }),
      ],
    });
    expect(rootIds(state)).toEqual([]);
  });

  it("keeps an out-of-lifecycle pinned root that anchors an in-lifecycle descendant", () => {
    const state = buildPinnedSidebarState({
      lifecycles: { includeActive: true, includeArchived: false },
      threads: [
        createThread({
          id: "thr_pinned_archived",
          pinnedAt: 1,
          archivedAt: 5,
        }),
        createThread({
          id: "thr_active_child",
          parentThreadId: "thr_pinned_archived",
        }),
      ],
    });
    expect(rootIds(state)).toEqual(["thr_pinned_archived"]);
  });

  it("orders children of pinned roots by recent status activity", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({ id: "parent", pinnedAt: 1_000 }),
        createThread({
          id: "older",
          parentThreadId: "parent",
          createdAt: 1,
          experimental_statusChangedAt: 30,
        }),
        createThread({
          id: "newer",
          parentThreadId: "parent",
          createdAt: 2,
          experimental_statusChangedAt: 20,
        }),
      ],
    });
    expect(
      state.rootNodes[0]?.children.map((item) =>
        item.kind === "thread" ? item.node.thread.id : item.kind,
      ),
    ).toEqual(["older", "newer"]);
  });

  it("sorts visible pinned roots by global pin sort key", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "unpinned",
          createdAt: 4,
        }),
        createThread({
          id: "pinned-late",
          pinnedAt: 1_000,
          pinSortKey: "b",
        }),
        createThread({
          id: "pinned-early",
          pinnedAt: 2_000,
          pinSortKey: "a",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["pinned-early", "pinned-late"]);
    expect([...state.effectivePinnedThreadIds].sort()).toEqual([
      "pinned-early",
      "pinned-late",
    ]);
  });

  it("orders pin sort keys by codepoint, not locale", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "pinned-lower",
          pinnedAt: 1_000,
          pinSortKey: "a",
        }),
        createThread({
          id: "pinned-upper",
          pinnedAt: 2_000,
          pinSortKey: "Z",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["pinned-upper", "pinned-lower"]);
  });

  it("moves every descendant with a pinned parent regardless of type", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "standard-parent",
          pinnedAt: 1_000,
          pinSortKey: "a",
        }),
        createThread({
          id: "manager-child",
          parentThreadId: "standard-parent",
        }),
        createThread({
          id: "standard-grandchild",
          parentThreadId: "manager-child",
        }),
        createThread({
          id: "root",
        }),
      ],
    });

    expect([...state.effectivePinnedThreadIds].sort()).toEqual([
      "manager-child",
      "standard-grandchild",
      "standard-parent",
    ]);
    expect(rootIds(state)).toEqual(["standard-parent"]);
    expect(state.rootNodes[0]?.stats.childCount).toBe(2);
  });

  it("renders an explicitly pinned child as a root when its parent is not pinned", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "parent",
        }),
        createThread({
          id: "child",
          parentThreadId: "parent",
          pinnedAt: 1_000,
          pinSortKey: "a",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["child"]);
  });

  it("does not pull source-derived forks in as pinned descendants", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "parent",
          pinnedAt: 1_000,
          pinSortKey: "a",
        }),
        createThread({
          id: "fork",
          sourceThreadId: "parent",
          originKind: "fork",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["parent"]);
    expect(state.rootNodes[0]?.stats.childCount).toBe(0);
  });

  it("hides an explicitly pinned child under its pinned ancestor root", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "parent",
          pinnedAt: 2_000,
          pinSortKey: "a",
        }),
        createThread({
          id: "child",
          parentThreadId: "parent",
          pinnedAt: 1_000,
          pinSortKey: "b",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["parent"]);
    expect(state.rootNodes[0]?.children[0]).toMatchObject({
      kind: "thread",
    });
    expect(state.rootNodes[0]?.stats.childCount).toBe(1);
  });

  it("keeps pinned roots flat even when they have sections", () => {
    const state = buildPinnedSidebarState({
      threads: [
        createThread({
          id: "a",
          title: "Alpha",
          sectionId: "sec_work",
          pinnedAt: 1_000,
          pinSortKey: "a",
        }),
      ],
    });

    expect(rootIds(state)).toEqual(["a"]);
  });

  it("includes hidden archived pinned threads and their snoozed live descendants only when includeHidden is set", () => {
    const threads = [
      createThread({
        id: "visible-root",
        pinnedAt: 2_000,
        pinSortKey: "a",
      }),
      createThread({
        id: "hidden-active-child",
        parentThreadId: "visible-root",
        isHidden: true,
      }),
      createThread({
        id: "hidden-child",
        parentThreadId: "visible-root",
        isHidden: true,
        archivedAt: 3,
      }),
      createThread({
        id: "hidden-active-root",
        pinnedAt: 500,
        pinSortKey: "c",
        isHidden: true,
      }),
      createThread({
        id: "hidden-root",
        pinnedAt: 1_000,
        pinSortKey: "b",
        isHidden: true,
        archivedAt: 4,
      }),
      createThread({
        id: "hidden-active-root-child",
        parentThreadId: "hidden-root",
        isHidden: true,
      }),
      createThread({
        id: "hidden-root-child",
        parentThreadId: "hidden-root",
        isHidden: true,
        archivedAt: 5,
      }),
    ];

    const excluded = buildPinnedSidebarState({ threads });
    expect(rootIds(excluded)).toEqual(["visible-root"]);
    expect(excluded.rootNodes[0]?.stats.childCount).toBe(0);

    const included = buildPinnedSidebarState({
      includeHidden: true,
      threads,
    });
    expect(rootIds(included)).toEqual(["visible-root", "hidden-root"]);
    expect(included.rootNodes[0]?.children).toMatchObject([
      { kind: "thread", node: { thread: { id: "hidden-child" } } },
    ]);
    expect(included.rootNodes[1]?.children).toMatchObject([
      { kind: "thread", node: { thread: { id: "hidden-root-child" } } },
      { kind: "thread", node: { thread: { id: "hidden-active-root-child" } } },
    ]);
  });

  it("retains pinned environment groups when environment grouping is enabled", () => {
    const environment = makeSidebarEnvironment({
      id: "env_worktree",
      isWorktree: true,
      name: "Reviewer worktree group",
    });
    const threads = [
      createThread({ id: "first", pinnedAt: 2_000, environment }),
      createThread({ id: "second", pinnedAt: 1_000, environment }),
    ];

    const grouped = buildPinnedSidebarState({
      groupEnvironmentThreads: true,
      threads,
    });
    const flat = buildPinnedSidebarState({
      groupEnvironmentThreads: false,
      threads,
    });

    expect(grouped.rootItems).toHaveLength(1);
    expect(grouped.rootItems[0]).toMatchObject({
      kind: "environment",
      group: { environmentId: "env_worktree" },
    });
    expect(rootIds(grouped)).toEqual(["first", "second"]);
    expect(flat.rootItems.map((item) => item.kind)).toEqual([
      "thread",
      "thread",
    ]);
  });

  it("leaves the pinned section unchanged by unpinned snoozed live rows", () => {
    const pinned = [
      createThread({ id: "pinned-root", pinnedAt: 1 }),
      createThread({ id: "pinned-child", parentThreadId: "pinned-root" }),
    ];
    const snoozed = [
      createThread({ id: "snoozed-parent", isHidden: true }),
      createThread({
        id: "snoozed-archived",
        parentThreadId: "snoozed-parent",
        isHidden: true,
        archivedAt: 5,
      }),
      createThread({
        id: "snoozed-live",
        parentThreadId: "snoozed-parent",
        isHidden: true,
      }),
    ];
    const lifecycles = { includeActive: true, includeArchived: true };
    const before = buildPinnedSidebarState({
      includeHidden: true,
      lifecycles,
      threads: pinned,
    });
    const after = buildPinnedSidebarState({
      includeHidden: true,
      lifecycles,
      threads: [...pinned, ...snoozed],
    });
    expect([...after.effectivePinnedThreadIds]).toEqual([
      ...before.effectivePinnedThreadIds,
    ]);
    expect(rootIds(after)).toEqual(["pinned-root"]);
    expect(after.rootItems).toEqual(before.rootItems);
  });
});
