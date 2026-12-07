// @vitest-environment jsdom

import {
  act,
  cleanup,
  renderHook as renderHookBase,
} from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { PERSONAL_PROJECT_ID, type ThreadListEntry } from "@bb/domain";
import { getThreadConversationCollapsedAtom } from "@/components/secondary-panel/threadSecondaryPanelAtoms";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import {
  useSidebarThreadActions,
  useSidebarThreadDraft,
  useSidebarThreadDraftIds,
  useSidebarThreadRowStatus,
  useSidebarThreadRowStatuses,
  useSidebarThreadShortcut,
  useSidebarThreads,
} from "./plugin-sidebar-hooks";
import {
  clearPluginThreadRowStatuses,
  setPluginThreadRowStatus,
} from "./plugin-thread-row-status";
import { useEnvironmentProviders } from "./plugin-sdk-hooks";
import { SidebarThreadShortcutKeysContext } from "@/components/sidebar/sidebarThreadShortcuts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { sidebarNavigationQueryKey } from "@/hooks/queries/query-keys";
import { useRootComposeProjectId } from "./root-compose-selection";

const renderHook: typeof renderHookBase = (callback, options) => {
  const queryClient = new QueryClient();
  if (state.data !== undefined) {
    queryClient.setQueryData(sidebarNavigationQueryKey(), state.data);
  }
  return renderHookBase(callback, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
    ...options,
  });
};

const actions = vi.hoisted(() => ({
  navigate: vi.fn(),
}));

function composeProjectId(): string {
  return renderHook(() => useRootComposeProjectId()).result.current[0];
}

const mutations = vi.hoisted(() => ({
  pinThreadAsync: vi.fn(),
  unpinThreadAsync: vi.fn(),
  updateThreadAsync: vi.fn(),
}));

type SidebarSection = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
};

const state = vi.hoisted(() => ({
  data: undefined as
    | {
        sections: SidebarSection[];
        projects: { id: string; name: string; threads: ThreadListEntry[] }[];
        personalProject: {
          id: string;
          name: string;
          threads: ThreadListEntry[];
        };
      }
    | undefined,
}));

const archiveQuery = vi.hoisted(() => ({
  data: undefined as ThreadListEntry[] | undefined,
  isLoadingError: false,
}));
const archiveEnabled = vi.hoisted(() => vi.fn());
const anchorQuery = vi.hoisted(() => ({
  data: undefined as ThreadListEntry[] | undefined,
  isLoadingError: false,
  isPlaceholderData: false,
}));
const anchorHook = vi.hoisted(() => vi.fn());
const subtreeQuery = vi.hoisted(() => ({
  data: [] as ThreadListEntry[] | undefined,
  isLoadingError: false,
  isPlaceholderData: false,
}));
const subtreeHook = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/queries/thread-queries", () => ({
  useAllArchivedThreads: (options: { enabled?: boolean }) => {
    archiveEnabled(options.enabled);
    return archiveQuery;
  },
  useSidebarParentAnchors: (
    parentIds: readonly string[],
    options?: { enabled?: boolean },
  ) => {
    anchorHook(parentIds, options);
    return anchorQuery;
  },
  useSidebarSnoozedSubtrees: (
    seedIds: readonly string[],
    options?: { enabled?: boolean },
  ) => {
    subtreeHook(seedIds, options);
    return subtreeQuery;
  },
}));

vi.mock("@/hooks/queries/sidebar-navigation-query", () => ({
  useSidebarNavigation: () => ({ data: state.data, isError: false }),
}));

vi.mock("@/hooks/queries/host-queries", () => {
  const hosts: never[] = [];
  return { useHosts: () => ({ data: hosts }) };
});

vi.mock("@/components/thread/ThreadActionsProvider", () => ({
  useThreadActions: () => ({
    requestArchive: vi.fn(),
    requestDelete: vi.fn(),
    togglePin: vi.fn(),
    toggleRead: vi.fn(),
  }),
}));

vi.mock("@/hooks/mutations/thread-state-mutations", () => ({
  usePinThread: () => ({ mutateAsync: mutations.pinThreadAsync }),
  useUnpinThread: () => ({ mutateAsync: mutations.unpinThreadAsync }),
  useUpdateThread: () => ({ mutateAsync: mutations.updateThreadAsync }),
}));

vi.mock("@/components/ui/app-route-anchor", () => ({
  useRouteNavigate: () => actions.navigate,
}));

vi.mock("@bb/shared-ui/hooks/use-compact-viewport", () => ({
  useIsCompactViewport: () => false,
}));

const environmentProviders = vi.hoisted(() => ({
  providers: undefined as readonly Record<string, unknown>[] | undefined,
}));

vi.mock("@/hooks/queries/environment-provider-queries", () => ({
  useSystemEnvironmentProviders: () => ({
    providers: environmentProviders.providers,
  }),
}));

const drafts = vi.hoisted(() => ({
  threadIds: new Set<string>(),
  listeners: new Set<() => void>(),
  notify() {
    for (const listener of drafts.listeners) listener();
  },
}));

