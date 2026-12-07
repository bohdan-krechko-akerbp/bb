import {
  hashKey,
  InfiniteQueryObserver,
  QueryObserver,
  type QueryClient,
  type QueryKey,
  type QueryObserverOptions,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingInteraction, ThreadListEntry } from "@bb/domain";
import {
  THREAD_DESCENDANTS_LIST_MAX_IDS,
  THREAD_LIST_MAX_IDS,
  type SidebarBootstrapResponse,
  type ThreadListResponse,
  type ThreadTimelineResponse,
  type ThreadWithIncludesResponse,
} from "@bb/server-contract";
import { COMPACT_VIEWPORT_QUERY } from "@bb/shared-ui/hooks/use-compact-viewport";
import { POINTER_COARSE_QUERY } from "@bb/shared-ui/hooks/use-pointer-coarse";
import * as api from "@/lib/api";
import { sdk } from "@/lib/sdk";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { ARCHIVED_THREADS_PAGE_SIZE } from "./archived-threads-page-size";
import {
  isSidebarParentAnchorsQueryKey,
  sidebarNavigationQueryKey,
  sidebarParentAnchorsQueryKey,
  sidebarSnoozedSubtreesQueryKey,
  threadDetailBootstrapQueryKey,
  threadHostFilePreviewQueryKey,
  threadPendingInteractionsQueryKey,
  threadQueuedMessagesQueryKey,
  threadQueryKey,
  threadTimelineQueryKey,
} from "./query-keys";
import { paletteRecentArchivedThreadsQueryOptions } from "./palette-thread-queries";
import {
  sidebarNavigationThreadSelectionQueryOptions,
  toSidebarNavigationThreadSelection,
} from "./sidebar-navigation-query";
import {
  allArchivedThreadsQueryOptions,
  archivedThreadsQueryOptions,
  sidebarParentAnchorsQueryOptions,
  sidebarSnoozedSubtreesQueryOptions,
  childThreadsFallbackQueryOptions,
  didThreadDetailBootstrapRefreshAfterMount,
  resolveSidebarDerivedThreadList,
  selectChildThreads,
  selectThreadMentionCandidates,
  shouldFetchSidebarThreadListFallback,
  threadDetailBootstrapQueryOptions,
  threadMentionCandidatesFallbackQueryOptions,
  threadPendingInteractionsQueryOptions,
  threadQueryOptions,
} from "./thread-queries";
import {
  threadHostFilePreviewQueryOptions,
  threadQueuedMessagesQueryOptions,
  threadStorageLocationQueryOptions,
  threadTimelineQueryOptions,
} from "./thread-panel-queries";
import {
  COARSE_POINTER_THREAD_OPEN_CACHE_MAX_THREADS,
  THREAD_OPEN_CACHE_GC_MS,
  THREAD_OPEN_CACHE_MAX_THREADS,
  touchThreadOpenCache,
} from "../cache-owners/thread-open-cache-owner";
import { removeThreadScopedQueries } from "../cache-owners/mutation-cache-effects";
import { listSidebarNavigationThreads } from "../cache-owners/query-cache";
import { COMPACT_THREAD_TIMELINE_SEGMENT_LIMIT } from "../cache-owners/thread-timeline-push-owner";
import {
  makeProjectWithThreadsResponse,
  makeSidebarBootstrapResponse,
} from "@/test/fixtures/projects";
import {
  makeThreadResponse,
  makeThreadTimelineResponse,
} from "@/test/fixtures/thread-responses";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getThreadHostFilePreview: vi.fn(),
  };
});

vi.mock("@/lib/sdk", () => ({
  sdk: {
    threads: {
      get: vi.fn(),
      list: vi.fn(),
      search: vi.fn(),
      queuedMessages: { list: vi.fn() },
      interactions: { list: vi.fn() },
      storageLocation: vi.fn(),
      timeline: vi.fn(),
      experimental_listDescendants: vi.fn(),
    },
  },
}));

const THREAD_WITH_INCLUDES = {
  ...makeThreadResponse({
    id: "thread-1",
    projectId: "project-1",
    environmentId: null,
    title: "Thread",
    titleFallback: "Thread",
    latestAttentionAt: 1,
    createdAt: 1,
    updatedAt: 1,
  }),
  environment: null,
  host: null,
} satisfies ThreadWithIncludesResponse;

function makeSidebarNavigation(
  projectThreads: ThreadListEntry[],
  personalThreads: ThreadListEntry[] = [],
): SidebarBootstrapResponse {
  return makeSidebarBootstrapResponse({
    projects: [
      makeProjectWithThreadsResponse({
        id: "project-1",
        name: "Project",
        createdAt: 1,
        updatedAt: 1,
        threads: projectThreads,
      }),
    ],
    personalProject: makeProjectWithThreadsResponse({
      id: "proj_personal",
      kind: "personal",
      name: "Personal",
      createdAt: 1,
      updatedAt: 1,
      threads: personalThreads,
    }),
  });
}

const unsubscribes: Array<() => void> = [];

function observe<TQueryFnData, TData, TQueryKey extends QueryKey>(
  queryClient: QueryClient,
  options: QueryObserverOptions<
    TQueryFnData,
    Error,
    TData,
    TQueryFnData,
    TQueryKey
  >,
): QueryObserver<TQueryFnData, Error, TData, TQueryFnData, TQueryKey> {
  const observer = new QueryObserver(queryClient, options);
  unsubscribes.push(observer.subscribe(() => {}));
  return observer;
}

function stopObserving(): void {
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
}

function stubMatchMedia(matching: readonly string[]) {
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({ matches: matching.includes(query) }),
  });
}

function observeThreadTimeline(queryClient: QueryClient, threadId: string) {
  touchThreadOpenCache(queryClient, threadId);
  return observe(
    queryClient,
    threadTimelineQueryOptions(queryClient, threadId),
  );
}

