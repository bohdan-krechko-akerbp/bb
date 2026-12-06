import { useCallback, useSyncExternalStore } from "react";
import {
  hashKey,
  notifyManager,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { ThreadListEntry } from "@bb/domain";
import type {
  SidebarBootstrapResponse,
  ThreadListResponse,
} from "@bb/server-contract";
import {
  isSidebarParentAnchorsQueryKey,
  sidebarNavigationQueryKey,
  sidebarParentAnchorsQueryKeyPrefix,
  threadListQueryKey,
} from "@/hooks/queries/query-keys";
import { readCachedSidebarBootstrap } from "./sidebar-bootstrap-cache";

type ArchivedThreadsData = ThreadListResponse;
type ThreadEntries = ReadonlyMap<string, ThreadListEntry>;

export interface SidebarThreadEntriesStore {
  get(threadId: string): ThreadListEntry | null;
  getAll(): ThreadEntries;
  subscribe(threadId: string, listener: () => void): () => void;
  subscribeAll(listener: () => void): () => void;
}

const EMPTY_ENTRIES: ThreadEntries = new Map();

const threadEntryMapByPayload = new WeakMap<
  SidebarBootstrapResponse,
  ThreadEntries
>();

export function threadEntryMapFor(
  data: SidebarBootstrapResponse | undefined,
): ThreadEntries {
  if (data === undefined) return EMPTY_ENTRIES;
  const cached = threadEntryMapByPayload.get(data);
  if (cached !== undefined) return cached;
  const entries = new Map<string, ThreadListEntry>();
  for (const project of [...data.projects, data.personalProject]) {
    for (const thread of project.threads) entries.set(thread.id, thread);
  }
  threadEntryMapByPayload.set(data, entries);
  return entries;
}

const archivedEntryMapByPayload = new WeakMap<
  ArchivedThreadsData,
  ThreadEntries
>();
const layeredEntryMaps = new WeakMap<
  ThreadEntries,
  WeakMap<ThreadEntries, ThreadEntries>
>();
const anchorEntriesByClient = new WeakMap<
  QueryClient,
  { sources: readonly ThreadListResponse[]; entries: ThreadEntries }
>();

function archivedEntryMapFor(
  archived: ArchivedThreadsData | undefined,
): ThreadEntries {
  if (archived === undefined) return EMPTY_ENTRIES;
  const cached = archivedEntryMapByPayload.get(archived);
  if (cached !== undefined) return cached;
  const entries = new Map(
    archived.map((thread) => [thread.id, thread] as const),
  );
  archivedEntryMapByPayload.set(archived, entries);
  return entries;
}

function mergeEntryLayers(
  lower: ThreadEntries,
  higher: ThreadEntries,
): ThreadEntries {
  if (lower.size === 0) return higher;
  if (higher.size === 0) return lower;
  let byHigher = layeredEntryMaps.get(lower);
  if (byHigher === undefined) {
    byHigher = new WeakMap();
    layeredEntryMaps.set(lower, byHigher);
  }
  const cached = byHigher.get(higher);
  if (cached !== undefined) return cached;
  const merged = new Map<string, ThreadListEntry>([...lower, ...higher]);
  byHigher.set(higher, merged);
  return merged;
}

function readAnchorEntries(queryClient: QueryClient): ThreadEntries {
  const sources: ThreadListResponse[] = [];
  for (const [, data] of queryClient.getQueriesData<ThreadListResponse>({
    queryKey: sidebarParentAnchorsQueryKeyPrefix(),
  })) {
    if (data !== undefined) sources.push(data);
  }
  const cached = anchorEntriesByClient.get(queryClient);
  if (
    cached !== undefined &&
    cached.sources.length === sources.length &&
    cached.sources.every((source, index) => source === sources[index])
  ) {
    return cached.entries;
  }
  const entries = new Map<string, ThreadListEntry>();
  for (const source of sources) {
    for (const thread of source) entries.set(thread.id, thread);
  }
  const stable = entries.size === 0 ? EMPTY_ENTRIES : entries;
  anchorEntriesByClient.set(queryClient, { sources, entries: stable });
  return stable;
}

const ARCHIVED_SIDEBAR_THREAD_LIST_KEY = threadListQueryKey({
  archived: true,
  includeHidden: true,
});

function readSidebarThreadEntries(queryClient: QueryClient): ThreadEntries {
  const navigation =
    queryClient.getQueryData<SidebarBootstrapResponse>(
      sidebarNavigationQueryKey(),
    ) ??
    readCachedSidebarBootstrap() ??
    undefined;
  return mergeEntryLayers(
    mergeEntryLayers(
      readAnchorEntries(queryClient),
      archivedEntryMapFor(
        queryClient.getQueryData<ArchivedThreadsData>(
          ARCHIVED_SIDEBAR_THREAD_LIST_KEY,
        ),
      ),
    ),
    threadEntryMapFor(navigation),
  );
}

const SOURCE_QUERY_HASHES: ReadonlySet<string> = new Set([
  hashKey(sidebarNavigationQueryKey()),
  hashKey(ARCHIVED_SIDEBAR_THREAD_LIST_KEY),
]);

function createSidebarThreadEntriesStore(
  queryClient: QueryClient,
): SidebarThreadEntriesStore {
  const threadListeners = new Map<string, Set<() => void>>();
  const allListeners = new Set<() => void>();
  let published: ThreadEntries | null = null;
  let unsubscribeSource: (() => void) | null = null;

  const notifyChanged = (previous: ThreadEntries, next: ThreadEntries) => {
    const changed: (() => void)[] = [];
    for (const [threadId, listeners] of threadListeners) {
      if (previous.get(threadId) !== next.get(threadId)) {
        changed.push(...listeners);
      }
    }
    for (const listener of changed) listener();
    for (const listener of [...allListeners]) listener();
  };

  const syncFromSource = () => {
    if (published === null) return;
    const previous = published;
    const next = readSidebarThreadEntries(queryClient);
    if (next === previous) return;
    published = next;
    notifyManager.schedule(() => notifyChanged(previous, next));
  };

  const connect = () => {
    if (unsubscribeSource !== null) return;
    published = readSidebarThreadEntries(queryClient);
    unsubscribeSource = queryClient.getQueryCache().subscribe((event) => {
      if (
        SOURCE_QUERY_HASHES.has(event.query.queryHash) ||
        isSidebarParentAnchorsQueryKey(event.query.queryKey)
      ) {
        syncFromSource();
      }
    });
  };

  const releaseIfIdle = () => {
    if (threadListeners.size > 0 || allListeners.size > 0) return;
    unsubscribeSource?.();
    unsubscribeSource = null;
    published = null;
  };

  const getAll = () => published ?? readSidebarThreadEntries(queryClient);

  return {
    get: (threadId) => getAll().get(threadId) ?? null,
    getAll,
    subscribe(threadId, listener) {
      connect();
      let listeners = threadListeners.get(threadId);
      if (listeners === undefined) {
        listeners = new Set();
        threadListeners.set(threadId, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) threadListeners.delete(threadId);
        releaseIfIdle();
      };
    },
    subscribeAll(listener) {
      connect();
      allListeners.add(listener);
      return () => {
        allListeners.delete(listener);
        releaseIfIdle();
      };
    },
  };
}

const storesByQueryClient = new WeakMap<
  QueryClient,
  SidebarThreadEntriesStore
>();

export function sidebarThreadEntriesStoreFor(
  queryClient: QueryClient,
): SidebarThreadEntriesStore {
  let store = storesByQueryClient.get(queryClient);
  if (store === undefined) {
    store = createSidebarThreadEntriesStore(queryClient);
    storesByQueryClient.set(queryClient, store);
  }
  return store;
}

export function useSidebarThreadEntriesStore(): SidebarThreadEntriesStore {
  return sidebarThreadEntriesStoreFor(useQueryClient());
}

export function useSidebarThreadEntry(
  threadId: string,
): ThreadListEntry | null {
  const store = useSidebarThreadEntriesStore();
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(threadId, listener),
    [store, threadId],
  );
  const getSnapshot = () => store.get(threadId);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useSidebarThreadEntries(): ThreadEntries {
  const store = useSidebarThreadEntriesStore();
  return useSyncExternalStore(store.subscribeAll, store.getAll, store.getAll);
}
