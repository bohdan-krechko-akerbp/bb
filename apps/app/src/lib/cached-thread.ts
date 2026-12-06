import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { type Thread, type ThreadListEntry } from "@bb/domain";
import { sdk } from "@/lib/sdk";
import type { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import {
  archivedThreadsListQueryKey,
  sidebarNavigationQueryKey,
  sidebarParentAnchorsQueryKeyPrefix,
  threadListQueryKey,
  threadQueryKey,
} from "@/hooks/queries/query-keys";
import { threadEntryMapFor } from "./sidebar-thread-entries";

export function lookupCachedThread(
  queryClient: QueryClient,
  threadId: string,
): Thread | null {
  const detail = queryClient.getQueryData<Thread>(threadQueryKey(threadId));
  if (detail !== undefined) return detail;
  const active = threadEntryMapFor(
    queryClient.getQueryData<ReturnType<typeof useSidebarNavigation>["data"]>(
      sidebarNavigationQueryKey(),
    ),
  ).get(threadId);
  if (active !== undefined) return active;
  const listed = queryClient
    .getQueryData<readonly ThreadListEntry[]>(
      threadListQueryKey({ archived: true, includeHidden: true }),
    )
    ?.find((thread) => thread.id === threadId);
  if (listed !== undefined) return listed;
  const archived = queryClient.getQueryData<
    InfiniteData<readonly ThreadListEntry[]>
  >(archivedThreadsListQueryKey({}));
  const archivedMatch = archived?.pages
    .flat()
    .find((thread) => thread.id === threadId);
  if (archivedMatch !== undefined) return archivedMatch;
  for (const [, data] of queryClient.getQueriesData<
    readonly ThreadListEntry[]
  >({
    queryKey: sidebarParentAnchorsQueryKeyPrefix(),
  })) {
    const anchor = data?.find((thread) => thread.id === threadId);
    if (anchor !== undefined) return anchor;
  }
  return null;
}

export async function resolveThread(
  queryClient: QueryClient,
  threadId: string,
): Promise<Thread> {
  return (
    lookupCachedThread(queryClient, threadId) ??
    (await sdk.threads.get({ threadId }))
  );
}
