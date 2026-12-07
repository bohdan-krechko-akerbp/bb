import { useCallback, useMemo } from "react";
import { useStore } from "jotai";
import {
  PERSONAL_PROJECT_ID,
  type Host,
  type ThreadListEntry,
} from "@bb/domain";
import type { PullRequest } from "bb-plugin-bb--github-pr-status/contract";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import type {
  PluginSdkApp,
  PluginSidebarProject,
  PluginSidebarSection,
  PluginSidebarThread,
  PluginSidebarThreadActions,
  PluginSidebarThreadDraftState,
  PluginSidebarThreadRowStatus,
  PluginSidebarThreadShortcut,
  PluginSidebarThreadsState,
} from "@get-bb/plugin-sdk";
import { useSidebarThreadShortcut as useHostSidebarThreadShortcut } from "@/components/sidebar/sidebarThreadShortcuts";
import {
  resolveThreadTitleDisplayText,
  useThreadTitleMentionResources,
  type ThreadTitleMentionResources,
} from "@/components/thread/ThreadTitleMentions";
import { getThreadDisplayTitle } from "./thread-title";
import {
  usePromptDraftHasInput,
  usePromptDraftInputThreadIds,
} from "@/hooks/usePromptDraftStorage";
import {
  usePluginThreadRowStatus,
  usePluginThreadRowStatuses,
} from "./plugin-thread-row-status";
import { useThreadActions } from "@/components/thread/ThreadActionsProvider";
import { useRetiredSidebarEnvironmentPullRequest } from "./retired-sidebar-pull-request";
import { useHosts } from "@/hooks/queries/host-queries";
import {
  useAllArchivedThreads,
  useSidebarParentAnchors,
  useSidebarSnoozedSubtrees,
} from "@/hooks/queries/thread-queries";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import {
  usePinThread,
  useUnpinThread,
  useUpdateThread,
} from "@/hooks/mutations/thread-state-mutations";
import { useRouteNavigate } from "@/components/ui/app-route-anchor";
import { toPluginSidebarThread } from "./plugin-sidebar-threads";
import { getSidebarParentThreadId } from "./sidebar-parent-thread";
import {
  useSidebarThreadEntries,
  useSidebarThreadEntriesStore,
  useSidebarThreadEntry,
} from "./sidebar-thread-entries";
import { openThreadForPlugin } from "./plugin-navigation-hooks";
import { openNewThread } from "./split-layout/openNewThread";
import { getProjectComposeRoutePath } from "./route-paths";
import { useThreadRequests } from "@/lib/thread-requests";
import { getSettingsTargetPath } from "@/components/settings/settings-sections";
export { lookupCachedThread, resolveThread } from "./cached-thread.js";
const EMPTY_THREADS: readonly PluginSidebarThread[] = [];
const EMPTY_PROJECTS: readonly PluginSidebarProject[] = [];
const EMPTY_SECTIONS: readonly PluginSidebarSection[] = [];
const EMPTY_HOST_NAMES: ReadonlyMap<string, string> = new Map();
const EMPTY_ENTRY_MAP: ReadonlyMap<string, ThreadListEntry> = new Map();
const EMPTY_PARENT_IDS: readonly string[] = [];

function collectUnresolvedParentIds(
  primary: ReadonlyMap<string, ThreadListEntry>,
  knownInMemory: ReadonlyMap<string, ThreadListEntry>,
): readonly string[] {
  const unresolved = new Set<string>();
  for (const thread of primary.values()) {
    const visited = new Set<string>([thread.id]);
    let parentId = getSidebarParentThreadId(thread);
    while (parentId !== null) {
      if (visited.has(parentId)) break;
      visited.add(parentId);
      const parent = knownInMemory.get(parentId);
      if (parent === undefined) {
        unresolved.add(parentId);
        break;
      }
      parentId = getSidebarParentThreadId(parent);
    }
  }
  if (unresolved.size === 0) return EMPTY_PARENT_IDS;
  return [...unresolved].sort();
}

function holdsEveryThread(
  threads: readonly ThreadListEntry[],
  threadIds: readonly string[],
): boolean {
  const held = new Set(threads.map((thread) => thread.id));
  return threadIds.every((threadId) => held.has(threadId));
}

