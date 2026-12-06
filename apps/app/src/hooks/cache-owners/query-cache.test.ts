import type { QueryKey } from "@tanstack/react-query";
import type { ThreadListEntry } from "@bb/domain";
import { describe, expect, it } from "vitest";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import { makeThreadResponse } from "@/test/fixtures/thread-responses";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import {
  ARCHIVED_THREADS_LIST_KIND,
  THREADS_QUERY_KEY,
  archivedThreadsListQueryKey,
  sidebarParentAnchorsQueryKey,
  threadListQueryKey,
} from "../queries/query-keys";
import {
  getCachedGlobalThreadListInvalidationQueryKeys,
  getCachedProjectThreadListInvalidationQueryKeys,
  getCachedThreadListQueryKeys,
  isArchivedThreadListQueryKey,
  optimisticallyInsertThread,
} from "./query-cache";

describe("query cache thread list invalidation keys", () => {
  it("includes global archived lists in global invalidation", () => {
    const { queryClient } = createQueryClientTestHarness();
    const projectArchivedKey = archivedThreadsListQueryKey({
      projectId: "proj_1",
    });
    const globalArchivedKey = archivedThreadsListQueryKey({});
    const globalChildArchivedKey = archivedThreadsListQueryKey({
      kind: "child",
    });

    queryClient.setQueryData(projectArchivedKey, { pages: [], pageParams: [] });
    queryClient.setQueryData(globalArchivedKey, { pages: [], pageParams: [] });
    queryClient.setQueryData(globalChildArchivedKey, {
      pages: [],
      pageParams: [],
    });

    const queryKeys = getCachedGlobalThreadListInvalidationQueryKeys({
      queryClient,
    });

    expect(queryKeys).toContainEqual(globalArchivedKey);
    expect(queryKeys).toContainEqual(globalChildArchivedKey);
    expect(queryKeys).not.toContainEqual(projectArchivedKey);
  });

  it("excludes archived list keys with unsupported scope filters", () => {
    const { queryClient } = createQueryClientTestHarness();
    const sectionArchivedKey: QueryKey = [
      THREADS_QUERY_KEY,
      ARCHIVED_THREADS_LIST_KIND,
      { sectionId: "sec_work" },
    ];
    const unsectionedArchivedKey: QueryKey = [
      THREADS_QUERY_KEY,
      ARCHIVED_THREADS_LIST_KIND,
      { unsectioned: true },
    ];

    queryClient.setQueryData(sectionArchivedKey, { pages: [], pageParams: [] });
    queryClient.setQueryData(unsectionedArchivedKey, {
      pages: [],
      pageParams: [],
    });

    const queryKeys = getCachedGlobalThreadListInvalidationQueryKeys({
      queryClient,
    });

    expect(queryKeys).not.toContainEqual(sectionArchivedKey);
    expect(queryKeys).not.toContainEqual(unsectionedArchivedKey);
  });

  it("includes archived project lists in project invalidation", () => {
    const { queryClient } = createQueryClientTestHarness();
    const projectArchivedKey = archivedThreadsListQueryKey({
      projectId: "proj_1",
    });
    const projectThreadListKey = threadListQueryKey({
      archived: false,
      projectId: "proj_1",
    });
    const otherProjectArchivedKey = archivedThreadsListQueryKey({
      projectId: "proj_2",
    });

    queryClient.setQueryData(projectArchivedKey, { pages: [], pageParams: [] });
    queryClient.setQueryData(projectThreadListKey, []);
    queryClient.setQueryData(otherProjectArchivedKey, {
      pages: [],
      pageParams: [],
    });

    const queryKeys = getCachedProjectThreadListInvalidationQueryKeys({
      projectId: "proj_1",
      queryClient,
    });

    expect(queryKeys).toContainEqual(projectArchivedKey);
    expect(queryKeys).toContainEqual(projectThreadListKey);
    expect(queryKeys).not.toContainEqual(otherProjectArchivedKey);
  });

  it("treats the includeHidden archived list as an archived-scope key", () => {
    const { queryClient } = createQueryClientTestHarness();
    const archivedKey = threadListQueryKey({
      archived: true,
      includeHidden: true,
    });
    const projectArchivedKey = threadListQueryKey({
      archived: true,
      includeHidden: true,
      projectId: "proj_1",
    });
    queryClient.setQueryData(archivedKey, []);
    queryClient.setQueryData(projectArchivedKey, []);

    expect(isArchivedThreadListQueryKey(archivedKey)).toBe(true);
    expect(isArchivedThreadListQueryKey(projectArchivedKey)).toBe(true);
    const queryKeys = getCachedGlobalThreadListInvalidationQueryKeys({
      queryClient,
    });
    expect(queryKeys).toContainEqual(archivedKey);
    expect(queryKeys).not.toContainEqual(projectArchivedKey);
  });

  it("inserts archived threads, including hidden ones, and rejects active threads", () => {
    const { queryClient } = createQueryClientTestHarness();
    const archivedKey = threadListQueryKey({
      archived: true,
      includeHidden: true,
    });
    queryClient.setQueryData(archivedKey, []);

    optimisticallyInsertThread(
      queryClient,
      makeThreadResponse({ id: "thr_visible", visibility: "visible" }),
    );
    optimisticallyInsertThread(
      queryClient,
      makeThreadResponse({ id: "thr_hidden", visibility: "hidden" }),
    );
    expect(queryClient.getQueryData<ThreadListEntry[]>(archivedKey)).toEqual(
      [],
    );

    optimisticallyInsertThread(
      queryClient,
      makeThreadResponse({
        id: "thr_visible_archived",
        visibility: "visible",
        archivedAt: 5,
      }),
    );
    optimisticallyInsertThread(
      queryClient,
      makeThreadResponse({
        id: "thr_hidden_archived",
        visibility: "hidden",
        archivedAt: 6,
      }),
    );
    expect(
      queryClient
        .getQueryData<ThreadListEntry[]>(archivedKey)
        ?.map((thread) => thread.id),
    ).toEqual(["thr_hidden_archived", "thr_visible_archived"]);
  });

  it("invalidates sidebar parent anchors without inserting unrelated threads", () => {
    const { queryClient } = createQueryClientTestHarness();
    const anchorKey = sidebarParentAnchorsQueryKey(["thr_parent"]);
    queryClient.setQueryData(anchorKey, [
      makeThreadListEntry({ id: "thr_parent" }),
    ]);

    expect(getCachedThreadListQueryKeys(queryClient)).toContainEqual(anchorKey);
    expect(
      getCachedGlobalThreadListInvalidationQueryKeys({ queryClient }),
    ).toContainEqual(anchorKey);

    optimisticallyInsertThread(
      queryClient,
      makeThreadResponse({ id: "thr_new" }),
    );
    expect(
      queryClient
        .getQueryData<ThreadListEntry[]>(anchorKey)
        ?.map((thread) => thread.id),
    ).toEqual(["thr_parent"]);
  });
});
