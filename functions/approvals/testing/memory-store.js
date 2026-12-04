/* eslint-disable require-jsdoc, max-len */
// Optimistic serializable test store. Retries concurrent reads and rejects reads
// after writes, mirroring the Firestore transaction requirements used here.
export function memoryStore() {
  const data = new Map();
  let epoch = 0;
  let retries = 0;
  const clone = (value) => value === undefined ? undefined : structuredClone(value);
  function snapshot(path, map) {
    return {id: path.split("/").at(-1), ref: ref(path), exists: map.has(path), data: () => clone(map.get(path))};
  }
  function ref(path) {
    return {path, id: path.split("/").at(-1), collection: (name) => query(`${path}/${name}`), get: async () => snapshot(path, data), delete: async () => {
      data.delete(path); epoch++;
    }, update: async (value) => {
      if (!data.has(path)) throw new Error("Missing document"); data.set(path, {...data.get(path), ...clone(value)}); epoch++;
    }, set: async (value, options) => {
      data.set(path, options?.merge ? {...data.get(path), ...clone(value)} : clone(value)); epoch++;
    }};
  }
  function query(path, filters = [], max = Infinity, sort = null) {
    return {path, _query: true, filters, max, sort, doc: (id) => ref(`${path}/${id}`), where: (field, op, value) => query(path, [...filters, {field, op, value}], max, sort), limit: (count) => query(path, filters, count, sort), orderBy: (field, direction) => query(path, filters, max, {field, direction}), get: async () => read(query(path, filters, max, sort), data)};
  }
  function read(target, map) {
    if (!target._query) return snapshot(target.path, map);
    let docs = [...map.keys()].filter((path) => path.startsWith(`${target.path}/`) && path.split("/").length === target.path.split("/").length + 1).map((path) => snapshot(path, map));
    docs = docs.filter((doc) => target.filters.every(({field, op, value}) => {
      const actual = doc.data()[field];
      if (op === "array-contains") return actual?.includes(value);
      if (op === ">") return actual != null && actual > value;
      if (op === ">=") return actual != null && actual >= value;
      if (op === "<") return actual != null && actual < value;
      if (op === "<=") return actual != null && actual <= value;
      return actual === value;
    }));
    if (target.sort) docs.sort((a, b) => (a.data()[target.sort.field] < b.data()[target.sort.field] ? -1 : 1) * (target.sort.direction === "desc" ? -1 : 1));
    const selected = docs.slice(0, target.max);
    return {docs: selected, size: selected.length, empty: !selected.length};
  }
  return {
    data, get retries() {
      return retries;
    }, doc: ref, collection: query,
    batch() {
      const deletes = [];
      return {delete: (target) => deletes.push(target.path), commit: async () => {
        deletes.forEach((path) => data.delete(path)); epoch++;
      }};
    },
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const start = epoch;
        const view = new Map([...data].map(([k, v]) => [k, clone(v)]));
        const writes = [];
        const tx = {get: async (target) => {
          if (writes.length) throw new Error("Read after write"); return read(target, view);
        }, update: (target, value) => {
          if (!view.has(target.path)) throw new Error("Missing document"); writes.push({target, value: clone(value), options: {merge: true}});
        }, set: (target, value, options) => writes.push({target, value: clone(value), options})};
        const result = await fn(tx);
        if (epoch !== start) {
          retries++; continue;
        }
        for (const {target, value, options} of writes) data.set(target.path, options?.merge ? {...data.get(target.path), ...value} : value);
        if (writes.length) epoch++;
        return result;
      }
      throw new Error("Transaction retry exhaustion");
    },
  };
}