function selectThreadsWithLiveAncestors(
  primary: ReadonlyMap<string, ThreadListEntry>,
  availableAncestors: ReadonlyMap<string, ThreadListEntry>,
): Map<string, ThreadListEntry> {
  const selected = new Map(primary);
  for (const thread of primary.values()) {
    const visited = new Set<string>([thread.id]);
    let parentId = getSidebarParentThreadId(thread);
    while (parentId !== null) {
      if (visited.has(parentId)) break;
      visited.add(parentId);
      const parent = availableAncestors.get(parentId);
      if (parent === undefined) break;
      selected.set(parent.id, parent);
      parentId = getSidebarParentThreadId(parent);
    }
  }
  return selected;
}

function isSnoozedSubtreeSeedCandidate(
  thread: ThreadListEntry,
  primary: ReadonlyMap<string, ThreadListEntry>,
): boolean {
  return (
    thread.visibility === "hidden" &&
    (thread.archivedAt !== null || !primary.has(thread.id))
  );
}

function collectSnoozedSubtreeSeedIds(
  selected: ReadonlyMap<string, ThreadListEntry>,
  primary: ReadonlyMap<string, ThreadListEntry>,
): readonly string[] {
  const seedIds: string[] = [];
  for (const thread of selected.values()) {
    if (!isSnoozedSubtreeSeedCandidate(thread, primary)) continue;
    const parent =
      thread.parentThreadId === null
        ? undefined
        : selected.get(thread.parentThreadId);
    if (parent !== undefined && isSnoozedSubtreeSeedCandidate(parent, primary))
      continue;
    seedIds.push(thread.id);
  }
  if (seedIds.length === 0) return EMPTY_PARENT_IDS;
  return seedIds.sort();
}

function appendSnoozedSubtrees(
  selected: ReadonlyMap<string, ThreadListEntry>,
  subtreeRows: readonly ThreadListEntry[],
  knownInMemory: ReadonlyMap<string, ThreadListEntry>,
): ReadonlyMap<string, ThreadListEntry> {
  if (subtreeRows.length === 0) return selected;
  const childrenByParentId = new Map<string, ThreadListEntry[]>();
  for (const row of subtreeRows) {
    const parentId = getSidebarParentThreadId(row);
    if (parentId === null) continue;
    const siblings = childrenByParentId.get(parentId);
    if (siblings === undefined) childrenByParentId.set(parentId, [row]);
    else siblings.push(row);
  }
  const result = new Map(selected);
  const queue = [...selected.keys()];
  for (let index = 0; index < queue.length; index += 1) {
    for (const child of childrenByParentId.get(queue[index]!) ?? []) {
      if (result.has(child.id)) continue;
      result.set(child.id, knownInMemory.get(child.id) ?? child);
      queue.push(child.id);
    }
  }
  return result;
}

const hostNamesByHosts = new WeakMap<
  readonly Host[],
  ReadonlyMap<string, string>
>();

function hostNamesFor(
  hosts: readonly Host[] | undefined,
): ReadonlyMap<string, string> {
  if (hosts === undefined) return EMPTY_HOST_NAMES;
  const cached = hostNamesByHosts.get(hosts);
  if (cached !== undefined) return cached;
  const names = new Map(hosts.map((host) => [host.id, host.name] as const));
  hostNamesByHosts.set(hosts, names);
  return names;
}

const pluginSidebarThreadByEntry = new WeakMap<
  ThreadListEntry,
  {
    hostName: string | null;
    displayTitle: string;
    thread: PluginSidebarThread;
  }
>();

function toPluginSidebarThreadCached(
  entry: ThreadListEntry,
  hostNamesById: ReadonlyMap<string, string>,
  titleResources: ThreadTitleMentionResources,
): PluginSidebarThread {
  const hostName =
    entry.environmentHostId === null
      ? null
      : (hostNamesById.get(entry.environmentHostId) ?? entry.environmentHostId);
  const displayTitle = resolveThreadTitleDisplayText(
    getThreadDisplayTitle(entry),
    titleResources,
  );
  const cached = pluginSidebarThreadByEntry.get(entry);
  if (
    cached !== undefined &&
    cached.hostName === hostName &&
    cached.displayTitle === displayTitle
  ) {
    return cached.thread;
  }
  const thread = toPluginSidebarThread(entry, hostNamesById, titleResources);
  pluginSidebarThreadByEntry.set(entry, { hostName, displayTitle, thread });
  return thread;
}

