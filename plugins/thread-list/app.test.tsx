// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginThreadListProps } from "@get-bb/plugin-sdk/app";
import {
  loadPluginApp,
  renderSlot,
  type RenderSlotOptions,
} from "@get-bb/plugin-sdk/testing/app";
import { makePluginProject, makeSidebarThread } from "./app/model/fixtures.js";
import {
  resetPreferencesSyncForTest,
  setPreferencesMirrorStorageForTest,
} from "./app/preferences/preferences-sync.js";
import {
  defaultPreferences,
  type PreferenceValues,
} from "./shared/preferences.js";

const app = await loadPluginApp(() => import("./app"));
const registration = app.threadLists[0];
if (!registration) throw new Error("thread-list slot not registered");

const PERSONAL_PROJECT_ID = "proj_personal";

const PROJECTS = [
  makePluginProject({
    id: PERSONAL_PROJECT_ID,
    name: "Personal",
    isPersonal: true,
  }),
  makePluginProject({ id: "proj_app", name: "App" }),
  makePluginProject({ id: "proj_web", name: "Web" }),
];

const SECTIONS = [
  { id: "sec_later", name: "Later", createdAt: 1, updatedAt: 1 },
  { id: "sec_review", name: "Review", createdAt: 2, updatedAt: 2 },
];

const THREADS = [
  makeSidebarThread({
    id: "thr_pinned",
    projectId: "proj_app",
    title: "Pinned thread",
    isPinned: true,
    pinnedAt: 10,
    pinSortKey: "a",
    createdAt: 10,
    updatedAt: 10,
    latestAttentionAt: 10,
  }),
  makeSidebarThread({
    id: "thr_parent",
    projectId: "proj_app",
    title: "Parent thread",
    createdAt: 8,
    updatedAt: 8,
    latestAttentionAt: 8,
  }),
  makeSidebarThread({
    id: "thr_child",
    projectId: "proj_app",
    title: "Child thread",
    parentThreadId: "thr_parent",
    createdAt: 7,
    updatedAt: 7,
    latestAttentionAt: 7,
  }),
  makeSidebarThread({
    id: "thr_later",
    projectId: "proj_web",
    title: "Later thread",
    sectionId: "sec_later",
    createdAt: 6,
    updatedAt: 6,
    latestAttentionAt: 6,
    host: { id: "host_laptop", name: "Laptop" },
    environment: {
      id: "env_web",
      name: null,
      branchName: "main",
      path: null,
      providerId: null,
      isWorktree: false,
      workspaceDisplayKind: "other",
    },
  }),
  makeSidebarThread({
    id: "thr_personal",
    projectId: PERSONAL_PROJECT_ID,
    title: "Personal thread",
    createdAt: 5,
    updatedAt: 5,
    latestAttentionAt: 5,
  }),
];

const scrollElement = document.createElement("div");

function props(): PluginThreadListProps {
  return {
    activeThreadId: null,
    activeProjectId: null,
    isCompactViewport: false,
    experimental_scrollElement: scrollElement,
    onNavigate: vi.fn(),
  };
}

function renderList(
  preferences: Partial<PreferenceValues>,
  options: RenderSlotOptions = {},
) {
  return renderSlot(registration, props(), {
    sidebarThreads: {
      projects: PROJECTS,
      sections: SECTIONS,
      threads: THREADS,
    },
    rpc: {
      listPreferences: () => ({
        preferences: { ...defaultPreferences(), ...preferences },
      }),
      setPreference: (input: unknown) => input,
    },
    ...options,
  });
}

function sectionHeaders(): string[] {
  return Array.from(
    document.querySelectorAll('[data-sidebar-sticky-tier="label"] [title]'),
    (element) => element.getAttribute("title") ?? "",
  );
}

function projectGroup(name: string): HTMLElement {
  const group = screen.getByTitle(name).closest("[data-sidebar-sticky-group]");
  if (!(group instanceof HTMLElement)) {
    throw new Error(`Missing project section ${name}`);
  }
  return group;
}

function threadRow(id: string): HTMLElement {
  const row = document.querySelector(`[data-sidebar-thread-id="${id}"]`);
  if (!(row instanceof HTMLElement)) {
    throw new Error(`Missing thread ${id}`);
  }
  return row;
}

function threadIds(): string[] {
  return Array.from(
    document.querySelectorAll("[data-sidebar-thread-id]"),
    (element) => element.getAttribute("data-sidebar-thread-id") ?? "",
  );
}

afterEach(() => {
  cleanup();
  resetPreferencesSyncForTest();
  setPreferencesMirrorStorageForTest(undefined);
});

