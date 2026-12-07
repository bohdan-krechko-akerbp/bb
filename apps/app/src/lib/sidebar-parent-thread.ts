import type { ThreadListEntry } from "@bb/domain";

export function getSidebarParentThreadId(
  thread: Pick<
    ThreadListEntry,
    "parentThreadId" | "originKind" | "sourceThreadId"
  >,
): string | null {
  return (
    thread.parentThreadId ??
    (thread.originKind === "fork" ? thread.sourceThreadId : null)
  );
}