export function useSidebarThreads(
  options?: Parameters<PluginSdkApp["experimental_useSidebarThreads"]>[0],
): PluginSidebarThreadsState {
  const lifecycles = options?.experimental_lifecycles;
  const active = !lifecycles?.length || lifecycles.includes("active");
  const includeArchived = lifecycles?.includes("archived") ?? false;
  const archived = useAllArchivedThreads({ enabled: includeArchived });
  const fetchNextPage = useCallback(async () => {}, []);
  const query = useSidebarNavigation();
  const data = query.data;
  const { data: hosts } = useHosts();
  const hostNamesById = hostNamesFor(hosts);
  const titleResources = useThreadTitleMentionResources();
  const anchorSelection = useMemo(() => {
    if (data === undefined) {
      return {
        knownInMemory: EMPTY_ENTRY_MAP,
        primary: EMPTY_ENTRY_MAP,
        unresolvedParentIds: EMPTY_PARENT_IDS,
      };
    }
    const primary = new Map<string, ThreadListEntry>();
    const knownInMemory = new Map<string, ThreadListEntry>();
    if (includeArchived) {
      for (const thread of archived.data ?? []) {
        knownInMemory.set(thread.id, thread);
        if (thread.archivedAt !== null) primary.set(thread.id, thread);
      }
    }
    for (const project of [...data.projects, data.personalProject]) {
      for (const thread of project.threads) {
        knownInMemory.set(thread.id, thread);
        if (active && thread.archivedAt === null) {
          primary.set(thread.id, thread);
        }
      }
    }
    return {
      knownInMemory,
      primary,
      unresolvedParentIds: collectUnresolvedParentIds(primary, knownInMemory),
    };
  }, [active, archived.data, data, includeArchived]);
  const parentAnchors = useSidebarParentAnchors(
    anchorSelection.unresolvedParentIds,
    {
      enabled:
        data !== undefined &&
        (!includeArchived || archived.data !== undefined) &&
        anchorSelection.unresolvedParentIds.length > 0,
    },
  );
  const anchorsPending =
    includeArchived &&
    archived.data !== undefined &&
    anchorSelection.unresolvedParentIds.length > 0 &&
    (parentAnchors.data === undefined ||
      (parentAnchors.isPlaceholderData &&
        !holdsEveryThread(
          parentAnchors.data,
          anchorSelection.unresolvedParentIds,
        ))) &&
    !parentAnchors.isLoadingError;
  const selected = useMemo(() => {
    if (data === undefined) return EMPTY_ENTRY_MAP;
    const availableAncestors = new Map<string, ThreadListEntry>();
    for (const thread of parentAnchors.data ?? []) {
      availableAncestors.set(thread.id, thread);
    }
    for (const [id, thread] of anchorSelection.knownInMemory) {
      availableAncestors.set(id, thread);
    }
    return selectThreadsWithLiveAncestors(
      anchorSelection.primary,
      availableAncestors,
    );
  }, [anchorSelection, data, parentAnchors.data]);
  const showSnoozedSubtrees = includeArchived && active;
  const snoozedSeedIds = useMemo(
    () =>
      showSnoozedSubtrees
        ? collectSnoozedSubtreeSeedIds(selected, anchorSelection.primary)
        : EMPTY_PARENT_IDS,
    [anchorSelection.primary, selected, showSnoozedSubtrees],
  );
  const snoozedSubtreesEnabled =
    data !== undefined &&
    showSnoozedSubtrees &&
    archived.data !== undefined &&
    !anchorsPending &&
    snoozedSeedIds.length > 0;
  const snoozedSubtrees = useSidebarSnoozedSubtrees(snoozedSeedIds, {
    enabled: snoozedSubtreesEnabled,
  });
  const subtreesPending =
    snoozedSubtreesEnabled &&
    snoozedSubtrees.data === undefined &&
    !snoozedSubtrees.isLoadingError;
  const archiveState = useMemo<
    PluginSidebarThreadsState["experimental_archived"]
  >(
    () =>
      includeArchived
        ? {
            status: archived.isLoadingError
              ? "error"
              : archived.data !== undefined &&
                  !anchorsPending &&
                  !subtreesPending
                ? "ready"
                : "loading",
            hasNextPage: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            fetchNextPage,
          }
        : null,
    [
      includeArchived,
      archived.data,
      archived.isLoadingError,
      anchorsPending,
      subtreesPending,
      fetchNextPage,
    ],
  );

  return useMemo<PluginSidebarThreadsState>(() => {
    if (data === undefined) {
      return {
        experimental_archived: archiveState,
        status: query.isError ? "error" : "loading",
        threads: EMPTY_THREADS,
        experimental_hosts: hosts ?? [],
        projects: EMPTY_PROJECTS,
        sections: EMPTY_SECTIONS,
      };
    }
    const allProjects = [...data.projects, data.personalProject];
    const shown = snoozedSubtreesEnabled
      ? appendSnoozedSubtrees(
          selected,
          snoozedSubtrees.data ?? [],
          anchorSelection.knownInMemory,
        )
      : selected;
    return {
      experimental_archived: archiveState,
      status:
        !active && archiveState !== null
          ? archiveState.status
          : anchorsPending || subtreesPending
            ? "loading"
            : "ready",
      threads: [...shown.values()].map((thread) =>
        toPluginSidebarThreadCached(thread, hostNamesById, titleResources),
      ),
      experimental_hosts: hosts ?? [],
      projects: allProjects.map((project) => ({
        id: project.id,
        name: project.name,
        isPersonal: project.id === PERSONAL_PROJECT_ID,
        href: getProjectComposeRoutePath(project.id),
        settingsHref: getSettingsTargetPath({ projectId: project.id }),
      })),
      sections: data.sections,
    };
  }, [
    data,
    hostNamesById,
    hosts,
    query.isError,
    titleResources,
    active,
    archiveState,
    anchorsPending,
    subtreesPending,
    anchorSelection.knownInMemory,
    selected,
    snoozedSubtreesEnabled,
    snoozedSubtrees.data,
  ]);
}