function observeSidebarDerivedThreadList(
  queryClient: QueryClient,
  selectThreads: (threads: ThreadListEntry[]) => ThreadListResponse,
  fallbackOptions: (
    shouldFetch: boolean,
  ) => QueryObserverOptions<
    ThreadListResponse,
    Error,
    ThreadListResponse,
    ThreadListResponse,
    QueryKey
  >,
) {
  const enabled = true;
  const selection = observe(
    queryClient,
    sidebarNavigationThreadSelectionQueryOptions(
      (navigation: SidebarBootstrapResponse) =>
        selectThreads(listSidebarNavigationThreads(navigation)),
    ),
  );
  let fallback: QueryObserver<ThreadListResponse> | undefined;
  return () => {
    const sidebar = toSidebarNavigationThreadSelection(
      selection.getCurrentResult(),
    );
    const options = fallbackOptions(
      shouldFetchSidebarThreadListFallback({ enabled, sidebar }),
    );
    if (fallback === undefined) {
      fallback = observe(queryClient, options);
    } else {
      fallback.setOptions(options);
    }
    return resolveSidebarDerivedThreadList({
      enabled,
      sidebar,
      fallback: fallback.getCurrentResult(),
    });
  };
}

function observeChildThreads(queryClient: QueryClient, parentThreadId: string) {
  return observeSidebarDerivedThreadList(
    queryClient,
    (threads) => selectChildThreads(threads, parentThreadId),
    (shouldFetch) =>
      childThreadsFallbackQueryOptions({ parentThreadId, shouldFetch }),
  );
}

function observeThreadMentionCandidates(queryClient: QueryClient) {
  return observeSidebarDerivedThreadList(
    queryClient,
    selectThreadMentionCandidates,
    (shouldFetch) =>
      threadMentionCandidatesFallbackQueryOptions({ queryClient, shouldFetch }),
  );
}

function observeBootstrapGatedThread(queryClient: QueryClient) {
  const bootstrap = observe(
    queryClient,
    threadDetailBootstrapQueryOptions(queryClient, "thread-1"),
  ).getCurrentResult();
  return observe(
    queryClient,
    threadQueryOptions(queryClient, "thread-1", {
      enabled: bootstrap.isSuccess,
      refetchOnMount: didThreadDetailBootstrapRefreshAfterMount(bootstrap)
        ? false
        : "always",
    }),
  );
}

afterEach(() => {
  stopObserving();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.mocked(sdk.threads.get).mockResolvedValue(THREAD_WITH_INCLUDES);
  vi.mocked(sdk.threads.list).mockResolvedValue([]);
  vi.mocked(sdk.threads.queuedMessages.list).mockResolvedValue([]);
  vi.mocked(sdk.threads.interactions.list).mockResolvedValue([]);
  vi.mocked(sdk.threads.storageLocation).mockResolvedValue({
    hostId: "host-1",
    storageRootPath: "/tmp/thread-storage/thread-1",
  });
  vi.mocked(sdk.threads.timeline).mockResolvedValue(
    makeThreadTimelineResponse({
      timelinePage: {
        returnedSegmentCount: 0,
        olderCursor: null,
        historySnapshot: "snapshot-1",
        olderRowsSourceSeqEnd: null,
      },
    }),
  );
  vi.mocked(api.getThreadHostFilePreview).mockResolvedValue({
    kind: "text",
    path: "/tmp/log.txt",
    url: "/api/v1/threads/thread-1/host-files/tmp/log.txt",
    mimeType: "text/plain",
    content: "preview",
  });
});

describe("useThreadDetailBootstrap", () => {
  it("starts the timeline request before the thread bootstrap settles", async () => {
    let resolveThread:
      | ((thread: ThreadWithIncludesResponse) => void)
      | undefined;
    const threadPromise = new Promise<ThreadWithIncludesResponse>((resolve) => {
      resolveThread = resolve;
    });
    vi.mocked(sdk.threads.get).mockReturnValue(threadPromise);
    const { queryClient } = createQueryClientTestHarness();

    const observer = observe(
      queryClient,
      threadDetailBootstrapQueryOptions(queryClient, "thread-1", {
        timelinePrefetch: true,
      }),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.get).toHaveBeenCalledTimes(1);
      expect(sdk.threads.timeline).toHaveBeenCalledTimes(1);
    });
    expect(observer.getCurrentResult().isPending).toBe(true);

    resolveThread?.(THREAD_WITH_INCLUDES);
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isSuccess).toBe(true);
    });
  });

  it("uses the cached timeline tag and merges a prefetched delta", async () => {
    const previousTimeline = makeThreadTimelineResponse({
      rows: [
        {
          id: "row-1",
          kind: "system",
          threadId: "thread-1",
          turnId: null,
          sourceSeqStart: 7,
          sourceSeqEnd: 7,
          startedAt: 1,
          createdAt: 1,
          systemKind: "debug",
          title: "Existing row",
          detail: null,
          status: null,
        },
      ],
      timelinePage: {
        returnedSegmentCount: 1,
        olderCursor: null,
        historySnapshot: "snapshot-1",
        olderRowsSourceSeqEnd: null,
      },
      maxSeq: 7,
    });
    vi.mocked(sdk.threads.timeline).mockResolvedValueOnce({
      maxSeq: 8,
      tag: "timeline-8",
      delta: { afterTag: previousTimeline.tag, upsertRows: [], fields: {} },
    });
    const { queryClient } = createQueryClientTestHarness();
    queryClient.setQueryData(
      threadTimelineQueryKey("thread-1"),
      previousTimeline,
      { updatedAt: 1 },
    );

    observe(
      queryClient,
      threadDetailBootstrapQueryOptions(queryClient, "thread-1", {
        timelinePrefetch: true,
      }),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.timeline).toHaveBeenCalledWith({
        deferContent: "true",
        afterTag: previousTimeline.tag,
        signal: expect.any(AbortSignal),
        threadId: "thread-1",
      });
    });
    await vi.waitFor(() => {
      expect(
        queryClient.getQueryData<ThreadTimelineResponse>(
          threadTimelineQueryKey("thread-1"),
        ),
      ).toEqual({
        ...previousTimeline,
        maxSeq: 8,
        tag: "timeline-8",
      });
    });
  });

  it("only suppresses a thread refetch for a bootstrap fetched after mount", () => {
    expect(
      didThreadDetailBootstrapRefreshAfterMount({
        dataUpdatedAt: 0,
        isFetchedAfterMount: false,
        isSuccess: true,
      }),
    ).toBe(false);
    expect(
      didThreadDetailBootstrapRefreshAfterMount({
        dataUpdatedAt: 0,
        isFetchedAfterMount: true,
        isSuccess: true,
      }),
    ).toBe(true);
  });

  it("skips the duplicate thread read for a freshly cached bootstrap", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const updatedAt = Date.now();
    queryClient.setQueryData(
      threadDetailBootstrapQueryKey("thread-1"),
      THREAD_WITH_INCLUDES,
      { updatedAt },
    );
    queryClient.setQueryData(threadQueryKey("thread-1"), THREAD_WITH_INCLUDES, {
      updatedAt,
    });

    const thread = observeBootstrapGatedThread(queryClient);

    await vi.waitFor(() => {
      expect(thread.getCurrentResult().isSuccess).toBe(true);
    });
    expect(sdk.threads.get).not.toHaveBeenCalled();
  });

  it("refreshes the thread read for an old cached bootstrap", async () => {
    const { queryClient } = createQueryClientTestHarness();
    queryClient.setQueryData(
      threadDetailBootstrapQueryKey("thread-1"),
      THREAD_WITH_INCLUDES,
      { updatedAt: 1 },
    );
    queryClient.setQueryData(threadQueryKey("thread-1"), THREAD_WITH_INCLUDES, {
      updatedAt: 1,
    });

    observeBootstrapGatedThread(queryClient);

    await vi.waitFor(() => {
      expect(sdk.threads.get).toHaveBeenCalledTimes(1);
    });
    expect(sdk.threads.get).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      threadId: "thread-1",
    });
  });
});