vi.mock("@/hooks/usePromptDraftStorage", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    drafts.listeners.add(listener);
    return () => drafts.listeners.delete(listener);
  };
  return {
    usePromptDraftHasInput: (scope: { threadId: string }) =>
      useSyncExternalStore(subscribe, () =>
        drafts.threadIds.has(scope.threadId),
      ),
    usePromptDraftInputThreadIds: (threads: readonly { id: string }[]) => {
      const snapshot = useSyncExternalStore(subscribe, () =>
        threads
          .map((thread) => (drafts.threadIds.has(thread.id) ? "1" : "0"))
          .join(""),
      );
      return new Set(
        threads.filter((_, index) => snapshot[index] === "1").map((t) => t.id),
      );
    },
  };
});

function payload(threads: ThreadListEntry[], sections: SidebarSection[] = []) {
  return {
    sections,
    projects: [{ id: "proj_app", name: "App", threads }],
    personalProject: { id: PERSONAL_PROJECT_ID, name: "Personal", threads: [] },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.data = undefined;
  archiveQuery.data = undefined;
  archiveQuery.isLoadingError = false;
  anchorQuery.data = undefined;
  anchorQuery.isLoadingError = false;
  anchorQuery.isPlaceholderData = false;
  subtreeQuery.data = [];
  subtreeQuery.isLoadingError = false;
  subtreeQuery.isPlaceholderData = false;
  drafts.threadIds.clear();
  clearPluginThreadRowStatuses("plugin-a");
  environmentProviders.providers = undefined;
});

describe("useSidebarThreads", () => {
  it("keeps DTO identity for entries that did not change across a sidebar update", () => {
    const stable = makeThreadListEntry({ id: "thr_stable", title: "Stable" });
    const changing = makeThreadListEntry({ id: "thr_changing", title: "One" });
    state.data = payload([stable, changing]);
    const { result, rerender } = renderHook(() => useSidebarThreads());
    const before = result.current.threads;
    expect(before.map((thread) => thread.id)).toEqual([
      "thr_stable",
      "thr_changing",
    ]);

    state.data = payload([
      stable,
      makeThreadListEntry({ id: "thr_changing", title: "Two" }),
    ]);
    rerender();
    const after = result.current.threads;
    expect(after).not.toBe(before);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[1]?.title).toBe("Two");
  });

  it("shares DTO identity between two consumers of the same payload", () => {
    const stable = makeThreadListEntry({ id: "thr_stable", title: "Stable" });
    state.data = payload([stable]);
    const first = renderHook(() => useSidebarThreads());
    const second = renderHook(() => useSidebarThreads());
    expect(second.result.current.threads[0]).toBe(
      first.result.current.threads[0],
    );
    const before = first.result.current.threads[0];
    first.rerender();
    second.rerender();
    expect(first.result.current.threads[0]).toBe(before);
    expect(second.result.current.threads[0]).toBe(before);
  });
});

describe("sidebar lifecycle selection", () => {
  it("keeps active reads archive-free and selects archived, both, and active again", async () => {
    const active = makeThreadListEntry({ id: "thr_active", archivedAt: null });
    const archived = makeThreadListEntry({
      id: "thr_archived",
      archivedAt: 42,
    });
    state.data = payload([active, archived]);
    archiveQuery.data = [archived, active, archived];
    const { result, rerender } = renderHook(
      ({ lifecycles }: { lifecycles: ("active" | "archived")[] }) =>
        useSidebarThreads({ experimental_lifecycles: lifecycles }),
      { initialProps: { lifecycles: ["active"] } },
    );
    expect(archiveEnabled).toHaveBeenLastCalledWith(false);
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      active.id,
    ]);
    expect(result.current.experimental_archived).toBeNull();
    rerender({ lifecycles: ["archived"] });
    expect(archiveEnabled).toHaveBeenLastCalledWith(true);
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      archived.id,
    ]);
    expect(result.current.experimental_archived).toMatchObject({
      status: "ready",
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
    });
    await result.current.experimental_archived?.fetchNextPage();
    rerender({ lifecycles: ["active", "archived"] });
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      archived.id,
      active.id,
    ]);
    rerender({ lifecycles: ["active"] });
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      active.id,
    ]);
    expect(result.current.experimental_archived).toBeNull();
  });

  it("merges every archived thread from every host and project without paging", () => {
    const active = makeThreadListEntry({
      id: "thr_active",
      projectId: "proj_app",
      archivedAt: null,
      environmentHostId: "host_a",
    });
    const archived = Array.from({ length: 51 }, (_, index) =>
      makeThreadListEntry({
        id: `thr_archived_${index}`,
        projectId: index % 2 === 0 ? "proj_app" : "proj_web",
        archivedAt: index + 1,
        environmentHostId: index % 2 === 0 ? "host_a" : "host_b",
      }),
    );
    state.data = {
      sections: [],
      projects: [
        { id: "proj_app", name: "App", threads: [active] },
        { id: "proj_web", name: "Web", threads: [] },
      ],
      personalProject: {
        id: PERSONAL_PROJECT_ID,
        name: "Personal",
        threads: [],
      },
    };
    archiveQuery.data = archived;
    const { result } = renderHook(() =>
      useSidebarThreads({
        experimental_lifecycles: ["active", "archived"],
      }),
    );
    expect(archiveEnabled).toHaveBeenLastCalledWith(true);
    expect(result.current.experimental_archived).toMatchObject({
      status: "ready",
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.threads).toHaveLength(archived.length + 1);
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      ...archived.map((thread) => thread.id),
      active.id,
    ]);
    expect(
      new Set(result.current.threads.map((thread) => thread.projectId)),
    ).toEqual(new Set(["proj_app", "proj_web"]));
    expect(
      new Set(
        result.current.threads.flatMap((thread) =>
          thread.host === null ? [] : [thread.host.id],
        ),
      ),
    ).toEqual(new Set(["host_a", "host_b"]));
    expect(result.current.projects.map((project) => project.id)).toEqual([
      "proj_app",
      "proj_web",
      PERSONAL_PROJECT_ID,
    ]);
  });

  it("reports archive loading and errors without hiding active rows in a combined view", () => {
    state.data = payload([makeThreadListEntry({ archivedAt: null })]);
    const { result, rerender } = renderHook(
      ({ lifecycles }: { lifecycles: ("active" | "archived")[] }) =>
        useSidebarThreads({ experimental_lifecycles: lifecycles }),
      { initialProps: { lifecycles: ["archived"] } },
    );
    expect(result.current.status).toBe("loading");
    archiveQuery.isLoadingError = true;
    rerender({ lifecycles: ["archived"] });
    expect(result.current.status).toBe("error");
    rerender({ lifecycles: ["active", "archived"] });
    expect(result.current.status).toBe("ready");
    expect(result.current.threads).toHaveLength(1);
    expect(result.current.experimental_archived?.status).toBe("error");
  });

  it("includes hidden archived threads and excludes hidden active threads when archived is on", () => {
    const active = makeThreadListEntry({ id: "thr_active", archivedAt: null });
    const archived = makeThreadListEntry({
      id: "thr_archived",
      archivedAt: 3,
    });
    const hiddenActive = makeThreadListEntry({
      id: "thr_hidden_active",
      visibility: "hidden",
      archivedAt: null,
    });
    const hiddenArchived = makeThreadListEntry({
      id: "thr_hidden_archived",
      visibility: "hidden",
      archivedAt: 4,
    });
    state.data = payload([active]);
    archiveQuery.data = [archived, hiddenActive, hiddenArchived, active];
    const { result, rerender } = renderHook(
      ({ lifecycles }: { lifecycles: ("active" | "archived")[] }) =>
        useSidebarThreads({ experimental_lifecycles: lifecycles }),
      { initialProps: { lifecycles: ["active"] } },
    );
    expect(archiveEnabled).toHaveBeenLastCalledWith(false);
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      active.id,
    ]);
    expect(result.current.experimental_archived).toBeNull();

    rerender({ lifecycles: ["active", "archived"] });
    expect(archiveEnabled).toHaveBeenLastCalledWith(true);
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      archived.id,
      hiddenArchived.id,
      active.id,
    ]);
    expect(
      result.current.threads.find((thread) => thread.id === hiddenArchived.id)
        ?.isHidden,
    ).toBe(true);
    expect(
      result.current.threads.find((thread) => thread.id === hiddenActive.id),
    ).toBeUndefined();
  });
});

