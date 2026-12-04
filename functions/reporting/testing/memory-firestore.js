/* eslint-disable require-jsdoc */

import {memoryStore} from "../../approvals/testing/memory-store.js";

export function MemoryReportingFirestore(initial = {}) {
  const base = memoryStore();
  for (const [path, value] of Object.entries(initial)) {
    base.data.set(path, structuredClone(value));
  }

  return {
    ...base,
    records: base.data,
    get retries() {
      return base.retries;
    },
    runTransaction(callback) {
      return base.runTransaction((transaction) => {
        const occupied = new Set(base.data.keys());
        return callback({
          ...transaction,
          getAll: (...refs) => Promise.all(refs.map(transaction.get)),
          create(ref, value) {
            if (occupied.has(ref.path)) throw new Error("Document exists");
            occupied.add(ref.path);
            transaction.set(ref, value);
          },
        });
      });
    },
  };
}