describe("useArchivedThreads", () => {
  it("fetches pages only while selected and continues from the loaded offset", async () => {
    const { queryClient } = createQueryClientTestHarness();
    vi.mocked(sdk.threads.list)
      .mockResolvedValueOnce(
        Array.from({ length: ARCHIVED_THREADS_PAGE_SIZE }, (_, index) =>
          makeThreadListEntry({
            id: `archived-${index}`,
            archivedAt: 1,
          }),
        ),
      )
      .mockResolvedValueOnce([]);
    const observer = new InfiniteQueryObserver(
      queryClient,
      archivedThreadsQueryOptions({}, { enabled: false }),
    );
    unsubscribes.push(observer.subscribe(() => {}));
    expect(sdk.threads.list).not.toHaveBeenCalled();
    observer.setOptions(archivedThreadsQueryOptions({}, { enabled: true }));
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().hasNextPage).toBe(true),
    );
    await observer.fetchNextPage();
    expect(vi.mocked(sdk.threads.list).mock.calls[1]?.[0]?.offset).toBe(
      ARCHIVED_THREADS_PAGE_SIZE,
    );
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().hasNextPage).toBe(false),
    );
    observer.setOptions(archivedThreadsQueryOptions({}, { enabled: false }));
    await queryClient.invalidateQueries();
    expect(sdk.threads.list).toHaveBeenCalledTimes(2);
  });

  it("loads archived threads across all projects when no scope is selected", async () => {
    const { queryClient } = createQueryClientTestHarness();

    unsubscribes.push(
      new InfiniteQueryObserver(
        queryClient,
        archivedThreadsQueryOptions({}),
      ).subscribe(() => {}),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalled();
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      archived: true,
      limit: ARCHIVED_THREADS_PAGE_SIZE,
      offset: 0,
      signal: expect.any(AbortSignal),
    });
  });

  it("maps the archived kind filter to the parent-thread query", async () => {
    const { queryClient } = createQueryClientTestHarness();

    unsubscribes.push(
      new InfiniteQueryObserver(
        queryClient,
        archivedThreadsQueryOptions({ kind: "child" }),
      ).subscribe(() => {}),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalled();
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      archived: true,
      hasParent: true,
      limit: ARCHIVED_THREADS_PAGE_SIZE,
      offset: 0,
      signal: expect.any(AbortSignal),
    });
  });

  it("keeps project scope for project archived lists", async () => {
    const { queryClient } = createQueryClientTestHarness();

    unsubscribes.push(
      new InfiniteQueryObserver(
        queryClient,
        archivedThreadsQueryOptions({ projectId: "proj_1" }),
      ).subscribe(() => {}),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalled();
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      archived: true,
      limit: ARCHIVED_THREADS_PAGE_SIZE,
      offset: 0,
      projectId: "proj_1",
      signal: expect.any(AbortSignal),
    });
  });
});

describe("useAllArchivedThreads", () => {
  it("does not fetch while disabled", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const observer = new QueryObserver(
      queryClient,
      allArchivedThreadsQueryOptions({ enabled: false }),
    );
    unsubscribes.push(observer.subscribe(() => {}));
    expect(sdk.threads.list).not.toHaveBeenCalled();
    await queryClient.invalidateQueries();
    expect(sdk.threads.list).not.toHaveBeenCalled();
    expect(observer.getCurrentResult().fetchStatus).toBe("idle");
  });

  it("loads every archived thread in one unscoped request", async () => {
    const { queryClient } = createQueryClientTestHarness();
    unsubscribes.push(
      new QueryObserver(
        queryClient,
        allArchivedThreadsQueryOptions({ enabled: true }),
      ).subscribe(() => {}),
    );

    await vi.waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalledTimes(1);
    });
    const args = vi.mocked(sdk.threads.list).mock.calls[0]?.[0];
    expect(args).toEqual({
      archived: true,
      includeHidden: true,
      signal: expect.any(AbortSignal),
    });
    expect(args).not.toHaveProperty("limit");
    expect(args).not.toHaveProperty("offset");
    expect(args).not.toHaveProperty("projectId");
    expect(args).not.toHaveProperty("hostId");
  });
});

