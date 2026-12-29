import { toast } from '@openhiggsfield/ui';
import { useCallback, useEffect, useRef } from 'react';
import { newerDraft, type SharedDraft } from './shared-draft.ts';

/** Keeps an open editor and other tabs on one draft. `show` puts another tab's copy on screen and may return
 * the object it showed instead. `ready` says no while slow work still holds the copy it started from. */
export function useSharedSave<T extends object>(shared: SharedDraft<T>, show: (value: T) => T | void, ready: () => boolean) {
  const latest = useRef({ show, ready });
  latest.current = { show, ready };
  // A copy that came from another tab is already saved. Writing it back would only echo it.
  const received = useRef(new WeakSet<T>());
  useEffect(() => shared.follow(value => { received.current.add(latest.current.show(value) ?? value); },
    () => latest.current.ready()), [shared]);
  return useCallback(async (value: T) => {
    if (received.current.has(value)) return;
    if (!await shared.save(value)) toast(newerDraft, { bad: true });
  }, [shared]);
}