describe("sidebar parent anchors", () => {
  it("keeps a hidden unarchived parent over its archived child and skips unrelated hidden threads", () => {
    const parent = makeThreadListEntry({
      id: "thr_parent",
      visibility: "hidden",
      archivedAt: null,
    });
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: 4,
    });
    const active = makeThreadListEntry({ id: "thr_active", archivedAt: null });
    const unrelated = makeThreadListEntry({
      id: "thr_unrelated",
      visibility: "hidden",
      archivedAt: null,
    });
    const extra = makeThreadListEntry({
      id: "thr_extra",
      visibility: "hidden",
      archivedAt: null,
    });
    state.data = payload([active]);
    archiveQuery.data = [child, unrelated];
    const { result, rerender } = renderHook(
      ({ lifecycles }: { lifecycles: ("active" | "archived")[] }) =>
        useSidebarThreads({ experimental_lifecycles: lifecycles }),
      { initialProps: { lifecycles: ["archived"] } },
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.experimental_archived?.status).toBe("loading");
    expect(result.current.status).toBe("loading");

    anchorQuery.data = [parent, extra];
    rerender({ lifecycles: ["archived"] });
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      parent.id,
    ]);

    rerender({ lifecycles: ["active", "archived"] });
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      active.id,
      parent.id,
    ]);
    expect(
      result.current.threads.some((thread) => thread.id === unrelated.id),
    ).toBe(false);
    expect(
      result.current.threads.some((thread) => thread.id === extra.id),
    ).toBe(false);
  });

  it("anchors an archived child to its visible active parent without fetching siblings", () => {
    const parent = makeThreadListEntry({ id: "thr_parent", archivedAt: null });
    const sibling = makeThreadListEntry({
      id: "thr_sibling",
      parentThreadId: parent.id,
      archivedAt: null,
    });
    const other = makeThreadListEntry({ id: "thr_other", archivedAt: null });
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: 3,
    });
    state.data = payload([parent, sibling, other]);
    archiveQuery.data = [child];
    const { result } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      parent.id,
    ]);
  });

  it("loads an archived parent for an active child and drops both once the child leaves", () => {
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: "thr_parent",
      archivedAt: null,
    });
    const parent = makeThreadListEntry({
      id: "thr_parent",
      visibility: "hidden",
      archivedAt: 8,
    });
    state.data = payload([child]);
    const { result, rerender } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["active"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
    ]);

    anchorQuery.data = [parent];
    rerender();
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      parent.id,
    ]);

    state.data = payload([]);
    rerender();
    expect(result.current.threads).toEqual([]);
    expect(anchorHook).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ enabled: false }),
    );
  });

  it("leaves a true orphan when the anchor query omits its parent", () => {
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: "thr_missing",
      visibility: "hidden",
      archivedAt: 2,
    });
    state.data = payload([]);
    archiveQuery.data = [child];
    anchorQuery.data = [];
    const { result } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      ["thr_missing"],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
    ]);
    expect(result.current.experimental_archived?.status).toBe("ready");
  });

  it("includes a hidden grandparent and parent above an archived child", () => {
    const grandparent = makeThreadListEntry({
      id: "thr_grand",
      visibility: "hidden",
      archivedAt: null,
    });
    const parent = makeThreadListEntry({
      id: "thr_parent",
      parentThreadId: grandparent.id,
      visibility: "hidden",
      archivedAt: null,
    });
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: 2,
    });
    state.data = payload([]);
    archiveQuery.data = [child];
    anchorQuery.data = [parent, grandparent];
    const { result } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      parent.id,
      grandparent.id,
    ]);
  });

  it("holds a combined view loading while a grown parent set refetches over placeholder data", () => {
    const parentOne = makeThreadListEntry({
      id: "thr_p1",
      visibility: "hidden",
      archivedAt: null,
    });
    const parentTwo = makeThreadListEntry({
      id: "thr_p2",
      visibility: "hidden",
      archivedAt: null,
    });
    const childOne = makeThreadListEntry({
      id: "thr_c1",
      parentThreadId: parentOne.id,
      visibility: "hidden",
      archivedAt: 2,
    });
    const childTwo = makeThreadListEntry({
      id: "thr_c2",
      parentThreadId: parentTwo.id,
      visibility: "hidden",
      archivedAt: 3,
    });
    state.data = payload([]);
    archiveQuery.data = [childOne];
    anchorQuery.data = [parentOne];
    const { result, rerender } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["active", "archived"] }),
    );
    expect(result.current.status).toBe("ready");

    archiveQuery.data = [childOne, childTwo];
    anchorQuery.isPlaceholderData = true;
    rerender();
    expect(anchorHook).toHaveBeenLastCalledWith(
      [parentOne.id, parentTwo.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.status).toBe("loading");
    expect(result.current.experimental_archived?.status).toBe("loading");

    anchorQuery.data = [parentOne, parentTwo];
    anchorQuery.isPlaceholderData = false;
    rerender();
    expect(result.current.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id).sort()).toEqual(
      [childOne.id, childTwo.id, parentOne.id, parentTwo.id].sort(),
    );
  });

  it("stays ready when an archived anchor leaves a shrunken parent set over placeholder data", () => {
    const parentOne = makeThreadListEntry({
      id: "thr_p1",
      visibility: "hidden",
      archivedAt: null,
    });
    const parentTwo = makeThreadListEntry({
      id: "thr_p2",
      visibility: "hidden",
      archivedAt: null,
    });
    const childOne = makeThreadListEntry({
      id: "thr_c1",
      parentThreadId: parentOne.id,
      visibility: "hidden",
      archivedAt: 2,
    });
    const childTwo = makeThreadListEntry({
      id: "thr_c2",
      parentThreadId: parentTwo.id,
      visibility: "hidden",
      archivedAt: 3,
    });
    state.data = payload([]);
    archiveQuery.data = [childOne, childTwo];
    anchorQuery.data = [parentOne, parentTwo];
    const statuses: string[] = [];
    const { result, rerender } = renderHook(() => {
      const value = useSidebarThreads({
        experimental_lifecycles: ["active", "archived"],
      });
      statuses.push(
        `${value.status}/${value.experimental_archived?.status ?? "none"}`,
      );
      return value;
    });
    expect(result.current.status).toBe("ready");
    const readyIndex = statuses.length;

    const archivedParentTwo = {
      ...parentTwo,
      visibility: "visible" as const,
      archivedAt: 4,
    };
    archiveQuery.data = [
      archivedParentTwo,
      childOne,
      { ...childTwo, visibility: "visible" as const },
    ];
    anchorQuery.isPlaceholderData = true;
    rerender();

    expect(anchorHook).toHaveBeenLastCalledWith(
      [parentOne.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(new Set(statuses.slice(readyIndex - 1))).toEqual(
      new Set(["ready/ready"]),
    );
    const rows = new Map(
      result.current.threads.map((thread) => [thread.id, thread]),
    );
    expect([...rows.keys()].sort()).toEqual(
      [childOne.id, childTwo.id, parentOne.id, parentTwo.id].sort(),
    );
    expect(rows.get(parentTwo.id)?.archivedAt).toBe(4);
    expect(rows.get(parentTwo.id)?.isHidden).toBe(false);
  });

  it("holds a combined view loading until an archived child's unloaded parent resolves", () => {
    const parent = makeThreadListEntry({
      id: "thr_parent",
      visibility: "hidden",
      archivedAt: null,
    });
    const child = makeThreadListEntry({
      id: "thr_child",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: 2,
    });
    state.data = payload([]);
    archiveQuery.data = [child];
    const { result, rerender } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["active", "archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.status).toBe("loading");
    expect(result.current.experimental_archived?.status).toBe("loading");

    anchorQuery.data = [parent];
    rerender();
    expect(result.current.status).toBe("ready");
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      child.id,
      parent.id,
    ]);
  });

  it("anchors an archived fork to its hidden source and maps the source as its display parent", () => {
    const source = makeThreadListEntry({
      id: "thr_source",
      visibility: "hidden",
      archivedAt: null,
    });
    const fork = makeThreadListEntry({
      id: "thr_fork",
      visibility: "hidden",
      archivedAt: 5,
      parentThreadId: null,
      originKind: "fork",
      sourceThreadId: source.id,
      lifecycleOwnerThreadId: source.id,
    });
    state.data = payload([]);
    archiveQuery.data = [fork];
    anchorQuery.data = [source];
    const { result } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [source.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      fork.id,
      source.id,
    ]);
    expect(
      result.current.threads.find((thread) => thread.id === fork.id)
        ?.parentThreadId,
    ).toBe(source.id);
  });

  it("requests no anchors for an archived thread with no links and keeps it a root", () => {
    const plain = makeThreadListEntry({
      id: "thr_plain",
      visibility: "hidden",
      archivedAt: 7,
    });
    state.data = payload([]);
    archiveQuery.data = [plain];
    const { result } = renderHook(() =>
      useSidebarThreads({ experimental_lifecycles: ["archived"] }),
    );
    expect(anchorHook).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      plain.id,
    ]);
    expect(result.current.threads[0]?.parentThreadId).toBeNull();
  });
});