describe("sidebarParentAnchorsQueryOptions", () => {
  it("does not fetch when parent ids are empty", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const observer = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions([]),
    );
    unsubscribes.push(observer.subscribe(() => {}));
    expect(sdk.threads.list).not.toHaveBeenCalled();
    await queryClient.invalidateQueries();
    expect(sdk.threads.list).not.toHaveBeenCalled();
    expect(observer.getCurrentResult().fetchStatus).toBe("idle");
  });

  it("requests hidden and archived ancestors with archived omitted", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const parent = makeThreadListEntry({
      id: "thr_parent",
      visibility: "hidden",
      archivedAt: 4,
    });
    vi.mocked(sdk.threads.list).mockResolvedValue([parent]);
    const observer = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions([parent.id]),
    );
    unsubscribes.push(observer.subscribe(() => {}));

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual([parent]);
    });
    const args = vi.mocked(sdk.threads.list).mock.calls[0]?.[0];
    expect(args).toEqual({
      threadIds: [parent.id],
      includeHidden: true,
      limit: THREAD_LIST_MAX_IDS,
      signal: expect.any(AbortSignal),
    });
    expect(args).not.toHaveProperty("archived");
  });

  it("follows ancestor chains, stops on cycles, and skips missing parents", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const threads = new Map<string, ReturnType<typeof makeThreadListEntry>>([
      [
        "thr_a",
        makeThreadListEntry({
          id: "thr_a",
          parentThreadId: "thr_b",
          visibility: "hidden",
        }),
      ],
      [
        "thr_b",
        makeThreadListEntry({
          id: "thr_b",
          parentThreadId: "thr_a",
          visibility: "hidden",
        }),
      ],
      [
        "thr_c",
        makeThreadListEntry({
          id: "thr_c",
          parentThreadId: "thr_missing",
          visibility: "hidden",
        }),
      ],
    ]);
    vi.mocked(sdk.threads.list).mockImplementation(async (args) => {
      const ids = args?.threadIds ?? [];
      return ids.flatMap((id) => {
        const thread = threads.get(id);
        return thread === undefined ? [] : [thread];
      });
    });

    const cycle = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions(["thr_a"]),
    );
    unsubscribes.push(cycle.subscribe(() => {}));
    await vi.waitFor(() => {
      expect(
        cycle
          .getCurrentResult()
          .data?.map((thread) => thread.id)
          .sort(),
      ).toEqual(["thr_a", "thr_b"]);
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      threadIds: ["thr_a"],
      includeHidden: true,
      limit: THREAD_LIST_MAX_IDS,
      signal: expect.any(AbortSignal),
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).not.toHaveProperty(
      "archived",
    );
    expect(vi.mocked(sdk.threads.list).mock.calls[1]?.[0]?.threadIds).toEqual([
      "thr_b",
    ]);

    stopObserving();
    vi.mocked(sdk.threads.list).mockClear();
    const missing = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions(["thr_c"]),
    );
    unsubscribes.push(missing.subscribe(() => {}));
    await vi.waitFor(() => {
      expect(missing.getCurrentResult().data?.map((thread) => thread.id)).toEqual([
        "thr_c",
      ]);
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sdk.threads.list).mock.calls[1]?.[0]?.threadIds).toEqual([
      "thr_missing",
    ]);
  });

  it("follows a fork hop to its source when the fork has no real parent", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const fork = makeThreadListEntry({
      id: "thr_fork",
      parentThreadId: null,
      originKind: "fork",
      sourceThreadId: "thr_source",
      visibility: "hidden",
      archivedAt: 4,
    });
    const source = makeThreadListEntry({
      id: "thr_source",
      visibility: "hidden",
      archivedAt: null,
    });
    const threads = new Map([
      [fork.id, fork],
      [source.id, source],
    ]);
    vi.mocked(sdk.threads.list).mockImplementation(async (args) => {
      const ids = args?.threadIds ?? [];
      return ids.flatMap((id) => {
        const thread = threads.get(id);
        return thread === undefined ? [] : [thread];
      });
    });
    const observer = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions([fork.id]),
    );
    unsubscribes.push(observer.subscribe(() => {}));

    await vi.waitFor(() => {
      expect(
        observer
          .getCurrentResult()
          .data?.map((thread) => thread.id)
          .sort(),
      ).toEqual(["thr_fork", "thr_source"]);
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sdk.threads.list).mock.calls[1]?.[0]?.threadIds).toEqual([
      "thr_source",
    ]);
  });

  it("chunks parent ids at the list maximum", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const parentIds = Array.from(
      { length: THREAD_LIST_MAX_IDS + 1 },
      (_, index) => `thr_${index}`,
    );
    const observer = new QueryObserver(
      queryClient,
      sidebarParentAnchorsQueryOptions(parentIds),
    );
    unsubscribes.push(observer.subscribe(() => {}));

    await vi.waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalledTimes(2);
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]?.threadIds).toEqual(
      parentIds.slice(0, THREAD_LIST_MAX_IDS),
    );
    expect(vi.mocked(sdk.threads.list).mock.calls[1]?.[0]?.threadIds).toEqual(
      parentIds.slice(THREAD_LIST_MAX_IDS),
    );
    expect(observer.getCurrentResult().data).toEqual([]);
  });
});

