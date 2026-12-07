// @vitest-environment jsdom

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import type { ThreadListEntry } from "@bb/domain";
import {
  sidebarNavigationQueryKey,
  sidebarParentAnchorsQueryKey,
  sidebarSnoozedSubtreesQueryKey,
  threadListQueryKey,
} from "@/hooks/queries/query-keys";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import {
  makeSidebarBootstrapResponse,
  makeProjectWithThreadsResponse,
} from "@/test/fixtures/projects";
import {
  resetSidebarBootstrapCacheForTest,
  writeCachedSidebarBootstrap,
} from "./sidebar-bootstrap-cache";
import { useSidebarThreadEntry } from "./sidebar-thread-entries";
import { lookupCachedThread } from "./cached-thread";

afterEach(() => {
  cleanup();
  resetSidebarBootstrapCacheForTest();
});

function navigation(threads: ThreadListEntry[]) {
  return makeSidebarBootstrapResponse({
    projects: [makeProjectWithThreadsResponse({ threads })],
  });
}

function Entry({
  threadId,
  rendered,
}: {
  threadId: string;
  rendered?: string[];
}) {
  const entry = useSidebarThreadEntry(threadId);
  rendered?.push(threadId);
  return <span data-testid={threadId}>{entry?.title ?? "missing"}</span>;
}

