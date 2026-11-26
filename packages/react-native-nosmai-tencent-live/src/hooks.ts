import { useSyncExternalStore } from 'react';

import type { Notifier } from './notifier';

const noop = () => () => {};

/**
 * Re-renders the component whenever a broadcaster or viewer changes, and returns it so its getters
 * (`state`, `stats`, `warning`, ...) can be read during render.
 *
 * ```tsx
 * const live = useNosmaiLive(broadcaster);   // null is fine before the client exists
 * live?.state
 * ```
 */
export function useNosmaiLive<T extends Notifier>(client: T | null | undefined): T | null {
  useSyncExternalStore(
    client ? listener => client.addListener(listener) : noop,
    () => client?.version ?? 0,
  );
  return client ?? null;
}