describe("sidebarSnoozedSubtreesQueryOptions", () => {
  function mockDescendants(descendantsBySeed: ReadonlyMap<string, string[]>) {
    vi.mocked(sdk.threads.experimental_listDescendants).mockImplementation(
      async (args) => ({
        threads: args.threadIds.flatMap((threadId) => {
          const descendantIds = descendantsBySeed.get(threadId);
          return descendantIds === undefined
            ? []
            : [{ threadId, descendantIds }];
        }),
      }),
    );
  }

  function mockListByIds() {
    vi.mocked(sdk.threads.list).mockImplementation(async (args) =>
      (args?.threadIds ?? []).map((id) =>
        makeThreadListEntry({ id, visibility: "hidden", archivedAt: null }),
      ),
    );
  }

  it("shares the anchor key prefix without colliding with an anchor key", () => {
    const key = sidebarSnoozedSubtreesQueryKey(["thr_seed"]);
    expect(isSidebarParentAnchorsQueryKey(key)).toBe(true);
    expect(hashKey(key)).not.toBe(
      hashKey(sidebarParentAnchorsQueryKey(["thr_seed"])),
    );
  });

  it("does not fetch when there are no seeds or the query is disabled", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const empty = observe(queryClient, sidebarSnoozedSubtreesQueryOptions([]));
    const disabled = observe(
      queryClient,
      sidebarSnoozedSubtreesQueryOptions(["thr_seed"], { enabled: false }),
    );
    await queryClient.invalidateQueries();
    expect(sdk.threads.experimental_listDescendants).not.toHaveBeenCalled();
    expect(sdk.threads.list).not.toHaveBeenCalled();
    expect(empty.getCurrentResult().fetchStatus).toBe("idle");
    expect(disabled.getCurrentResult().fetchStatus).toBe("idle");
  });

  it("requests live hidden descendants, then lists them as live rows", async () => {
    const { queryClient } = createQueryClientTestHarness();
    mockDescendants(
      new Map([["thr_seed", ["thr_plan", "thr_review", "thr_grandchild"]]]),
    );
    mockListByIds();
    const observer = observe(
      queryClient,
      sidebarSnoozedSubtreesQueryOptions(["thr_seed"]),
    );

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data?.map((row) => row.id)).toEqual([
        "thr_plan",
        "thr_review",
        "thr_grandchild",
      ]);
    });
    expect(sdk.threads.experimental_listDescendants).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(sdk.threads.experimental_listDescendants).mock.calls[0]?.[0],
    ).toEqual({
      threadIds: ["thr_seed"],
      includeHidden: true,
      includeArchived: false,
      signal: expect.any(AbortSignal),
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      threadIds: ["thr_plan", "thr_review", "thr_grandchild"],
      includeHidden: true,
      archived: false,
      limit: THREAD_LIST_MAX_IDS,
      signal: expect.any(AbortSignal),
    });
  });

  it("makes no list call when the seeds have no live descendants", async () => {
    const { queryClient } = createQueryClientTestHarness();
    mockDescendants(new Map([["thr_seed", []]]));
    const observer = observe(
      queryClient,
      sidebarSnoozedSubtreesQueryOptions(["thr_seed"]),
    );

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual([]);
    });
    expect(sdk.threads.experimental_listDescendants).toHaveBeenCalledTimes(1);
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("chunks seeds and descendant ids at 200 without per-thread calls", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const seedIds = Array.from(
      { length: 250 },
      (_, index) => `thr_seed_${index}`,
    );
    const uniqueIds = Array.from(
      { length: 450 },
      (_, index) => `thr_child_${index}`,
    );
    const descendantsBySeed = new Map<string, string[]>();
    seedIds.forEach((seedId, index) => {
      descendantsBySeed.set(seedId, [
        uniqueIds[(index * 2) % uniqueIds.length]!,
        uniqueIds[(index * 2 + 1) % uniqueIds.length]!,
        uniqueIds[0]!,
        seedIds[(index + 1) % seedIds.length]!,
      ]);
    });
    mockDescendants(descendantsBySeed);
    mockListByIds();
    const observer = observe(
      queryClient,
      sidebarSnoozedSubtreesQueryOptions([...seedIds, seedIds[0]!]),
    );

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toHaveLength(450);
    });
    const descendantCalls = vi
      .mocked(sdk.threads.experimental_listDescendants)
      .mock.calls.map(([args]) => args.threadIds);
    expect(descendantCalls.map((ids) => ids.length)).toEqual([
      THREAD_DESCENDANTS_LIST_MAX_IDS,
      50,
    ]);
    expect(new Set(descendantCalls.flat()).size).toBe(250);
    const listCalls = vi
      .mocked(sdk.threads.list)
      .mock.calls.map(([args]) => args?.threadIds ?? []);
    expect(listCalls.map((ids) => ids.length)).toEqual([
      THREAD_LIST_MAX_IDS,
      THREAD_LIST_MAX_IDS,
      50,
    ]);
    const listedIds = listCalls.flat();
    expect(new Set(listedIds).size).toBe(listedIds.length);
    expect(new Set(listedIds)).toEqual(new Set(uniqueIds));
    expect(listedIds.some((id) => id.startsWith("thr_seed_"))).toBe(false);
  });

  it("forwards the abort signal to every request", async () => {
    const { queryClient } = createQueryClientTestHarness();
    mockDescendants(new Map([["thr_seed", ["thr_child"]]]));
    mockListByIds();
    const observer = observe(
      queryClient,
      sidebarSnoozedSubtreesQueryOptions(["thr_seed"]),
    );

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toHaveLength(1);
    });
    const descendantSignal = vi.mocked(sdk.threads.experimental_listDescendants)
      .mock.calls[0]?.[0].signal;
    const listSignal = vi.mocked(sdk.threads.list).mock.calls[0]?.[0]?.signal;
    expect(descendantSignal).toBeInstanceOf(AbortSignal);
    expect(listSignal).toBe(descendantSignal);
  });
});

describe("useThreadQueuedMessages", () => {
  it("refetches stale queue data on window focus", async () => {
    const { queryClient } = createQueryClientTestHarness();

    observe(queryClient, threadQueuedMessagesQueryOptions("thread-1"));

    await vi.waitFor(() => {
      expect(sdk.threads.queuedMessages.list).toHaveBeenCalledTimes(1);
    });

    const query = queryClient.getQueryCache().find({
      queryKey: threadQueuedMessagesQueryKey("thread-1"),
    });

    expect(query?.options).toEqual(
      expect.objectContaining({
        refetchOnWindowFocus: true,
      }),
    );
  });
});

describe("useThreadPendingInteractions", () => {
  it("reuses the first owner's fresh baseline when a second owner mounts", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const first = observe(
      queryClient,
      threadPendingInteractionsQueryOptions("thread-1"),
    );
    await vi.waitFor(() => {
      expect(first.getCurrentResult().isSuccess).toBe(true);
    });
    queryClient.setQueryData(
      threadPendingInteractionsQueryKey("thread-1"),
      [],
      { updatedAt: Date.now() - 1_000 },
    );

    observe(queryClient, threadPendingInteractionsQueryOptions("thread-1"));
    await Promise.resolve();

    expect(sdk.threads.interactions.list).toHaveBeenCalledTimes(1);
  });

  it("refreshes the baseline after every zero-owner interval", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const first = observe(
      queryClient,
      threadPendingInteractionsQueryOptions("thread-1"),
    );
    await vi.waitFor(() => {
      expect(first.getCurrentResult().isSuccess).toBe(true);
    });
    first.destroy();
    const pendingInteraction: PendingInteraction = {
      id: "pint-plan",
      threadId: "thread-1",
      turnId: "turn-1",
      providerId: "claude-code",
      providerThreadId: "provider-thread-1",
      providerRequestId: "request-1",
      status: "pending",
      statusReason: null,
      createdAt: 1,
      resolvedAt: null,
      resolution: null,
      payload: {
        kind: "approval",
        reason: null,
        availableDecisions: ["allow_once", "deny"],
        subject: {
          kind: "plan",
          itemId: "plan-1",
          plan: "Refresh the baseline",
          planFilePath: null,
        },
      },
    };
    vi.mocked(sdk.threads.interactions.list).mockResolvedValue([
      pendingInteraction,
    ]);

    const second = observe(
      queryClient,
      threadPendingInteractionsQueryOptions("thread-1"),
    );

    await vi.waitFor(() => {
      expect(second.getCurrentResult().data).toEqual([pendingInteraction]);
    });
    expect(sdk.threads.interactions.list).toHaveBeenCalledTimes(2);
  });

  it("refetches the interaction baseline when a stale owner remounts", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const first = observe(
      queryClient,
      threadPendingInteractionsQueryOptions("thread-1"),
    );
    await vi.waitFor(() => {
      expect(first.getCurrentResult().isSuccess).toBe(true);
    });
    first.destroy();
    queryClient.setQueryData(
      threadPendingInteractionsQueryKey("thread-1"),
      [],
      { updatedAt: Date.now() - 2_500 },
    );

    observe(queryClient, threadPendingInteractionsQueryOptions("thread-1"));

    await vi.waitFor(() => {
      expect(sdk.threads.interactions.list).toHaveBeenCalledTimes(2);
    });
  });
});