describe("sidebar thread entries", () => {
  it("updates active and archived titles while active entries take precedence", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const active = makeThreadListEntry({ id: "thr_active", title: "Active" });
    const archived = makeThreadListEntry({
      id: "thr_archived",
      title: "Archived",
      archivedAt: 42,
    });
    queryClient.setQueryData(sidebarNavigationQueryKey(), navigation([active]));
    queryClient.setQueryData(threadListQueryKey({ archived: true, includeHidden: true }), [
      {
        ...active,
        title: "Stale archived copy",
        archivedAt: 42,
        updatedAt: active.updatedAt - 1,
      },
      archived,
    ]);
    render(
      <>
        <Entry threadId={active.id} />
        <Entry threadId={archived.id} />
        <Entry threadId="thr_missing" />
      </>,
      { wrapper },
    );
    expect(screen.getByTestId(active.id).textContent).toBe("Active");
    expect(screen.getByTestId(archived.id).textContent).toBe("Archived");
    expect(screen.getByTestId("thr_missing").textContent).toBe("missing");

    await act(async () => {
      queryClient.setQueryData(
        sidebarNavigationQueryKey(),
        navigation([{ ...active, title: "Renamed active" }]),
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId(active.id).textContent).toBe("Renamed active"),
    );
    await act(async () => {
      queryClient.setQueryData(threadListQueryKey({ archived: true, includeHidden: true }), [
        { ...archived, title: "Renamed archive" },
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId(archived.id).textContent).toBe(
        "Renamed archive",
      ),
    );

    await act(async () => {
      queryClient.setQueryData(sidebarNavigationQueryKey(), navigation([]));
      queryClient.setQueryData(threadListQueryKey({ archived: true, includeHidden: true }), [
        {
          ...active,
          title: "Newly archived",
          archivedAt: 84,
          updatedAt: active.updatedAt + 1,
        },
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId(active.id).textContent).toBe("Newly archived"),
    );
    expect(screen.getByTestId(archived.id).textContent).toBe("missing");
  });

  it("re-renders only the consumers of the thread that changed", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const threads = Array.from({ length: 50 }, (_, index) =>
      makeThreadListEntry({ id: `thr_${index}`, title: `Thread ${index}` }),
    );
    queryClient.setQueryData(sidebarNavigationQueryKey(), navigation(threads));
    const rendered: string[] = [];
    render(
      <>
        {threads.map((thread) => (
          <Entry key={thread.id} threadId={thread.id} rendered={rendered} />
        ))}
      </>,
      { wrapper },
    );

    rendered.length = 0;
    await act(async () => {
      queryClient.setQueryData(
        sidebarNavigationQueryKey(),
        navigation(
          threads.map((thread) =>
            thread.id === "thr_7" ? { ...thread, title: "Renamed" } : thread,
          ),
        ),
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId("thr_7").textContent).toBe("Renamed"),
    );
    expect(rendered).toEqual(["thr_7"]);
  });

  it("reads the unscoped archived list without observing or fetching it", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const archived = makeThreadListEntry({
      id: "thr_archived",
      title: "Archived",
      archivedAt: 42,
    });
    queryClient.setQueryData(threadListQueryKey({ archived: true, includeHidden: true }), [
      archived,
    ]);
    render(
      <>
        <Entry threadId={archived.id} />
        <Entry threadId="thr_other" />
      </>,
      { wrapper },
    );
    const query = queryClient.getQueryCache().find({
      queryKey: threadListQueryKey({ archived: true, includeHidden: true }),
    });
    expect(query?.getObserversCount() ?? 0).toBe(0);
    expect(query?.state.fetchStatus ?? "idle").toBe("idle");
    expect(screen.getByTestId(archived.id).textContent).toBe("Archived");

    await act(async () => {
      queryClient.setQueryData(threadListQueryKey({ archived: true, includeHidden: true }), [
        { ...archived, title: "Renamed archive" },
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId(archived.id).textContent).toBe(
        "Renamed archive",
      ),
    );
    expect(
      queryClient
        .getQueryCache()
        .find({ queryKey: threadListQueryKey({ archived: true, includeHidden: true }) })
        ?.getObserversCount() ?? 0,
    ).toBe(0);
  });

  it("exposes anchor parents below active and archived entries and updates them", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const active = makeThreadListEntry({
      id: "thr_anchor",
      title: "Active",
      updatedAt: 20,
    });
    const archived = makeThreadListEntry({
      id: "thr_archived_anchor",
      title: "From archive",
      archivedAt: 1,
      updatedAt: 20,
    });
    queryClient.setQueryData(
      sidebarParentAnchorsQueryKey(["thr_anchor", "thr_archived_anchor"]),
      [
        { ...active, title: "From anchor", updatedAt: 10 },
        { ...archived, title: "Anchor copy", updatedAt: 10 },
      ],
    );
    queryClient.setQueryData(sidebarNavigationQueryKey(), navigation([active]));
    queryClient.setQueryData(
      threadListQueryKey({ archived: true, includeHidden: true }),
      [archived],
    );
    render(
      <>
        <Entry threadId={active.id} />
        <Entry threadId={archived.id} />
        <Entry threadId="thr_only_anchor" />
      </>,
      { wrapper },
    );
    expect(screen.getByTestId(active.id).textContent).toBe("Active");
    expect(screen.getByTestId(archived.id).textContent).toBe("From archive");
    expect(screen.getByTestId("thr_only_anchor").textContent).toBe("missing");

    await act(async () => {
      queryClient.setQueryData(sidebarParentAnchorsQueryKey(["thr_only_anchor"]), [
        makeThreadListEntry({ id: "thr_only_anchor", title: "Only anchor" }),
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId("thr_only_anchor").textContent).toBe(
        "Only anchor",
      ),
    );
    expect(screen.getByTestId(active.id).textContent).toBe("Active");
    expect(screen.getByTestId(archived.id).textContent).toBe("From archive");
  });

  it("resolves and tracks snoozed subtree rows like anchor rows", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const subtreeKey = sidebarSnoozedSubtreesQueryKey(["thr_snoozed_root"]);
    const plan = makeThreadListEntry({
      id: "thr_snoozed_plan",
      title: "plan",
      parentThreadId: "thr_snoozed_root",
      visibility: "hidden",
    });
    queryClient.setQueryData(sidebarNavigationQueryKey(), navigation([]));
    queryClient.setQueryData(subtreeKey, [plan]);
    render(<Entry threadId={plan.id} />, { wrapper });
    expect(screen.getByTestId(plan.id).textContent).toBe("plan");
    expect(lookupCachedThread(queryClient, plan.id)).toEqual(plan);

    const renamed = { ...plan, title: "plan (renamed)" };
    await act(async () => {
      queryClient.setQueryData(subtreeKey, [renamed]);
    });
    await waitFor(() =>
      expect(screen.getByTestId(plan.id).textContent).toBe("plan (renamed)"),
    );
    expect(lookupCachedThread(queryClient, plan.id)).toEqual(renamed);
  });

  it("reads the cached bootstrap before the sidebar query has data", () => {
    const { wrapper } = createQueryClientTestHarness();
    writeCachedSidebarBootstrap(
      navigation([makeThreadListEntry({ id: "thr_cached", title: "Cached" })]),
    );
    render(<Entry threadId="thr_cached" />, { wrapper });
    expect(screen.getByTestId("thr_cached").textContent).toBe("Cached");
  });

  it("resolves hidden archived threads from the includeHidden cache while active entries win", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const archivedKey = threadListQueryKey({
      archived: true,
      includeHidden: true,
    });
    const active = makeThreadListEntry({ id: "thr_active", title: "Active" });
    const archived = makeThreadListEntry({
      id: "thr_archived",
      title: "Archived",
      archivedAt: 42,
    });
    const hidden = makeThreadListEntry({
      id: "thr_hidden",
      title: "Hidden",
      visibility: "hidden",
      archivedAt: 7,
    });
    const staleActive = {
      ...active,
      title: "Stale archived copy",
      archivedAt: 42,
    };
    queryClient.setQueryData(sidebarNavigationQueryKey(), navigation([active]));
    queryClient.setQueryData(archivedKey, [staleActive, archived, hidden]);
    render(
      <>
        <Entry threadId={active.id} />
        <Entry threadId={archived.id} />
        <Entry threadId={hidden.id} />
      </>,
      { wrapper },
    );
    const archivedQuery = queryClient.getQueryCache().find({
      queryKey: archivedKey,
    });
    expect(archivedQuery?.getObserversCount() ?? 0).toBe(0);
    expect(screen.getByTestId(active.id).textContent).toBe("Active");
    expect(screen.getByTestId(archived.id).textContent).toBe("Archived");
    expect(screen.getByTestId(hidden.id).textContent).toBe("Hidden");

    await act(async () => {
      queryClient.setQueryData(archivedKey, [
        staleActive,
        archived,
        { ...hidden, title: "Renamed hidden" },
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId(hidden.id).textContent).toBe("Renamed hidden"),
    );
    expect(screen.getByTestId(active.id).textContent).toBe("Active");
    expect(screen.getByTestId(archived.id).textContent).toBe("Archived");
    expect(
      queryClient.getQueryCache().find({ queryKey: archivedKey })
        ?.getObserversCount() ?? 0,
    ).toBe(0);
  });
});