describe("snoozed subtrees in the archived view", () => {
  function snoozedTree() {
    const parent = makeThreadListEntry({
      id: "thr_parent",
      visibility: "hidden",
      archivedAt: null,
    });
    const review = makeThreadListEntry({
      id: "thr_review",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: 4,
    });
    const plan = makeThreadListEntry({
      id: "thr_plan",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: null,
    });
    const explore = makeThreadListEntry({
      id: "thr_explore",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: null,
    });
    const contribute = makeThreadListEntry({
      id: "thr_contribute",
      parentThreadId: parent.id,
      visibility: "hidden",
      archivedAt: null,
    });
    const grandchild = makeThreadListEntry({
      id: "thr_grandchild",
      parentThreadId: contribute.id,
      visibility: "hidden",
      archivedAt: null,
    });
    return { parent, review, plan, explore, contribute, grandchild };
  }

  function renderSidebar(lifecycles: ("active" | "archived")[]) {
    return renderHook(
      ({ lifecycles: current }: { lifecycles: ("active" | "archived")[] }) =>
        useSidebarThreads({ experimental_lifecycles: current }),
      { initialProps: { lifecycles } },
    );
  }

  it("nests every live descendant of a snoozed parent exactly once", () => {
    const tree = snoozedTree();
    const active = makeThreadListEntry({ id: "thr_active", archivedAt: null });
    state.data = payload([active]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = [
      tree.plan,
      tree.explore,
      tree.contribute,
      tree.grandchild,
    ];
    const { result } = renderSidebar(["active", "archived"]);

    expect(subtreeHook).toHaveBeenLastCalledWith(
      [tree.parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.status).toBe("ready");
    expect(result.current.experimental_archived?.status).toBe("ready");
    const ids = result.current.threads.map((thread) => thread.id);
    expect(ids.sort()).toEqual(
      [
        active.id,
        tree.parent.id,
        tree.review.id,
        tree.plan.id,
        tree.explore.id,
        tree.contribute.id,
        tree.grandchild.id,
      ].sort(),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      result.current.threads.find((thread) => thread.id === tree.grandchild.id),
    ).toMatchObject({ parentThreadId: tree.contribute.id, isHidden: true });
  });

  it("seeds only the topmost shown hidden rows", () => {
    const tree = snoozedTree();
    const visibleParent = makeThreadListEntry({
      id: "thr_visible_parent",
      archivedAt: null,
    });
    const hiddenUnderVisible = makeThreadListEntry({
      id: "thr_hidden_under_visible",
      parentThreadId: visibleParent.id,
      visibility: "hidden",
      archivedAt: 6,
    });
    const hiddenRoot = makeThreadListEntry({
      id: "thr_hidden_root",
      visibility: "hidden",
      archivedAt: 5,
    });
    const hiddenFork = makeThreadListEntry({
      id: "thr_hidden_fork",
      parentThreadId: null,
      originKind: "fork",
      sourceThreadId: tree.parent.id,
      visibility: "hidden",
      archivedAt: 7,
    });
    const visibleArchived = makeThreadListEntry({
      id: "thr_visible_archived",
      archivedAt: 8,
    });
    const liveChild = makeThreadListEntry({
      id: "thr_live_child",
      parentThreadId: tree.parent.id,
      archivedAt: null,
    });
    state.data = payload([visibleParent, liveChild]);
    archiveQuery.data = [
      tree.review,
      hiddenUnderVisible,
      hiddenRoot,
      hiddenFork,
      visibleArchived,
    ];
    anchorQuery.data = [tree.parent];
    renderSidebar(["active", "archived"]);

    expect(subtreeHook).toHaveBeenLastCalledWith(
      [hiddenFork.id, hiddenRoot.id, hiddenUnderVisible.id, tree.parent.id],
      expect.objectContaining({ enabled: true }),
    );
  });

  it("never requests or adds snoozed rows with Archived off or in archived-only mode", () => {
    const tree = snoozedTree();
    const active = makeThreadListEntry({ id: "thr_active", archivedAt: null });
    state.data = payload([active]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = [tree.plan, tree.contribute, tree.grandchild];
    const { result, rerender } = renderSidebar(["active"]);

    expect(subtreeHook).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      active.id,
    ]);

    rerender({ lifecycles: ["archived"] });
    expect(subtreeHook).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      tree.review.id,
      tree.parent.id,
    ]);
    expect(
      subtreeHook.mock.calls.every(([, options]) => !options.enabled),
    ).toBe(true);
  });

  it("keeps the subtree query off while placeholder anchors miss a parent", () => {
    const tree = snoozedTree();
    const previousAnchor = makeThreadListEntry({
      id: "thr_previous_anchor",
      visibility: "hidden",
      archivedAt: null,
    });
    state.data = payload([]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [previousAnchor];
    anchorQuery.isPlaceholderData = true;
    subtreeQuery.data = [tree.plan];
    const { result } = renderSidebar(["active", "archived"]);

    expect(anchorHook).toHaveBeenLastCalledWith(
      [tree.parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(subtreeHook).toHaveBeenLastCalledWith(
      expect.any(Array),
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.status).toBe("loading");
    expect(result.current.experimental_archived?.status).toBe("loading");
    expect(
      result.current.threads.some((thread) => thread.id === tree.plan.id),
    ).toBe(false);
  });

  it("never reports ready before the snoozed descendants have loaded", () => {
    const tree = snoozedTree();
    state.data = payload([]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = undefined;
    subtreeQuery.data = undefined;
    const statuses: string[] = [];
    const { result, rerender } = renderHook(() => {
      const value = useSidebarThreads({
        experimental_lifecycles: ["active", "archived"],
      });
      statuses.push(
        `${value.status}/${value.experimental_archived?.status ?? "none"}`,
      );
      return value;
    });
    expect(result.current.status).toBe("loading");

    anchorQuery.data = [tree.parent];
    rerender();
    expect(subtreeHook).toHaveBeenLastCalledWith(
      [tree.parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(result.current.status).toBe("loading");
    expect(result.current.experimental_archived?.status).toBe("loading");

    subtreeQuery.data = [
      tree.plan,
      tree.explore,
      tree.contribute,
      tree.grandchild,
    ];
    subtreeQuery.isPlaceholderData = false;
    const readyIndex = statuses.length;
    rerender();
    expect(result.current.status).toBe("ready");
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(statuses.slice(0, readyIndex).some((s) => s.includes("ready"))).toBe(
      false,
    );
    expect(result.current.threads.map((thread) => thread.id).sort()).toEqual(
      [
        tree.parent.id,
        tree.review.id,
        tree.plan.id,
        tree.explore.id,
        tree.contribute.id,
        tree.grandchild.id,
      ].sort(),
    );
  });

  it("stays ready with the shown rows while a changed seed set refetches", () => {
    const tree = snoozedTree();
    const otherParent = makeThreadListEntry({
      id: "thr_other_parent",
      visibility: "hidden",
      archivedAt: null,
    });
    const otherReview = makeThreadListEntry({
      id: "thr_other_review",
      parentThreadId: otherParent.id,
      visibility: "hidden",
      archivedAt: 5,
    });
    state.data = payload([]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = [tree.plan, tree.contribute];
    const statuses: string[] = [];
    const { result, rerender } = renderHook(() => {
      const value = useSidebarThreads({
        experimental_lifecycles: ["active", "archived"],
      });
      statuses.push(
        `${value.status}/${value.experimental_archived?.status ?? "none"}`,
      );
      return value;
    });
    expect(result.current.status).toBe("ready");
    const readyIndex = statuses.length;

    archiveQuery.data = [otherReview, tree.review];
    anchorQuery.data = [otherParent, tree.parent];
    subtreeQuery.isPlaceholderData = true;
    rerender();

    expect(subtreeHook).toHaveBeenLastCalledWith(
      [otherParent.id, tree.parent.id],
      expect.objectContaining({ enabled: true }),
    );
    expect(new Set(statuses.slice(readyIndex - 1))).toEqual(
      new Set(["ready/ready"]),
    );
    expect(result.current.status).toBe("ready");
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id).sort()).toEqual(
      [
        otherParent.id,
        otherReview.id,
        tree.parent.id,
        tree.review.id,
        tree.plan.id,
        tree.contribute.id,
      ].sort(),
    );
  });

  it("renders without the subtrees when the descendants request fails", () => {
    const tree = snoozedTree();
    state.data = payload([]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = undefined;
    subtreeQuery.isLoadingError = true;
    const { result } = renderSidebar(["active", "archived"]);

    expect(result.current.status).toBe("ready");
    expect(result.current.experimental_archived?.status).toBe("ready");
    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      tree.review.id,
      tree.parent.id,
    ]);
  });

  it("adds no orphan from stale subtree rows whose parent left the view", () => {
    const tree = snoozedTree();
    const stale = makeThreadListEntry({
      id: "thr_stale",
      parentThreadId: "thr_gone",
      visibility: "hidden",
      archivedAt: null,
    });
    const staleChild = makeThreadListEntry({
      id: "thr_stale_child",
      parentThreadId: stale.id,
      visibility: "hidden",
      archivedAt: null,
    });
    state.data = payload([]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = [staleChild, stale, tree.plan];
    const { result } = renderSidebar(["active", "archived"]);

    expect(result.current.threads.map((thread) => thread.id).sort()).toEqual(
      [tree.parent.id, tree.review.id, tree.plan.id].sort(),
    );
  });

  it("keeps the navigation entry for a descendant the payload already lists", () => {
    const tree = snoozedTree();
    const liveChild = makeThreadListEntry({
      id: "thr_live_child",
      parentThreadId: tree.parent.id,
      title: "From navigation",
      archivedAt: null,
    });
    state.data = payload([liveChild]);
    archiveQuery.data = [tree.review];
    anchorQuery.data = [tree.parent];
    subtreeQuery.data = [{ ...liveChild, title: "From subtree" }, tree.plan];
    const { result } = renderSidebar(["active", "archived"]);

    const rows = result.current.threads.filter(
      (thread) => thread.id === liveChild.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("From navigation");
    expect(
      result.current.threads.some((thread) => thread.id === tree.plan.id),
    ).toBe(true);
  });
});

describe("useSidebarThreads sections", () => {
  it("passes the bootstrap sections through in server order", () => {
    const sections = [
      { id: "sec_later", name: "Later", createdAt: 1, updatedAt: 1 },
      { id: "sec_slop", name: "Slop Cop", createdAt: 2, updatedAt: 2 },
    ];
    state.data = payload([], sections);
    const { result } = renderHook(() => useSidebarThreads());
    expect(result.current.sections).toEqual(sections);
  });

  it("gives each project its compose and settings hrefs", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreads());
    expect(result.current.projects).toEqual([
      {
        id: "proj_app",
        name: "App",
        isPersonal: false,
        href: "/projects/proj_app",
        settingsHref: "/settings/projects/proj_app",
      },
      {
        id: PERSONAL_PROJECT_ID,
        name: "Personal",
        isPersonal: true,
        href: "/",
        settingsHref: `/settings/projects/${PERSONAL_PROJECT_ID}`,
      },
    ]);
  });

  it("reports an empty section list while loading", () => {
    const { result } = renderHook(() => useSidebarThreads());
    expect(result.current.status).toBe("loading");
    expect(result.current.sections).toEqual([]);
  });
});

describe("useSidebarThreadActions", () => {
  it.each([
    { pinned: true, pinnedAt: null, mutate: mutations.pinThreadAsync },
    { pinned: false, pinnedAt: 42, mutate: mutations.unpinThreadAsync },
  ])(
    "waits for the optimistic host mutation when setPinned is $pinned",
    async ({ pinned, pinnedAt, mutate }) => {
      const thread = makeThreadListEntry({ id: "thr_1", pinnedAt });
      state.data = payload([thread]);
      let resolveMutation: (() => void) | undefined;
      mutate.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveMutation = resolve;
        }),
      );
      const { result } = renderHook(() => useSidebarThreadActions());

      let settled = false;
      const request = result.current.setPinned(thread.id, pinned).then(() => {
        settled = true;
      });
      await act(async () => Promise.resolve());

      expect(mutate).toHaveBeenCalledWith({ id: thread.id });
      expect(settled).toBe(false);

      await act(async () => {
        resolveMutation?.();
        await request;
      });
      expect(settled).toBe(true);
    },
  );

  it("opens a project composer without a legacy route transition", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());

    act(() => {
      result.current.openNewThread({
        projectId: "proj_target",
        focusPrompt: true,
      });
    });

    expect(composeProjectId()).toBe("proj_target");
    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: {
        focusPrompt: true,
        placement: { sectionId: null, pinned: false },
      },
    });
  });

  it("opens a section without changing the selected project", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());
    const before = composeProjectId();

    act(() => {
      result.current.openNewThread({
        sectionId: "sec_later",
        focusPrompt: true,
      });
    });

    expect(composeProjectId()).toBe(before);
    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: {
        focusPrompt: true,
        placement: { sectionId: "sec_later", pinned: false },
      },
    });
  });

  it("reuses an environment the way bb's environment header does", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());

    act(() => {
      result.current.openNewThread({
        projectId: "proj_app",
        environmentId: "env_1",
      });
    });

    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: {
        reuseEnvironmentId: "env_1",
        placement: { sectionId: null, pinned: false },
      },
    });
  });

  it("passes a machine selection to the root composer", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());

    act(() => {
      result.current.openNewThread({
        projectId: "proj_app",
        hostId: "host_homelab",
        focusPrompt: true,
      });
    });

    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: {
        focusPrompt: true,
        newEnvironmentHostId: "host_homelab",
        placement: { sectionId: null, pinned: false },
      },
    });
  });

  it("preserves explicit pinned placement over the legacy section", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());
    act(() =>
      result.current.openNewThread({
        sectionId: "sec_old",
        experimental_placement: { sectionId: "sec_managers", pinned: true },
      }),
    );
    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: {
        placement: { sectionId: "sec_managers", pinned: true },
      },
    });
  });

  it("clears placement when opening global new thread", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());
    act(() => {
      result.current.openNewThread();
    });
    expect(actions.navigate).toHaveBeenCalledWith("/", {
      state: { placement: { sectionId: null, pinned: false } },
    });
  });

  it("re-expands a collapsed conversation when opening its thread", () => {
    const thread = makeThreadListEntry({ id: "thr_1", projectId: "proj_app" });
    state.data = payload([thread]);
    const store = getDefaultStore();
    const collapsedAtom = getThreadConversationCollapsedAtom("thr_1");
    store.set(collapsedAtom, true);
    const { result } = renderHook(() => useSidebarThreadActions());

    act(() => {
      result.current.open("thr_1");
    });

    expect(store.get(collapsedAtom)).toBe(false);
    expect(actions.navigate).toHaveBeenCalledWith(
      "/projects/proj_app/threads/thr_1",
    );
  });

  it("ignores open for an unknown thread", () => {
    state.data = payload([]);
    const { result } = renderHook(() => useSidebarThreadActions());
    act(() => {
      result.current.open("thr_missing");
    });
    expect(actions.navigate).not.toHaveBeenCalled();
  });
});