describe("useThreadHostFilePreview", () => {
  it("refetches stale host file previews on focus and reconnect", async () => {
    const { queryClient } = createQueryClientTestHarness();

    observe(
      queryClient,
      threadHostFilePreviewQueryOptions("thread-1", "env-1", "/tmp/log.txt"),
    );

    await vi.waitFor(() => {
      expect(api.getThreadHostFilePreview).toHaveBeenCalledTimes(1);
    });

    const query = queryClient.getQueryCache().find({
      queryKey: threadHostFilePreviewQueryKey(
        "thread-1",
        "env-1",
        "/tmp/log.txt",
      ),
    });

    expect(query?.options).toEqual(
      expect.objectContaining({
        refetchOnReconnect: true,
        refetchOnWindowFocus: true,
      }),
    );
  });
});

describe("useChildThreads", () => {
  it("derives children from the sidebar cache across projects without a list request", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const projectChild = makeThreadListEntry({
      id: "child-1",
      projectId: "project-1",
      parentThreadId: "parent-1",
    });
    const personalChild = makeThreadListEntry({
      id: "child-2",
      projectId: "proj_personal",
      parentThreadId: "parent-1",
    });
    const hiddenChild = makeThreadListEntry({
      id: "child-hidden",
      parentThreadId: "parent-1",
      visibility: "hidden",
    });
    const otherChild = makeThreadListEntry({
      id: "child-other",
      parentThreadId: "parent-2",
    });
    queryClient.setQueryData(
      sidebarNavigationQueryKey(),
      makeSidebarNavigation(
        [projectChild, hiddenChild, otherChild],
        [personalChild],
      ),
    );

    const readChildThreads = observeChildThreads(queryClient, "parent-1");

    expect(readChildThreads().data?.map((thread) => thread.id)).toEqual([
      "child-1",
      "child-2",
    ]);
    expect(readChildThreads().isLoading).toBe(false);
    expect(sdk.threads.list).not.toHaveBeenCalled();

    const newChild = makeThreadListEntry({
      id: "child-3",
      parentThreadId: "parent-1",
    });
    queryClient.setQueryData(
      sidebarNavigationQueryKey(),
      makeSidebarNavigation([projectChild, newChild], [personalChild]),
    );
    await vi.waitFor(() => {
      expect(readChildThreads().data?.map((thread) => thread.id)).toEqual([
        "child-1",
        "child-3",
        "child-2",
      ]);
    });
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("keeps the derived list stable when unrelated sidebar rows change", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const child = makeThreadListEntry({
      id: "child-1",
      parentThreadId: "parent-1",
    });
    const unrelated = makeThreadListEntry({ id: "other", title: "Before" });
    queryClient.setQueryData(
      sidebarNavigationQueryKey(),
      makeSidebarNavigation([child, unrelated]),
    );
    const readChildThreads = observeChildThreads(queryClient, "parent-1");
    const initialData = readChildThreads().data;
    expect(initialData?.map((thread) => thread.id)).toEqual(["child-1"]);

    queryClient.setQueryData(
      sidebarNavigationQueryKey(),
      makeSidebarNavigation([child, { ...unrelated, title: "After" }]),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readChildThreads().data).toBe(initialData);
  });

  it("waits for an in-flight sidebar bootstrap instead of racing it with a list request", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const child = makeThreadListEntry({
      id: "child-1",
      parentThreadId: "parent-1",
    });
    let resolveBootstrap: (value: SidebarBootstrapResponse) => void = () => {};
    const bootstrapFetch = queryClient.prefetchQuery({
      queryKey: sidebarNavigationQueryKey(),
      queryFn: () =>
        new Promise<SidebarBootstrapResponse>((resolve) => {
          resolveBootstrap = resolve;
        }),
    });

    const readChildThreads = observeChildThreads(queryClient, "parent-1");

    expect(readChildThreads().data).toBeUndefined();
    expect(readChildThreads().isLoading).toBe(true);
    expect(sdk.threads.list).not.toHaveBeenCalled();

    resolveBootstrap(makeSidebarNavigation([child]));
    await bootstrapFetch;
    await vi.waitFor(() => {
      expect(readChildThreads().data).toEqual([child]);
    });
    expect(readChildThreads().isLoading).toBe(false);
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("falls back to the parent-keyed list request without a sidebar cache, paging past a full page", async () => {
    const pageSize = 500;
    const { queryClient } = createQueryClientTestHarness();
    const children = Array.from({ length: pageSize + 1 }, (_, index) =>
      makeThreadListEntry({
        id: `child-${index}`,
        parentThreadId: "parent-1",
      }),
    );
    vi.mocked(sdk.threads.list)
      .mockResolvedValueOnce(children.slice(0, pageSize))
      .mockResolvedValueOnce(children.slice(pageSize));

    const readChildThreads = observeChildThreads(queryClient, "parent-1");

    await vi.waitFor(() => {
      expect(readChildThreads().data).toEqual(children);
    });
    expect(
      vi.mocked(sdk.threads.list).mock.calls.map(([args]) => args),
    ).toEqual(
      [0, pageSize].map((offset) => ({
        archived: false,
        parentThreadId: "parent-1",
        limit: pageSize,
        offset,
        signal: expect.any(AbortSignal),
      })),
    );
  });
});

describe("useThreadMentionCandidates", () => {
  it("serves candidates from the sidebar cache without a list request", () => {
    const { queryClient } = createQueryClientTestHarness();
    const visible = makeThreadListEntry({ id: "thread-visible" });
    const hidden = makeThreadListEntry({
      id: "thread-hidden",
      visibility: "hidden",
    });
    const personal = makeThreadListEntry({
      id: "thread-personal",
      projectId: "proj_personal",
    });
    queryClient.setQueryData(
      sidebarNavigationQueryKey(),
      makeSidebarNavigation([visible, hidden], [personal]),
    );

    const result = observeThreadMentionCandidates(queryClient)();

    expect(result.data?.map((thread) => thread.id)).toEqual([
      "thread-visible",
      "thread-personal",
    ]);
    expect(result.isLoading).toBe(false);
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("falls back to the capped list request without a sidebar cache", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const thread = makeThreadListEntry({ id: "thread-1" });
    vi.mocked(sdk.threads.list).mockResolvedValue([thread]);

    const readCandidates = observeThreadMentionCandidates(queryClient);

    await vi.waitFor(() => {
      expect(readCandidates().data).toEqual([thread]);
    });
    expect(vi.mocked(sdk.threads.list).mock.calls[0]?.[0]).toEqual({
      archived: false,
      limit: 200,
      signal: expect.any(AbortSignal),
    });
  });
});

describe("useThreadStorageLocation", () => {
  it("requests only the storage location for the thread", async () => {
    const observer = observe(
      createQueryClientTestHarness().queryClient,
      threadStorageLocationQueryOptions("thread-1"),
    );

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toEqual({
        hostId: "host-1",
        storageRootPath: "/tmp/thread-storage/thread-1",
      });
    });
    expect(sdk.threads.storageLocation).toHaveBeenCalledWith({
      threadId: "thread-1",
      signal: expect.any(AbortSignal),
    });
  });
});

