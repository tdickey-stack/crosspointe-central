// A session has one writer. Drafts are immutable, so the saved snapshot can
// also be recognized when Undo restores it before the debounce expires.
export function createDraftSaver({ saved, revision, write, onSaved, onError, onSaving, delay = 700 }) {
  let latest = saved;
  let timer;
  let pending;
  let failed = false;
  let cancelled = false;

  async function drain() {
    // Read latest again after each response, including an Undo during a write.
    while (!cancelled && latest !== saved) {
      const snapshot = latest;
      onSaving();
      try {
        const record = await write(snapshot, revision);
        if (cancelled) return false;
        revision = record.revision;
        saved = snapshot;
        onSaved(record, snapshot);
      } catch (error) {
        if (!cancelled) {
          failed = true;
          onError(error);
        }
        return false;
      }
    }
    return !cancelled;
  }

  function pause() {
    clearTimeout(timer);
    timer = undefined;
  }

  function flush() {
    pause();
    if (pending) return pending;
    if (cancelled) return Promise.resolve(false);
    failed = false;
    if (latest === saved) return Promise.resolve(true);
    pending = drain().finally(() => {
      pending = null;
    });
    return pending;
  }

  return {
    schedule(draft, { automatic = true } = {}) {
      latest = draft;
      pause();
      if (automatic && !cancelled && !failed && !pending && latest !== saved)
        timer = setTimeout(flush, delay);
    },
    flush,
    flushIfScheduled() {
      if (timer !== undefined) return flush();
    },
    pause,
    cancel() {
      cancelled = true;
      pause();
    },
  };
}