describe("thread-list plugin", () => {
  it.each([
    ["empty", true],
    ["empty", false],
    ["hidden", false],
    ["pinned", false],
  ] as const)(
    "with only %s threads, shows the project group when showEmptyProjects is %s",
    async (kind, showEmptyProjects) => {
      setPreferencesMirrorStorageForTest(null);
      renderList(
        { organizationMode: "project", showEmptyProjects },
        {
          sidebarThreads: {
            projects: PROJECTS,
            sections: [],
            threads: [
              ...THREADS.filter((thread) => thread.projectId === "proj_app"),
              ...(kind === "empty"
                ? []
                : [
                    makeSidebarThread({
                      id: "thr_web_only",
                      projectId: "proj_web",
                      title: "Web only",
                      isHidden: kind === "hidden",
                      isPinned: kind === "pinned",
                      pinnedAt: kind === "pinned" ? 10 : null,
                    }),
                  ]),
            ],
          },
        },
      );
      await screen.findByText("Parent thread");
      expect(sectionHeaders()).toContain("App");
      expect(sectionHeaders().includes("Web")).toBe(showEmptyProjects);
    },
  );

  it("shows every non-personal project, including empty ones, when archived threads are included", async () => {
    setPreferencesMirrorStorageForTest(null);
    const archivedThreads = [
      makeSidebarThread({
        id: "thr_web_laptop",
        projectId: "proj_web",
        title: "Web archived on laptop",
        archivedAt: 1,
        host: { id: "host_laptop", name: "Laptop" },
      }),
      makeSidebarThread({
        id: "thr_web_desktop",
        projectId: "proj_web",
        title: "Web archived on desktop",
        archivedAt: 2,
        host: { id: "host_desktop", name: "Desktop" },
      }),
    ];
    renderList(
      {
        organizationMode: "project",
        showEmptyProjects: false,
        threadLifecycles: ["active", "archived"],
      },
      {
        sidebarThreads: {
          projects: [
            ...PROJECTS,
            makePluginProject({ id: "proj_ops", name: "Ops" }),
          ],
          sections: [],
          threads: [
            ...THREADS.filter((thread) => thread.projectId === "proj_app"),
            ...archivedThreads,
          ],
          experimental_archived: {
            status: "ready",
            hasNextPage: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            fetchNextPage: async () => {},
          },
        },
      },
    );
    await screen.findByText("Parent thread");
    expect(sectionHeaders()).toContain("App");
    expect(sectionHeaders()).toContain("Web");
    expect(sectionHeaders()).toContain("Ops");
    expect(screen.getByText("Pinned thread")).toBeTruthy();
    expect(screen.getByText("Child thread")).toBeTruthy();
    expect(screen.getByText("Web archived on laptop")).toBeTruthy();
    expect(screen.getByText("Web archived on desktop")).toBeTruthy();
    expect(threadIds()).toEqual(
      expect.arrayContaining([
        "thr_pinned",
        "thr_parent",
        "thr_child",
        "thr_web_laptop",
        "thr_web_desktop",
      ]),
    );
  });

  function renderHiddenProjectSidebar(
    threadLifecycles: Array<"active" | "archived">,
    organizationMode: "chronological" | "machine" | "project" = "project",
    extraThreads: Array<ReturnType<typeof makeSidebarThread>> = [],
  ) {
    const projects = [
      makePluginProject({
        id: PERSONAL_PROJECT_ID,
        name: "Personal",
        isPersonal: true,
      }),
      makePluginProject({ id: "proj_rube86yx27", name: "Rube" }),
      makePluginProject({ id: "proj_q7s2ujwn54", name: "Zettel" }),
      makePluginProject({ id: "proj_e94tt83dyr", name: "OpenClaw" }),
      makePluginProject({ id: "proj_gdrpqej348", name: "zvezda-nakazuyushchih" }),
      makePluginProject({ id: "proj_docs", name: "Docs" }),
      makePluginProject({ id: "proj_archive_bin", name: "ArchiveBin" }),
      makePluginProject({ id: "proj_pinned_only", name: "PinnedOnly" }),
      makePluginProject({
        id: "proj_b6eew8qpcc",
        name: "outlook-google-integration",
      }),
    ];
    const threads = [
      makeSidebarThread({
        id: "thr_rube_parent",
        projectId: "proj_rube86yx27",
        title: "Rube parent",
        createdAt: 40,
        updatedAt: 40,
        latestAttentionAt: 40,
      }),
      makeSidebarThread({
        id: "thr_xx3uyern8g",
        projectId: "proj_q7s2ujwn54",
        parentThreadId: "thr_rube_parent",
        title: "Moved child",
        createdAt: 39,
        updatedAt: 39,
        latestAttentionAt: 39,
      }),
      makeSidebarThread({
        id: "thr_zettel_a",
        projectId: "proj_q7s2ujwn54",
        title: "Zettel root A",
        isHidden: true,
        createdAt: 30,
        updatedAt: 30,
        latestAttentionAt: 30,
      }),
      makeSidebarThread({
        id: "thr_zettel_b",
        projectId: "proj_q7s2ujwn54",
        title: "Zettel root B",
        isHidden: true,
        createdAt: 29,
        updatedAt: 29,
        latestAttentionAt: 29,
      }),
      makeSidebarThread({
        id: "thr_openclaw_root",
        projectId: "proj_e94tt83dyr",
        title: "OpenClaw root",
        isHidden: true,
        createdAt: 28,
        updatedAt: 28,
        latestAttentionAt: 28,
      }),
      makeSidebarThread({
        id: "thr_openclaw_child",
        projectId: "proj_e94tt83dyr",
        parentThreadId: "thr_openclaw_root",
        title: "OpenClaw child",
        isHidden: true,
        createdAt: 27,
        updatedAt: 27,
        latestAttentionAt: 27,
      }),
      makeSidebarThread({
        id: "thr_zvezda_root",
        projectId: "proj_gdrpqej348",
        title: "Zvezda root",
        isHidden: true,
        createdAt: 26,
        updatedAt: 26,
        latestAttentionAt: 26,
      }),
      makeSidebarThread({
        id: "thr_zvezda_child",
        projectId: "proj_gdrpqej348",
        parentThreadId: "thr_zvezda_root",
        title: "Zvezda child",
        isHidden: true,
        createdAt: 25,
        updatedAt: 25,
        latestAttentionAt: 25,
      }),
      makeSidebarThread({
        id: "thr_zvezda_grandchild",
        projectId: "proj_gdrpqej348",
        parentThreadId: "thr_zvezda_child",
        title: "Zvezda grandchild",
        isHidden: true,
        createdAt: 24,
        updatedAt: 24,
        latestAttentionAt: 24,
      }),
      makeSidebarThread({
        id: "thr_docs_visible",
        projectId: "proj_docs",
        title: "Docs visible",
        createdAt: 20,
        updatedAt: 20,
        latestAttentionAt: 20,
      }),
      makeSidebarThread({
        id: "thr_docs_hidden",
        projectId: "proj_docs",
        title: "Docs hidden",
        isHidden: true,
        createdAt: 19,
        updatedAt: 19,
        latestAttentionAt: 19,
      }),
      makeSidebarThread({
        id: "thr_archive_visible",
        projectId: "proj_archive_bin",
        title: "Archive visible",
        archivedAt: 5,
        createdAt: 18,
        updatedAt: 18,
        latestAttentionAt: 18,
      }),
      makeSidebarThread({
        id: "thr_archive_hidden",
        projectId: "proj_archive_bin",
        title: "Archive hidden",
        isHidden: true,
        archivedAt: 6,
        createdAt: 17,
        updatedAt: 17,
        latestAttentionAt: 17,
      }),
      makeSidebarThread({
        id: "thr_docs_hidden_archived",
        projectId: "proj_docs",
        title: "Docs hidden archived",
        isHidden: true,
        archivedAt: 9,
        createdAt: 12,
        updatedAt: 12,
        latestAttentionAt: 12,
      }),
      makeSidebarThread({
        id: "thr_pinned_only",
        projectId: "proj_pinned_only",
        title: "Pinned only visible",
        isPinned: true,
        pinnedAt: 10,
        pinSortKey: "a",
        createdAt: 16,
        updatedAt: 16,
        latestAttentionAt: 16,
      }),
      makeSidebarThread({
        id: "thr_pinned_only_hidden",
        projectId: "proj_pinned_only",
        title: "Pinned only hidden",
        isHidden: true,
        createdAt: 15,
        updatedAt: 15,
        latestAttentionAt: 15,
      }),
      makeSidebarThread({
        id: "thr_personal_visible",
        projectId: PERSONAL_PROJECT_ID,
        title: "Personal visible",
        createdAt: 14,
        updatedAt: 14,
        latestAttentionAt: 14,
      }),
      makeSidebarThread({
        id: "thr_personal_hidden",
        projectId: PERSONAL_PROJECT_ID,
        title: "Personal hidden",
        isHidden: true,
        createdAt: 13,
        updatedAt: 13,
        latestAttentionAt: 13,
      }),
      makeSidebarThread({
        id: "thr_personal_hidden_archived",
        projectId: PERSONAL_PROJECT_ID,
        title: "Personal hidden archived",
        isHidden: true,
        archivedAt: 8,
        createdAt: 11,
        updatedAt: 11,
        latestAttentionAt: 11,
      }),
      ...extraThreads,
    ];
    const includeArchived = threadLifecycles.includes("archived");
    renderList(
      {
        organizationMode,
        showEmptyProjects: false,
        threadLifecycles,
      },
      {
        sidebarThreads: {
          projects,
          sections: [],
          threads: includeArchived
            ? threads
            : threads.filter((thread) => thread.archivedAt === null),
          experimental_archived: includeArchived
            ? {
                status: "ready",
                hasNextPage: false,
                isFetchingNextPage: false,
                isFetchNextPageError: false,
                fetchNextPage: async () => {},
              }
            : null,
        },
      },
    );
  }

  it("shows every project and hidden archived threads, and hides hidden active threads, when archived threads are included", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderHiddenProjectSidebar(["active", "archived"]);

    await screen.findByText("Rube parent");
    expect(sectionHeaders()).toEqual(
      expect.arrayContaining([
        "Rube",
        "Zettel",
        "OpenClaw",
        "zvezda-nakazuyushchih",
        "Docs",
        "ArchiveBin",
        "PinnedOnly",
        "outlook-google-integration",
        "Threads",
      ]),
    );

    expect(screen.queryByText("Zettel root A")).toBeNull();
    expect(screen.queryByText("Zettel root B")).toBeNull();
    expect(screen.queryByText("OpenClaw root")).toBeNull();
    expect(screen.queryByText("OpenClaw child")).toBeNull();
    expect(screen.queryByText("Zvezda root")).toBeNull();
    expect(screen.queryByText("Zvezda child")).toBeNull();
    expect(screen.queryByText("Zvezda grandchild")).toBeNull();
    expect(screen.queryByText("Docs hidden")).toBeNull();
    expect(screen.queryByText("Pinned only hidden")).toBeNull();
    expect(screen.queryByText("Personal hidden")).toBeNull();
    expect(projectGroup("Rube").contains(threadRow("thr_xx3uyern8g"))).toBe(
      true,
    );
    expect(projectGroup("Zettel").contains(threadRow("thr_xx3uyern8g"))).toBe(
      false,
    );
    expect(
      within(projectGroup("Rube")).getByRole("button", {
        name: "Collapse Rube parent threads",
      }),
    ).toBeTruthy();

    const docs = projectGroup("Docs");
    expect(within(docs).getByText("Docs visible")).toBeTruthy();
    expect(within(docs).getByText("Docs hidden archived")).toBeTruthy();
    const archiveBin = projectGroup("ArchiveBin");
    expect(within(archiveBin).getByText("Archive visible")).toBeTruthy();
    expect(within(archiveBin).getByText("Archive hidden")).toBeTruthy();
    const pinnedOnly = projectGroup("PinnedOnly");
    const pinned = projectGroup("Pinned");
    expect(within(pinned).getByText("Pinned only visible")).toBeTruthy();
    expect(pinned.contains(threadRow("thr_pinned_only"))).toBe(true);
    expect(pinnedOnly.contains(threadRow("thr_pinned_only"))).toBe(false);
    expect(within(pinnedOnly).queryByText("Pinned only hidden")).toBeNull();
    const personal = projectGroup("Threads");
    expect(within(personal).getByText("Personal visible")).toBeTruthy();
    expect(within(personal).getByText("Personal hidden archived")).toBeTruthy();
    expect(within(personal).queryByText("Personal hidden")).toBeNull();
  });

  it("hides empty and hidden-only projects, and every archived or hidden thread, while archived threads are excluded", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderHiddenProjectSidebar(["active"]);

    await screen.findByText("Rube parent");
    expect(sectionHeaders()).not.toContain("Zettel");
    expect(sectionHeaders()).not.toContain("OpenClaw");
    expect(sectionHeaders()).not.toContain("zvezda-nakazuyushchih");
    expect(sectionHeaders()).not.toContain("outlook-google-integration");
    expect(sectionHeaders()).not.toContain("PinnedOnly");
    expect(sectionHeaders()).not.toContain("ArchiveBin");
    expect(sectionHeaders()).toContain("Rube");
    expect(sectionHeaders()).toContain("Docs");
    expect(screen.queryByText("Zettel root A")).toBeNull();
    expect(screen.queryByText("OpenClaw child")).toBeNull();
    expect(screen.queryByText("Zvezda grandchild")).toBeNull();
    expect(screen.queryByText("Docs hidden")).toBeNull();
    expect(screen.queryByText("Docs hidden archived")).toBeNull();
    expect(screen.queryByText("Archive visible")).toBeNull();
    expect(screen.queryByText("Archive hidden")).toBeNull();
    expect(screen.queryByText("Pinned only hidden")).toBeNull();
    expect(screen.queryByText("Personal hidden")).toBeNull();
    expect(screen.queryByText("Personal hidden archived")).toBeNull();
    expect(screen.getByText("Docs visible")).toBeTruthy();
    expect(screen.getByText("Personal visible")).toBeTruthy();
    expect(projectGroup("Rube").contains(threadRow("thr_xx3uyern8g"))).toBe(
      true,
    );
  });

  it.each(["chronological", "machine"] as const)(
    "shows hidden archived threads and hides hidden active threads in %s mode when archived threads are included",
    async (organizationMode) => {
      setPreferencesMirrorStorageForTest(null);
      renderHiddenProjectSidebar(["active", "archived"], organizationMode);

      await screen.findByText("Docs visible");
      expect(screen.queryByText("Docs hidden")).toBeNull();
      expect(screen.getByText("Docs hidden archived")).toBeTruthy();
      expect(screen.getByText("Archive hidden")).toBeTruthy();
      expect(screen.getByText("Personal visible")).toBeTruthy();
      expect(screen.queryByText("Personal hidden")).toBeNull();
      expect(screen.getByText("Personal hidden archived")).toBeTruthy();
      expect(screen.queryByText("Pinned only hidden")).toBeNull();
      expect(screen.queryByText("OpenClaw child")).toBeNull();
      expect(screen.queryByText("Zvezda grandchild")).toBeNull();
      if (organizationMode === "machine") {
        const noMachine = screen
          .getByTitle("No machine")
          .closest("[data-sidebar-sticky-group]");
        expect(noMachine).not.toBeNull();
        expect(
          within(noMachine as HTMLElement).queryByText("Docs hidden"),
        ).toBeNull();
        expect(
          within(noMachine as HTMLElement).getByText("Docs hidden archived"),
        ).toBeTruthy();
        expect(
          within(noMachine as HTMLElement).queryByText("OpenClaw child"),
        ).toBeNull();
      }
    },
  );

  it.each(["chronological", "machine"] as const)(
    "hides archived and hidden threads in %s mode when archived threads are excluded",
    async (organizationMode) => {
      setPreferencesMirrorStorageForTest(null);
      renderHiddenProjectSidebar(["active"], organizationMode);

      await screen.findByText("Docs visible");
      expect(screen.queryByText("Docs hidden")).toBeNull();
      expect(screen.queryByText("Docs hidden archived")).toBeNull();
      expect(screen.queryByText("Archive visible")).toBeNull();
      expect(screen.queryByText("Archive hidden")).toBeNull();
      expect(screen.queryByText("Personal hidden")).toBeNull();
      expect(screen.queryByText("Personal hidden archived")).toBeNull();
      expect(screen.queryByText("Pinned only hidden")).toBeNull();
      expect(screen.queryByText("OpenClaw child")).toBeNull();
      expect(screen.queryByText("Zettel root A")).toBeNull();
      expect(screen.getByText("Personal visible")).toBeTruthy();
      expect(screen.getByText("Pinned only visible")).toBeTruthy();
    },
  );

  function pinnedNestThreads() {
    return [
      makeSidebarThread({
        id: "thr_pinned_parent",
        projectId: "proj_docs",
        title: "Pinned parent",
        pinnedAt: 30,
        pinSortKey: "0",
        createdAt: 50,
        updatedAt: 50,
        latestAttentionAt: 50,
      }),
      makeSidebarThread({
        id: "thr_pinned_hidden_active",
        projectId: "proj_docs",
        title: "Pinned hidden active",
        isHidden: true,
        pinnedAt: 15,
        pinSortKey: "m",
        createdAt: 47,
        updatedAt: 47,
        latestAttentionAt: 47,
      }),
      makeSidebarThread({
        id: "thr_pinned_hidden_child",
        projectId: "proj_docs",
        parentThreadId: "thr_pinned_parent",
        title: "Pinned hidden child",
        isHidden: true,
        archivedAt: 11,
        createdAt: 49,
        updatedAt: 49,
        latestAttentionAt: 49,
      }),
      makeSidebarThread({
        id: "thr_pinned_hidden_root",
        projectId: "proj_docs",
        title: "Pinned hidden root",
        isHidden: true,
        archivedAt: 12,
        pinnedAt: 20,
        pinSortKey: "z",
        createdAt: 48,
        updatedAt: 48,
        latestAttentionAt: 48,
      }),
    ];
  }

  it("nests hidden archived pinned threads and hides hidden active pinned threads when archived threads are included", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderHiddenProjectSidebar(
      ["active", "archived"],
      "project",
      pinnedNestThreads(),
    );

    await screen.findByText("Pinned parent");
    const pinned = projectGroup("Pinned");
    expect(within(pinned).getByText("Pinned parent")).toBeTruthy();
    expect(within(pinned).queryByText("Pinned hidden active")).toBeNull();
    expect(within(pinned).getByText("Pinned hidden child")).toBeTruthy();
    expect(within(pinned).getByText("Pinned hidden root")).toBeTruthy();
    expect(
      within(pinned).getByRole("button", {
        name: "Collapse Pinned parent threads",
      }),
    ).toBeTruthy();
    expect(pinned.contains(threadRow("thr_pinned_hidden_child"))).toBe(true);
    expect(pinned.contains(threadRow("thr_pinned_hidden_root"))).toBe(true);
    const docs = projectGroup("Docs");
    expect(docs.contains(threadRow("thr_pinned_hidden_child"))).toBe(false);
    expect(docs.contains(threadRow("thr_pinned_hidden_root"))).toBe(false);
  });

  it("excludes hidden pinned threads when archived threads are excluded", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderHiddenProjectSidebar(["active"], "project", pinnedNestThreads());

    await screen.findByText("Pinned parent");
    const pinned = projectGroup("Pinned");
    expect(within(pinned).getByText("Pinned parent")).toBeTruthy();
    expect(within(pinned).queryByText("Pinned hidden active")).toBeNull();
    expect(within(pinned).queryByText("Pinned hidden child")).toBeNull();
    expect(within(pinned).queryByText("Pinned hidden root")).toBeNull();
    expect(screen.queryByText("Pinned hidden active")).toBeNull();
    expect(screen.queryByText("Pinned hidden child")).toBeNull();
    expect(screen.queryByText("Pinned hidden root")).toBeNull();
    expect(
      within(pinned).queryByRole("button", {
        name: "Collapse Pinned parent threads",
      }),
    ).toBeNull();
  });

  it("shows the navigation skeleton until preferences load", () => {
    setPreferencesMirrorStorageForTest(null);
    renderSlot(registration, props(), {
      sidebarThreads: {
        projects: PROJECTS,
        sections: SECTIONS,
        threads: THREADS,
      },
      rpc: { listPreferences: () => new Promise(() => undefined) },
    });
    expect(screen.getByLabelText("Loading sidebar navigation")).not.toBeNull();
    expect(threadIds()).toEqual([]);
  });

  it("renders pinned, custom sections, and loose threads in chronological mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    const { rpcCalls } = renderList({ organizationMode: "chronological" });

    await screen.findByText("Pinned thread");
    expect(rpcCalls.map((call) => call.method)).toEqual(["listPreferences"]);
    expect(sectionHeaders()).toEqual(["Pinned", "Later", "Review", "Threads"]);
    expect(threadIds()).toEqual([
      "thr_pinned",
      "thr_later",
      "thr_parent",
      "thr_child",
      "thr_personal",
    ]);
    expect(
      screen.getByRole("button", { name: "Collapse Parent thread threads" }),
    ).not.toBeNull();
  });

  it("groups pinned worktree roots when environment grouping is enabled", async () => {
    setPreferencesMirrorStorageForTest(null);
    const environment = {
      id: "env_review",
      name: "Reviewer worktree group",
      branchName: "review",
      path: null,
      providerId: null,
      isWorktree: true,
      workspaceDisplayKind: "managed-worktree" as const,
    };
    const pinnedWorktreeThreads = [
      makeSidebarThread({
        id: "thr_worktree_a",
        projectId: "proj_app",
        title: "Worktree root A",
        pinnedAt: 20,
        pinSortKey: "a",
        environment,
      }),
      makeSidebarThread({
        id: "thr_worktree_b",
        projectId: "proj_app",
        title: "Worktree root B",
        pinnedAt: 19,
        pinSortKey: "b",
        environment,
      }),
    ];
    renderList(
      {
        organizationMode: "chronological",
        environmentGrouping: true,
      },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: SECTIONS,
          threads: [...THREADS, ...pinnedWorktreeThreads],
        },
      },
    );

    const environmentGroup = (
      await screen.findByText("Reviewer worktree group")
    ).closest("[data-sidebar-sticky-group]");
    expect(environmentGroup).not.toBeNull();
    expect(
      within(environmentGroup as HTMLElement).getByText("Worktree root A"),
    ).not.toBeNull();
    expect(
      within(environmentGroup as HTMLElement).getByText("Worktree root B"),
    ).not.toBeNull();
  });

  it("groups threads by machine in machine mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList({ organizationMode: "machine" });

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual(["Pinned", "Laptop", "No machine"]);
    const laptop = screen
      .getByTitle("Laptop")
      .closest("[data-sidebar-sticky-group]");
    expect(laptop).not.toBeNull();
    expect(
      within(laptop as HTMLElement).getByText("Later thread"),
    ).not.toBeNull();
    const noMachine = screen
      .getByTitle("No machine")
      .closest("[data-sidebar-sticky-group]");
    expect(
      within(noMachine as HTMLElement).getByText("Personal thread"),
    ).not.toBeNull();
  });

  it("opens the composer on the machine named by its section", async () => {
    setPreferencesMirrorStorageForTest(null);
    const { inspection } = renderList({ organizationMode: "machine" });

    fireEvent.click(
      await screen.findByRole("button", { name: "New thread in Laptop" }),
    );

    expect(inspection.navigateCalls).toContainEqual({
      method: "toCompose",
      options: {
        projectId: PERSONAL_PROJECT_ID,
        hostId: "host_laptop",
        placement: { sectionId: null, pinned: false },
        focusPrompt: true,
      },
    });
  });

  it("shows a machine section before it has any threads", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList(
      { organizationMode: "machine" },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: SECTIONS,
          threads: THREADS,
          experimental_hosts: [
            { id: "host_laptop", name: "Laptop" },
            { id: "host_empty", name: "Studio Mac" },
          ],
        },
      },
    );

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual([
      "Pinned",
      "Laptop",
      "Studio Mac",
      "No machine",
    ]);
  });

  it("groups threads by project in project mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList({ organizationMode: "project" });

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual(["Pinned", "App", "Web", "Threads"]);
    const appGroup = screen
      .getByTitle("App")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(appGroup).getByText("Parent thread")).not.toBeNull();
    expect(within(appGroup).getByText("Child thread")).not.toBeNull();
    const webGroup = screen
      .getByTitle("Web")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(webGroup).getByText("Later thread")).not.toBeNull();
    const threadsGroup = screen
      .getByTitle("Threads")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(threadsGroup).getByText("Personal thread")).not.toBeNull();
  });

  it("keys its slot and preferences mirror by its own plugin id", async () => {
    window.localStorage.clear();
    expect(registration.id).toBe("thread-list");
    renderList({ organizationMode: "machine" }, { pluginId: "thread-list" });

    await screen.findByText("Pinned thread");
    expect(
      JSON.parse(
        window.localStorage.getItem("bb.thread-list.preferences.v1") ?? "{}",
      ).organizationMode,
    ).toBe("machine");
    window.localStorage.clear();
  });

  it.each([true, false])(
    "renders personal rows once with standard projects: %s",
    async (includeStandardProjects) => {
      setPreferencesMirrorStorageForTest(null);
      renderList(
        { organizationMode: "project" },
        {
          sidebarThreads: {
            projects: includeStandardProjects
              ? PROJECTS
              : PROJECTS.filter((project) => project.isPersonal),
            sections: [],
            threads: THREADS.filter(
              (thread) => thread.projectId === PERSONAL_PROJECT_ID,
            ),
          },
        },
      );

      await screen.findByTitle("Threads");
      expect(threadIds()).toEqual(["thr_personal"]);
      expect(sectionHeaders()).toEqual(
        includeStandardProjects ? ["App", "Web", "Threads"] : ["Threads"],
      );
    },
  );

  it("calls onNavigate when a thread row is opened", async () => {
    setPreferencesMirrorStorageForTest(null);
    const listProps = props();
    renderSlot(registration, listProps, {
      sidebarThreads: {
        projects: PROJECTS,
        sections: SECTIONS,
        threads: THREADS,
      },
      rpc: {
        listPreferences: () => ({
          preferences: {
            ...defaultPreferences(),
            organizationMode: "chronological",
          },
        }),
      },
    });
    const link = await screen.findByRole("link", {
      name: "Open Personal thread",
    });
    link.click();
    await waitFor(() => expect(listProps.onNavigate).toHaveBeenCalledOnce());
  });

  function rowPadding(id: string): number {
    const row = threadRow(id).closest("[data-sidebar-rename-row]");
    if (!(row instanceof HTMLElement)) {
      throw new Error(`Missing row for ${id}`);
    }
    return Number.parseFloat(row.style.paddingLeft || "0");
  }

  function expectNestedUnder(childId: string, parentId: string) {
    const parentRow = threadRow(parentId).closest("[data-sidebar-rename-row]");
    expect(parentRow?.querySelector("[aria-expanded='true']")).not.toBeNull();
    expect(rowPadding(childId)).toBeGreaterThan(rowPadding(parentId));
    expect(
      threadRow(parentId)
        .closest("[data-sidebar-sticky-group]")
        ?.contains(threadRow(childId)),
    ).toBe(true);
  }

  function anchorThreads(projectId: string, parentId: string, childId: string) {
    return [
      makeSidebarThread({
        id: parentId,
        projectId,
        title:
          projectId === PERSONAL_PROJECT_ID
            ? "Personal hidden parent"
            : "Finalize tasks and close threads",
        isHidden: true,
        createdAt: 30,
        updatedAt: 30,
        latestAttentionAt: 30,
        host: { id: "host_laptop", name: "Laptop" },
      }),
      makeSidebarThread({
        id: childId,
        projectId,
        title:
          projectId === PERSONAL_PROJECT_ID
            ? "Personal archived child"
            : "RDEMO-6 work · HTML pitch deck",
        parentThreadId: parentId,
        isHidden: true,
        archivedAt: 4,
        createdAt: 20,
        updatedAt: 20,
        latestAttentionAt: 20,
        host: { id: "host_desktop", name: "Desktop" },
      }),
      makeSidebarThread({
        id: `${projectId}_unrelated`,
        projectId,
        title: "Unrelated hidden",
        isHidden: true,
        createdAt: 10,
        updatedAt: 10,
        latestAttentionAt: 10,
      }),
    ];
  }

  it.each(["project", "chronological", "machine"] as const)(
    "nests an archived hidden child under its hidden parent in %s mode",
    async (organizationMode) => {
      setPreferencesMirrorStorageForTest(null);
      const projectThreads = anchorThreads(
        "proj_app",
        "thr_24iukyzeih",
        "thr_uicuu8us3c",
      );
      const personalThreads = anchorThreads(
        PERSONAL_PROJECT_ID,
        "thr_personal_parent",
        "thr_personal_child",
      );
      renderList(
        {
          organizationMode,
          showEmptyProjects: false,
          threadLifecycles: ["archived"],
        },
        {
          sidebarThreads: {
            projects: PROJECTS,
            sections: [],
            threads: [...projectThreads, ...personalThreads],
            experimental_archived: {
              status: "ready",
              hasNextPage: false,
              isFetchingNextPage: false,
              isFetchNextPageError: false,
              fetchNextPage: async () => {},
            },
          },
        },
      );

      await screen.findByText("Finalize tasks and close threads");
      expectNestedUnder("thr_uicuu8us3c", "thr_24iukyzeih");
      expectNestedUnder("thr_personal_child", "thr_personal_parent");
      expect(screen.queryByText("Unrelated hidden")).toBeNull();
      if (organizationMode === "project") {
        expect(
          projectGroup("App").contains(threadRow("thr_uicuu8us3c")),
        ).toBe(true);
        expect(
          projectGroup("Threads").contains(threadRow("thr_personal_child")),
        ).toBe(true);
      }
      if (organizationMode === "machine") {
        const laptop = screen
          .getByTitle("Laptop")
          .closest("[data-sidebar-sticky-group]");
        expect(laptop).not.toBeNull();
        expect(
          (laptop as HTMLElement).contains(threadRow("thr_uicuu8us3c")),
        ).toBe(true);
        expect(
          (laptop as HTMLElement).contains(threadRow("thr_personal_child")),
        ).toBe(true);
      }
    },
  );

  it.each(["project", "chronological", "machine"] as const)(
    "hides an out-of-lifecycle parent when its only in-filter child is pinned in %s mode",
    async (organizationMode) => {
      setPreferencesMirrorStorageForTest(null);
      const archivedParent = makeSidebarThread({
        id: "thr_archived_parent",
        projectId: "proj_app",
        title: "Archived anchor parent",
        archivedAt: 4,
        createdAt: 30,
        updatedAt: 30,
        latestAttentionAt: 30,
      });
      const pinnedActiveChild = makeSidebarThread({
        id: "thr_pinned_active_child",
        projectId: "proj_app",
        title: "Pinned active child",
        parentThreadId: archivedParent.id,
        pinnedAt: 10,
        createdAt: 20,
        updatedAt: 20,
        latestAttentionAt: 20,
      });
      renderList(
        { organizationMode, threadLifecycles: ["active"] },
        {
          sidebarThreads: {
            projects: PROJECTS,
            sections: [],
            threads: [archivedParent, pinnedActiveChild],
          },
        },
      );
      await screen.findByText("Pinned active child");
      expect(screen.queryByText("Archived anchor parent")).toBeNull();

      cleanup();
      const activeParent = makeSidebarThread({
        id: "thr_active_parent",
        projectId: "proj_app",
        title: "Active anchor parent",
        createdAt: 30,
        updatedAt: 30,
        latestAttentionAt: 30,
      });
      const pinnedArchivedChild = makeSidebarThread({
        id: "thr_pinned_archived_child",
        projectId: "proj_app",
        title: "Pinned archived child",
        parentThreadId: activeParent.id,
        pinnedAt: 11,
        isHidden: true,
        archivedAt: 5,
        createdAt: 20,
        updatedAt: 20,
        latestAttentionAt: 20,
      });
      renderList(
        { organizationMode, threadLifecycles: ["archived"] },
        {
          sidebarThreads: {
            projects: PROJECTS,
            sections: [],
            threads: [activeParent, pinnedArchivedChild],
            experimental_archived: {
              status: "ready",
              hasNextPage: false,
              isFetchingNextPage: false,
              isFetchNextPageError: false,
              fetchNextPage: async () => {},
            },
          },
        },
      );
      await screen.findByText("Pinned archived child");
      expect(screen.queryByText("Active anchor parent")).toBeNull();
    },
  );

  it("removes an archived child and its empty anchor parent from the active list", async () => {
    setPreferencesMirrorStorageForTest(null);
    const parent = makeSidebarThread({
      id: "thr_anchor_parent",
      projectId: "proj_app",
      title: "Anchor parent",
      isHidden: true,
      createdAt: 30,
      updatedAt: 30,
      latestAttentionAt: 30,
    });
    const child = makeSidebarThread({
      id: "thr_active_child",
      projectId: "proj_app",
      title: "Active child",
      parentThreadId: parent.id,
      createdAt: 20,
      updatedAt: 20,
      latestAttentionAt: 20,
    });
    const kept = makeSidebarThread({
      id: "thr_kept",
      projectId: "proj_app",
      title: "Kept visible",
      createdAt: 10,
      updatedAt: 10,
      latestAttentionAt: 10,
    });
    renderList(
      { organizationMode: "project", threadLifecycles: ["active"] },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: [],
          threads: [parent, child, kept],
        },
      },
    );
    await screen.findByText("Active child");
    expectNestedUnder(child.id, parent.id);

    cleanup();
    renderList(
      { organizationMode: "project", threadLifecycles: ["active"] },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: [],
          threads: [parent, kept],
        },
      },
    );
    await screen.findByText("Kept visible");
    expect(screen.queryByText("Active child")).toBeNull();
    expect(screen.queryByText("Anchor parent")).toBeNull();
  });
});