describe("useThreadTimeline segment limit", () => {
  it("asks for the compact first window on compact viewports and keeps it for deltas", async () => {
    stubMatchMedia([COMPACT_VIEWPORT_QUERY]);
    const { queryClient } = createQueryClientTestHarness();

    const observer = observeThreadTimeline(queryClient, "thread-1");
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isSuccess).toBe(true);
    });
    expect(vi.mocked(sdk.threads.timeline).mock.calls[0]?.[0]).toEqual({
      deferContent: "true",
      threadId: "thread-1",
      segmentLimit: String(COMPACT_THREAD_TIMELINE_SEGMENT_LIMIT),
      signal: expect.any(AbortSignal),
    });

    await queryClient.refetchQueries({
      queryKey: threadTimelineQueryKey("thread-1"),
    });
    expect(vi.mocked(sdk.threads.timeline).mock.calls[1]?.[0]).toEqual({
      deferContent: "true",
      threadId: "thread-1",
      segmentLimit: String(COMPACT_THREAD_TIMELINE_SEGMENT_LIMIT),
      afterTag: "timeline-0",
      signal: expect.any(AbortSignal),
    });
  });

  it("keeps the server default window on wide viewports", async () => {
    stubMatchMedia([]);
    const { queryClient } = createQueryClientTestHarness();

    const observer = observeThreadTimeline(queryClient, "thread-1");
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isSuccess).toBe(true);
    });
    expect(vi.mocked(sdk.threads.timeline).mock.calls[0]?.[0]).toEqual({
      deferContent: "true",
      threadId: "thread-1",
      signal: expect.any(AbortSignal),
    });
  });
});

