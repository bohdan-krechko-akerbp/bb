import type { SidebarThread } from "./sidebar-thread.js";

interface MachineHost {
  id: string;
  name: string;
}

export const NO_MACHINE_GROUP_KEY = "no-machine";

interface MachineThreadGroup {
  key: string;
  label: string;
  threads: SidebarThread[];
}

function createSidebarMachineKeyResolver(
  threadById: ReadonlyMap<string, SidebarThread>,
): (thread: SidebarThread) => string {
  const machineKeyByThreadId = new Map<string, string>();
  return (thread) => {
    const cached = machineKeyByThreadId.get(thread.id);
    if (cached !== undefined) return cached;
    const chain: SidebarThread[] = [thread];
    const visitedThreadIds = new Set<string>([thread.id]);
    let current = thread;
    let resolved: string | undefined;
    while (current.parentThreadId !== null) {
      const parent = threadById.get(current.parentThreadId);
      if (parent === undefined || visitedThreadIds.has(parent.id)) break;
      const parentResolved = machineKeyByThreadId.get(parent.id);
      if (parentResolved !== undefined) {
        resolved = parentResolved;
        break;
      }
      visitedThreadIds.add(parent.id);
      chain.push(parent);
      current = parent;
    }
    const machineKey = resolved ?? current.host?.id ?? NO_MACHINE_GROUP_KEY;
    for (const member of chain) {
      machineKeyByThreadId.set(member.id, machineKey);
    }
    return machineKey;
  };
}

export function resolveSidebarMachineKey(
  thread: SidebarThread,
  threadById: ReadonlyMap<string, SidebarThread>,
): string {
  return createSidebarMachineKeyResolver(threadById)(thread);
}

export function buildMachineThreadGroups(
  threads: readonly SidebarThread[],
  hosts: readonly MachineHost[],
): MachineThreadGroup[] {
  const threadById = new Map(threads.map((thread) => [thread.id, thread]));
  const resolveMachineKey = createSidebarMachineKeyResolver(threadById);
  const threadsByKey = new Map<string, SidebarThread[]>();
  for (const thread of threads) {
    const key = resolveMachineKey(thread);
    const existing = threadsByKey.get(key);
    if (existing) {
      existing.push(thread);
    } else {
      threadsByKey.set(key, [thread]);
    }
  }

  const groups: MachineThreadGroup[] = [];
  for (const host of hosts) {
    const hostThreads = threadsByKey.get(host.id) ?? [];
    threadsByKey.delete(host.id);
    groups.push({ key: host.id, label: host.name, threads: hostThreads });
  }

  const noMachineThreads = threadsByKey.get(NO_MACHINE_GROUP_KEY);
  threadsByKey.delete(NO_MACHINE_GROUP_KEY);

  const unknownHostIds = Array.from(threadsByKey.keys()).sort((left, right) =>
    left.localeCompare(right),
  );
  for (const hostId of unknownHostIds) {
    groups.push({
      key: hostId,
      label: "Unknown machine",
      threads: threadsByKey.get(hostId) ?? [],
    });
  }

  if (noMachineThreads) {
    groups.push({
      key: NO_MACHINE_GROUP_KEY,
      label: "No machine",
      threads: noMachineThreads,
    });
  }

  return groups;
}
