import {
  InMemoryServerEventBus,
  type ServerEvent,
  type ServerEventBus,
} from "@modelcontextprotocol/server";

import logger from "@/utils/logger";

/**
 * Tells the clients that asked for it (`subscriptions/listen`, protocol
 * 2026-07-28) that what a namespace offers changed. Those clients keep the
 * lists they received for a while.
 */
const buses = new Map<string, ServerEventBus>();

export function listChangesOf(namespaceUuid: string): ServerEventBus {
  let bus = buses.get(namespaceUuid);
  if (!bus) {
    bus = new InMemoryServerEventBus((error) =>
      logger.debug("Could not announce a list change:", error),
    );
    buses.set(namespaceUuid, bus);
  }
  return bus;
}

const LIST_CHANGES: ServerEvent[] = [
  { kind: "tools_list_changed" },
  { kind: "prompts_list_changed" },
  { kind: "resources_list_changed" },
];

/** The lists of a namespace changed; of all of them without argument. */
export function publishListChanges(namespaceUuid?: string): void {
  for (const [uuid, bus] of buses) {
    if (namespaceUuid !== undefined && uuid !== namespaceUuid) continue;
    LIST_CHANGES.forEach((event) => bus.publish(event));
  }
}