describe("thread open cache retention", () => {
  function seedThreadOpenCache(queryClient: QueryClient, threadId: string) {
    queryClient.setQueryData(threadDetailBootstrapQueryKey(threadId), {
      ...THREAD_WITH_INCLUDES,
      id: threadId,
    });
  }

  async function openTimelines(
    threadIds: readonly string[],
    queryClient: QueryClient,
  ) {
    let observer: QueryObserver<ThreadTimelineResponse> | undefined;
    for (const threadId of threadIds) {
      if (observer === undefined) {
        observer = observeThreadTimeline(queryClient, threadId);
      } else {
        touchThreadOpenCache(queryClient, threadId);
        observer.setOptions(threadTimelineQueryOptions(queryClient, threadId));
      }
      const current = observer;
      await vi.waitFor(
        () => {
          expect(current.getCurrentResult().isFetchedAfterMount).toBe(true);
          expect(current.getCurrentResult().isFetching).toBe(false);
        },
        { interval: 1 },
      );
    }
    observer?.destroy();
  }

  function hasTimeline(queryClient: QueryClient, threadId: string): boolean {
    return (
      queryClient.getQueryData(threadTimelineQueryKey(threadId)) !== undefined
    );
  }

  function hasBootstrap(queryClient: QueryClient, threadId: string): boolean {
    return (
      queryClient.getQueryData(threadDetailBootstrapQueryKey(threadId)) !==
      undefined
    );
  }

  it("keeps timeline and bootstrap queries for an hour", async () => {
    const { queryClient } = createQueryClientTestHarness({
      queries: { gcTime: 0 },
    });

    const bootstrap = observe(
      queryClient,
      threadDetailBootstrapQueryOptions(queryClient, "thread-1"),
    );
    const timeline = observeThreadTimeline(queryClient, "thread-1");
    await vi.waitFor(() => {
      expect(bootstrap.getCurrentResult().isSuccess).toBe(true);
      expect(timeline.getCurrentResult().isSuccess).toBe(true);
    });

    const queryCache = queryClient.getQueryCache();
    expect(
      queryCache.find({ queryKey: threadTimelineQueryKey("thread-1") })?.gcTime,
    ).toBe(THREAD_OPEN_CACHE_GC_MS);
    expect(
      queryCache.find({ queryKey: threadDetailBootstrapQueryKey("thread-1") })
        ?.gcTime,
    ).toBe(THREAD_OPEN_CACHE_GC_MS);
  });

  it("reopens a retained timeline with a delta from its cached sequence", async () => {
    stubMatchMedia([]);
    const existingRow = {
      id: "row-1",
      kind: "system",
      threadId: "thread-1",
      turnId: null,
      sourceSeqStart: 7,
      sourceSeqEnd: 7,
      startedAt: 1,
      createdAt: 1,
      systemKind: "debug",
      title: "Existing row",
      detail: null,
      status: null,
    } satisfies ThreadTimelineResponse["rows"][number];
    const appendedRow = {
      ...existingRow,
      id: "row-2",
      sourceSeqStart: 9,
      sourceSeqEnd: 9,
      title: "Appended row",
    } satisfies ThreadTimelineResponse["rows"][number];
    const firstTimeline = makeThreadTimelineResponse({
      rows: [existingRow],
      timelinePage: {
        returnedSegmentCount: 1,
        olderCursor: null,
        historySnapshot: "snapshot-1",
        olderRowsSourceSeqEnd: null,
      },
      maxSeq: 7,
    });
    vi.mocked(sdk.threads.timeline)
      .mockResolvedValueOnce(firstTimeline)
      .mockResolvedValueOnce({
        maxSeq: 9,
        tag: "timeline-9",
        delta: {
          afterTag: firstTimeline.tag,
          upsertRows: [appendedRow],
          rowOrder: [[0, 1], "row-2"],
          fields: {},
        },
      });
    const { queryClient } = createQueryClientTestHarness({
      queries: { gcTime: 0, staleTime: 0 },
    });

    const first = observeThreadTimeline(queryClient, "thread-1");
    await vi.waitFor(() => {
      expect(first.getCurrentResult().isSuccess).toBe(true);
    });
    first.destroy();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(hasTimeline(queryClient, "thread-1")).toBe(true);

    const reopened = observeThreadTimeline(queryClient, "thread-1");
    expect(reopened.getCurrentResult().data?.rows).toEqual([existingRow]);
    await vi.waitFor(() => {
      expect(reopened.getCurrentResult().data?.maxSeq).toBe(9);
    });

    expect(vi.mocked(sdk.threads.timeline).mock.calls[1]?.[0]).toEqual({
      deferContent: "true",
      afterTag: firstTimeline.tag,
      signal: expect.any(AbortSignal),
      threadId: "thread-1",
    });
    expect(reopened.getCurrentResult().data?.rows).toEqual([
      existingRow,
      appendedRow,
    ]);
  });

  it("evicts the least recently opened inactive thread past the cap", async () => {
    stubMatchMedia([]);
    const { queryClient } = createQueryClientTestHarness();
    const threadIds = Array.from(
      { length: THREAD_OPEN_CACHE_MAX_THREADS + 1 },
      (_, index) => `thread-${index}`,
    );
    for (const threadId of threadIds) {
      seedThreadOpenCache(queryClient, threadId);
    }

    await openTimelines(threadIds, queryClient);

    expect(hasTimeline(queryClient, "thread-0")).toBe(false);
    expect(hasBootstrap(queryClient, "thread-0")).toBe(false);
    for (const threadId of threadIds.slice(1)) {
      expect(hasTimeline(queryClient, threadId)).toBe(true);
      expect(hasBootstrap(queryClient, threadId)).toBe(true);
    }
  });

  it("frees a deleted thread's slot instead of evicting a retained thread", async () => {
    stubMatchMedia([]);
    const { queryClient } = createQueryClientTestHarness();
    const threadIds = Array.from(
      { length: THREAD_OPEN_CACHE_MAX_THREADS + 1 },
      (_, index) => `thread-${index}`,
    );
    for (const threadId of threadIds) {
      seedThreadOpenCache(queryClient, threadId);
    }
    const deletedThreadId = threadIds[THREAD_OPEN_CACHE_MAX_THREADS - 1];
    if (deletedThreadId === undefined) {
      throw new Error("Expected a thread to delete");
    }

    await openTimelines(threadIds.slice(0, -1), queryClient);
    removeThreadScopedQueries({ queryClient, threadId: deletedThreadId });
    await openTimelines(threadIds.slice(-1), queryClient);

    expect(hasTimeline(queryClient, deletedThreadId)).toBe(false);
    expect(hasBootstrap(queryClient, deletedThreadId)).toBe(false);
    for (const threadId of threadIds) {
      if (threadId === deletedThreadId) {
        continue;
      }
      expect(hasTimeline(queryClient, threadId)).toBe(true);
      expect(hasBootstrap(queryClient, threadId)).toBe(true);
    }
  });

  it("keeps a thread that is still open in another pane", async () => {
    stubMatchMedia([]);
    const { queryClient } = createQueryClientTestHarness();
    const threadIds = Array.from(
      { length: THREAD_OPEN_CACHE_MAX_THREADS + 1 },
      (_, index) => `thread-${index}`,
    );
    const pinned = observeThreadTimeline(queryClient, "thread-0");
    await vi.waitFor(() => {
      expect(pinned.getCurrentResult().isSuccess).toBe(true);
    });

    await openTimelines(threadIds.slice(1), queryClient);

    expect(hasTimeline(queryClient, "thread-0")).toBe(true);
    expect(hasTimeline(queryClient, "thread-1")).toBe(false);
  });

  it("uses the smaller cap on coarse pointers", async () => {
    stubMatchMedia([POINTER_COARSE_QUERY]);
    const { queryClient } = createQueryClientTestHarness();
    const threadIds = Array.from(
      { length: COARSE_POINTER_THREAD_OPEN_CACHE_MAX_THREADS + 1 },
      (_, index) => `thread-${index}`,
    );

    await openTimelines(threadIds, queryClient);

    expect(hasTimeline(queryClient, "thread-0")).toBe(false);
    expect(hasTimeline(queryClient, "thread-1")).toBe(true);
    expect(
      hasTimeline(
        queryClient,
        `thread-${COARSE_POINTER_THREAD_OPEN_CACHE_MAX_THREADS}`,
      ),
    ).toBe(true);
  });
});

describe("palette lifecycle queries", () => {
  it("requests a bounded archived list only when enabled", async () => {
    const { queryClient } = createQueryClientTestHarness();
    const archived = makeThreadListEntry({ id: "archived", archivedAt: 1 });
    vi.mocked(sdk.threads.list).mockResolvedValue([archived]);
    const observer = observe(
      queryClient,
      paletteRecentArchivedThreadsQueryOptions({ enabled: false }),
    );
    expect(sdk.threads.list).not.toHaveBeenCalled();
    observer.setOptions(
      paletteRecentArchivedThreadsQueryOptions({ enabled: true }),
    );
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data).toEqual([archived]),
    );
    expect(sdk.threads.list).toHaveBeenCalledExactlyOnceWith({
      archived: true,
      limit: 20,
      signal: expect.any(AbortSignal),
    });
  });
});
