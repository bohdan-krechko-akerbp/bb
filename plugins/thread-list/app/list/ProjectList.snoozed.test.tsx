// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { PluginSidebarThreadsState } from "@get-bb/plugin-sdk";
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { makePluginProject, makeSidebarThread } from "../model/fixtures.js";
import type { SidebarThread } from "../model/sidebar-thread.js";
import { preferencesReadyAtom } from "../preferences/preferences-sync.js";
import {
  sidebarOrganizationModeAtom,
  sidebarThreadLifecyclesAtom,
} from "../preferences/atoms.js";
import type { OrganizationMode } from "../../shared/preferences.js";

installTestPluginRuntime();
const { ProjectList } = await import("./ProjectList.js");
const { resetSidebarDataCacheForTest } =
  await import("../model/use-sidebar-data.js");

afterEach(() => {
  cleanup();
  resetSidebarDataCacheForTest();
});

const ROW_DEPTH_STEP_PX = 24;
const HOST = { id: "host_snoozed", name: "predator" };

function Harness({
  children,
  store,
}: {
  children: ReactNode;
  store: ReturnType<typeof createStore>;
}) {
  return (
    <TooltipProvider>
      <Provider store={store}>{children}</Provider>
    </TooltipProvider>
  );
}

function snoozedThread(
  id: string,
  overrides: Partial<SidebarThread> = {},
): SidebarThread {
  return makeSidebarThread({
    id,
    projectId: "proj_test",
    title: id,
    titleFallback: id,
    isHidden: true,
    lastReadAt: 100,
    latestAttentionAt: 10,
    host: HOST,
    ...overrides,
  });
}

function snoozedTree(): SidebarThread[] {
  return [
    snoozedThread("thr_parent", { createdAt: 1, latestAttentionAt: 1 }),
    snoozedThread("thr_review", {
      parentThreadId: "thr_parent",
      archivedAt: 40,
      createdAt: 2,
    }),
    snoozedThread("thr_plan", {
      parentThreadId: "thr_parent",
      createdAt: 3,
      latestAttentionAt: 50,
    }),
    snoozedThread("thr_explore", {
      parentThreadId: "thr_parent",
      createdAt: 4,
      latestAttentionAt: 30,
    }),
    snoozedThread("thr_contribute", {
      parentThreadId: "thr_parent",
      createdAt: 5,
      latestAttentionAt: 20,
    }),
    snoozedThread("thr_grandchild", {
      parentThreadId: "thr_contribute",
      createdAt: 6,
      latestAttentionAt: 15,
    }),
  ];
}

const ARCHIVED_READY: PluginSidebarThreadsState["experimental_archived"] = {
  status: "ready",
  hasNextPage: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  fetchNextPage: async () => {},
};

function renderSidebar({
  mode,
  lifecycles,
  status = "ready",
}: {
  mode: OrganizationMode;
  lifecycles: ("active" | "archived")[];
  status?: PluginSidebarThreadsState["status"];
}) {
  const store = createStore();
  store.set(preferencesReadyAtom(), true);
  store.set(sidebarOrganizationModeAtom, mode);
  store.set(sidebarThreadLifecyclesAtom, lifecycles);
  return renderSlot(
    { component: Harness },
    { children: <ProjectList activeThreadId={null} />, store },
    {
      sidebarThreads: {
        status,
        experimental_archived: lifecycles.includes("archived")
          ? ARCHIVED_READY
          : null,
        experimental_hosts: [{ id: HOST.id, name: HOST.name }],
        threads: snoozedTree(),
        projects: [
          makePluginProject(),
          makePluginProject({
            id: "proj_personal",
            name: "Personal",
            isPersonal: true,
          }),
        ],
      },
    },
  );
}

function renderedThreadIds(): string[] {
  return [
    ...document.querySelectorAll<HTMLAnchorElement>(
      "a[data-sidebar-thread-id]",
    ),
  ].map((anchor) => anchor.getAttribute("data-sidebar-thread-id") ?? "");
}

function rowPadding(threadId: string): number {
  const anchor = document.querySelector(
    `a[data-sidebar-thread-id="${threadId}"]`,
  );
  const row = anchor?.closest<HTMLElement>("[data-sidebar-rename-row]");
  if (!row) throw new Error(`row ${threadId} is not rendered`);
  return Number.parseFloat(row.style.paddingLeft);
}

const MODES: OrganizationMode[] = ["project", "chronological", "machine"];

describe("snoozed subtrees in each organization mode", () => {
  it.each(MODES)(
    "nests every snoozed child under its parent in %s mode with Archived on",
    async (mode) => {
      renderSidebar({ mode, lifecycles: ["active", "archived"] });
      await screen.findByRole("link", { name: "Open thr_grandchild" });

      const ids = renderedThreadIds();
      expect([...ids].sort()).toEqual(
        snoozedTree()
          .map((thread) => thread.id)
          .sort(),
      );
      const parent = rowPadding("thr_parent");
      for (const child of [
        "thr_review",
        "thr_plan",
        "thr_explore",
        "thr_contribute",
      ]) {
        expect(rowPadding(child)).toBe(parent + ROW_DEPTH_STEP_PX);
      }
      expect(rowPadding("thr_grandchild")).toBe(parent + 2 * ROW_DEPTH_STEP_PX);
      expect(ids.indexOf("thr_parent")).toBeLessThan(ids.indexOf("thr_plan"));
      expect(ids.indexOf("thr_contribute")).toBeLessThan(
        ids.indexOf("thr_grandchild"),
      );
    },
  );

  it.each(MODES)(
    "marks every snoozed row as hidden and never the archived one in %s mode",
    async (mode) => {
      renderSidebar({ mode, lifecycles: ["active", "archived"] });
      await screen.findByRole("link", { name: "Open thr_grandchild" });

      const hidden = renderedThreadIds().filter((threadId) => {
        const row = document
          .querySelector(`a[data-sidebar-thread-id="${threadId}"]`)
          ?.closest("[data-sidebar-rename-row]");
        return (
          row?.querySelector(
            '[data-sidebar-thread-hidden][aria-label="Hidden, not archived"]',
          ) != null
        );
      });
      expect(hidden.sort()).toEqual(
        snoozedTree()
          .filter((thread) => thread.archivedAt === null)
          .map((thread) => thread.id)
          .sort(),
      );
    },
  );

  it.each(MODES)(
    "renders no snoozed row in %s mode with Archived off",
    (mode) => {
      renderSidebar({ mode, lifecycles: ["active"] });
      expect(renderedThreadIds()).toEqual([]);
    },
  );

  it.each(MODES)(
    "renders no rows in %s mode while the host still reports loading",
    (mode) => {
      renderSidebar({
        mode,
        lifecycles: ["active", "archived"],
        status: "loading",
      });
      expect(renderedThreadIds()).toEqual([]);
    },
  );
});