export function useSidebarThreadActions(): PluginSidebarThreadActions {
  const navigate = useRouteNavigate();
  const store = useStore();
  const isCompact = useIsCompactViewport();
  const hostActions = useThreadActions();
  const threadRequests = useThreadRequests();
  const entries = useSidebarThreadEntriesStore();
  const { mutateAsync: pinThreadAsync } = usePinThread();
  const { mutateAsync: unpinThreadAsync } = useUnpinThread();
  const { mutateAsync: updateThreadAsync } = useUpdateThread();

  const requireEntry = useCallback(
    (threadId: string): ThreadListEntry => {
      const entry = entries.get(threadId);
      if (entry === null) {
        throw new Error(`Unknown thread: ${threadId}`);
      }
      return entry;
    },
    [entries],
  );

  return useMemo<PluginSidebarThreadActions>(
    () => ({
      open(threadId, options) {
        const entry = entries.get(threadId);
        if (entry === null) return;
        openThreadForPlugin({
          store,
          navigate,
          projectId: entry.projectId,
          threadId,
          isCompact,
          split: options?.split ?? false,
        });
      },
      openNewThread(options) {
        openNewThread({
          navigate,
          store,
          isCompact,
          ...(options?.projectId !== undefined
            ? { projectId: options.projectId }
            : {}),
          placement: options?.experimental_placement ?? {
            sectionId: options?.sectionId ?? null,
            pinned: false,
          },
          ...(options?.focusPrompt === true ? { focusPrompt: true } : {}),
          ...(options?.environmentId !== undefined
            ? { environmentId: options.environmentId }
            : {}),
          ...(options?.hostId !== undefined ? { hostId: options.hostId } : {}),
        });
      },
      async setPinned(threadId, pinned) {
        const entry = requireEntry(threadId);
        if ((entry.pinnedAt !== null) === pinned) return;
        if (pinned) {
          await pinThreadAsync({ id: threadId });
        } else {
          await unpinThreadAsync({ id: threadId });
        }
      },
      async setRead(threadId, read) {
        const entry = requireEntry(threadId);
        const isRead = (entry.lastReadAt ?? 0) >= entry.latestAttentionAt;
        if (isRead === read) return;
        hostActions.toggleRead(entry);
      },
      async rename(threadId, title) {
        await updateThreadAsync({ id: threadId, title });
      },
      archive(threadId) {
        void threadRequests.requestArchive([threadId]);
      },
      experimental_archiveEnvironmentThreads(environmentId) {
        return hostActions.archiveEnvironmentThreads(environmentId);
      },
      requestDelete(threadId) {
        void threadRequests.requestDelete([threadId]);
      },
    }),
    [
      entries,
      hostActions,
      isCompact,
      navigate,
      pinThreadAsync,
      requireEntry,
      store,
      threadRequests,
      unpinThreadAsync,
      updateThreadAsync,
    ],
  );
}