describe("per-row client state hooks", () => {
  it("reports an unsent draft for a known thread and false otherwise", () => {
    const thread = makeThreadListEntry({ id: "thr_1", projectId: "proj_app" });
    state.data = payload([thread]);
    drafts.threadIds.add("thr_1");
    drafts.threadIds.add("thr_unknown");

    const known = renderHook(() => useSidebarThreadDraft("thr_1"));
    const unknown = renderHook(() => useSidebarThreadDraft("thr_unknown"));
    expect(known.result.current.hasUnsubmittedDraft).toBe(true);
    expect(unknown.result.current.hasUnsubmittedDraft).toBe(false);

    act(() => {
      drafts.threadIds.delete("thr_1");
      drafts.notify();
    });
    expect(known.result.current.hasUnsubmittedDraft).toBe(false);
  });

  it("collects every sidebar thread holding a draft", () => {
    state.data = payload([
      makeThreadListEntry({ id: "thr_1", projectId: "proj_app" }),
      makeThreadListEntry({ id: "thr_2", projectId: "proj_app" }),
    ]);
    drafts.threadIds.add("thr_2");
    const { result } = renderHook(() => useSidebarThreadDraftIds());
    expect([...result.current]).toEqual(["thr_2"]);

    act(() => {
      drafts.threadIds.add("thr_1");
      drafts.notify();
    });
    expect([...result.current].sort()).toEqual(["thr_1", "thr_2"]);
  });

  it("reads and tracks a row status set by another plugin", () => {
    const { result } = renderHook(() => useSidebarThreadRowStatus("thr_1"));
    expect(result.current).toBeNull();

    act(() => {
      setPluginThreadRowStatus("thr_1", "plugin-a", {
        icon: "Loading",
        label: "Drafting",
        tone: "running",
      });
    });
    expect(result.current).toEqual({
      icon: "Loading",
      label: "Drafting",
      tone: "running",
    });

    act(() => {
      setPluginThreadRowStatus("thr_1", "plugin-a", null);
    });
    expect(result.current).toBeNull();
  });

  it("collects every row status for group rollups and keeps identity while unchanged", () => {
    const { result } = renderHook(() => useSidebarThreadRowStatuses());
    expect(result.current.size).toBe(0);
    const initial = result.current;
    act(() => {
      setPluginThreadRowStatus("thr_1", "plugin-a", {
        icon: "Loading",
        label: "Drafting",
      });
      setPluginThreadRowStatus("thr_2", "plugin-a", {
        icon: "Check",
        label: "Done",
        tone: "success",
      });
    });
    expect([...result.current.keys()].sort()).toEqual(["thr_1", "thr_2"]);
    expect(result.current.get("thr_2")?.tone).toBe("success");
    const settled = result.current;
    act(() => {});
    expect(result.current).toBe(settled);
    act(() => {
      setPluginThreadRowStatus("thr_1", "plugin-a", null);
      setPluginThreadRowStatus("thr_2", "plugin-a", null);
    });
    expect(result.current.size).toBe(0);
    expect(result.current).toBe(initial);
  });

  it("reports the assigned shortcut only while the host provides one", () => {
    const withoutProvider = renderHook(() => useSidebarThreadShortcut("thr_1"));
    expect(withoutProvider.result.current).toBeNull();

    const keys = new Map([
      ["thr_1", { label: "⌘1", ariaKeyshortcuts: "Meta+1" }],
    ]);
    const { result } = renderHook(() => useSidebarThreadShortcut("thr_1"), {
      wrapper: ({ children }) => (
        <SidebarThreadShortcutKeysContext.Provider value={keys}>
          {children}
        </SidebarThreadShortcutKeysContext.Provider>
      ),
    });
    expect(result.current).toEqual({ label: "⌘1", ariaKeyshortcuts: "Meta+1" });
    const other = renderHook(() => useSidebarThreadShortcut("thr_2"), {
      wrapper: ({ children }) => (
        <SidebarThreadShortcutKeysContext.Provider value={keys}>
          {children}
        </SidebarThreadShortcutKeysContext.Provider>
      ),
    });
    expect(other.result.current).toBeNull();
  });
});

describe("useEnvironmentProviders", () => {
  it("reports loading until the catalog resolves, then a narrowed row per provider", () => {
    const { result, rerender } = renderHook(() => useEnvironmentProviders());
    expect(result.current).toEqual({ status: "loading", providers: [] });

    environmentProviders.providers = [
      {
        id: "git-worktree",
        displayName: "Git worktree",
        description: "A worktree per thread",
        icon: "GitBranch",
        logoUrl: null,
        pluginId: "environment-git-worktree",
        machineProviderId: null,
        requires: {},
        inputs: null,
        acceptsEmptyInputs: true,
        availability: null,
        machineAvailability: {},
      },
    ];
    rerender();
    expect(result.current).toEqual({
      status: "ready",
      providers: [
        {
          id: "git-worktree",
          displayName: "Git worktree",
          description: "A worktree per thread",
          icon: "GitBranch",
          logoUrl: null,
          pluginId: "environment-git-worktree",
          machineProviderId: null,
        },
      ],
    });
  });
});