const NO_DRAFT: PluginSidebarThreadDraftState = Object.freeze({
  hasUnsubmittedDraft: false,
});
const HAS_DRAFT: PluginSidebarThreadDraftState = Object.freeze({
  hasUnsubmittedDraft: true,
});
const EMPTY_DRAFT_IDS: ReadonlySet<string> = new Set();

export function useSidebarThreadDraft(
  threadId: string,
): PluginSidebarThreadDraftState {
  const entry = useSidebarThreadEntry(threadId);
  const hasDraft = usePromptDraftHasInput({
    kind: "thread",
    projectId: entry?.projectId ?? "",
    threadId,
  });
  return entry !== null && hasDraft ? HAS_DRAFT : NO_DRAFT;
}

export function useSidebarThreadDraftIds(): ReadonlySet<string> {
  const entries = useSidebarThreadEntries();
  const refs = useMemo(() => [...entries.values()], [entries]);
  const ids = usePromptDraftInputThreadIds(refs);
  return ids.size === 0 ? EMPTY_DRAFT_IDS : ids;
}

export function useSidebarThreadRowStatus(
  threadId: string,
): PluginSidebarThreadRowStatus | null {
  return usePluginThreadRowStatus(threadId);
}

export function useSidebarThreadRowStatuses(): ReadonlyMap<
  string,
  PluginSidebarThreadRowStatus
> {
  return usePluginThreadRowStatuses();
}

export function useSidebarThreadShortcut(
  threadId: string,
): PluginSidebarThreadShortcut | null {
  return useHostSidebarThreadShortcut(threadId) ?? null;
}

interface RetiredSidebarThreadPullRequestState {
  isLoading: boolean;
  pullRequest: {
    number: number;
    title: string;
    url: string;
    state: PullRequest["state"];
    attention: PullRequest["attention"];
    experimental_autoMerge: boolean;
    experimental_inMergeQueue: boolean | null;
    experimental_checks: { state: PullRequest["checks"]["state"] };
    experimental_review: { state: PullRequest["review"]["state"] };
    experimental_mergeability: {
      state: PullRequest["mergeability"]["state"];
    };
  } | null;
}

export function useSidebarThreadPullRequest(
  threadId: string,
): RetiredSidebarThreadPullRequestState {
  const entry = useSidebarThreadEntry(threadId);
  const environmentId = entry?.environmentId ?? null;
  const { isLoading, pullRequest } =
    useRetiredSidebarEnvironmentPullRequest(environmentId);

  return useMemo<RetiredSidebarThreadPullRequestState>(
    () => ({
      isLoading,
      pullRequest:
        pullRequest === null
          ? null
          : {
              number: pullRequest.number,
              title: pullRequest.title,
              url: pullRequest.url,
              state: pullRequest.state,
              attention: pullRequest.attention,
              experimental_autoMerge: pullRequest.autoMerge,
              experimental_inMergeQueue: pullRequest.inMergeQueue,
              experimental_checks: { state: pullRequest.checks.state },
              experimental_review: { state: pullRequest.review.state },
              experimental_mergeability: {
                state: pullRequest.mergeability.state,
              },
            },
    }),
    [isLoading, pullRequest],
  );
}
