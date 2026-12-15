const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");

const SECRET = "test-only-secret-that-is-long-enough-for-hmac";
const OWNER = "64b64b64b64b64b64b64b641";
const OTHER = "64b64b64b64b64b64b64b642";
const ID = "64b64b64b64b64b64b64b643";
const CONTENT = { question: "Q", observation: "O", application: "A", prayer: "P" };
process.env.JWT_SECRET = SECRET;

async function withServer(callback) {
  const app = createApp({
    config: { jsonBodyLimit: "16kb", bodyLimit: "16kb" },
    env: { JWT_SECRET: SECRET },
  });
  const server = app.listen(0);
  await once(server, "listening");
  try {
    await callback("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function headers() {
  return {
    authorization: "Bearer " + jwt.sign(
      { userId: OWNER, role: "user", tokenVersion: 0 },
      SECRET,
      { expiresIn: "5m" }
    ),
    "content-type": "application/json",
  };
}

function copyEntry(entry, state) {
  if (!entry) return null;
  const copy = { ...entry, content: { ...entry.content }, tags: [...entry.tags] };
  // Simulates the old route's unconditional document save for regression checks.
  copy.save = async () => {
    state.legacySaves += 1;
    state.entry = { ...copy, save: undefined };
  };
  return copy;
}

function makeState(overrides = {}) {
  return {
    entry: {
      _id: ID, userId: OWNER, title: "current", scriptureRef: "John 1",
      content: { ...CONTENT }, tags: ["x"], version: 1, deleted: false,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-02T00:00:00Z"), ...overrides,
    },
    history: [], legacySaves: 0, casFilters: [], casCount: 0, snapshotWrites: [],
  };
}

function readBarrier(count) {
  let arrivals = 0;
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 1500); });
  return {
    async wait() {
      arrivals += 1;
      if (arrivals >= count) release();
      await Promise.race([ready, timeout]);
      clearTimeout(timer);
    },
  };
}

function installModels(t, state, options = {}) {
  let initialReads = 0;
  t.mock.method(User, "findById", async () => ({ _id: OWNER, tokenVersion: 0 }));
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalEntry, "find", async (filter) => {
    const entry = state.entry;
    return entry && String(entry.userId) === String(filter.userId) ? [entry] : [];
  });
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    const entry = state.entry;
    const matches = entry && String(filter._id) === entry._id &&
      String(filter.userId) === entry.userId &&
      (filter.deleted === undefined || filter.deleted === entry.deleted);
    if (!matches) return null;
    const detached = copyEntry(entry, state);
    if (options.barrier && initialReads < 2) {
      initialReads += 1;
      await options.barrier.wait();
    }
    return detached;
  });
  t.mock.method(JournalEntry, "findOneAndUpdate", async (filter, update, config) => {
    state.casCount += 1;
    state.casFilters.push({ filter, update, options: config });
    if (options.beforeCas) await options.beforeCas(filter, update, state);
    if (options.storageFailure) throw new Error("sensitive storage detail");
    const current = state.entry;
    const matches = current && current._id === filter._id &&
      current.userId === filter.userId && current.version === filter.version &&
      current.deleted === filter.deleted;
    if (!matches) return null;
    state.entry = {
      ...current, ...update.$set, content: { ...update.$set.content },
      tags: [...update.$set.tags], updatedAt: new Date(),
    };
    return copyEntry(state.entry, state);
  });
  t.mock.method(JournalVersion, "updateOne", async (filter, update, config) => {
    state.snapshotWrites.push({ filter, update, options: config });
    if (options.snapshotFailure) throw new Error("sensitive snapshot detail");
    if (options.expectedDuplicate) {
      const error = new Error("duplicate");
      error.code = 11000;
      error.keyPattern = { journalId: 1, version: 1 };
      error.keyValue = {
        journalId: ID,
        version: filter.version + (options.unrelatedDuplicate ? 1 : 0),
      };
      throw error;
    }
    if (!state.history.some((row) => row.version === filter.version)) {
      state.history.push({
        journalId: ID, version: filter.version,
        snapshot: { ...update.$setOnInsert.snapshot },
      });
    }
    return { acknowledged: true };
  });
  t.mock.method(JournalVersion, "findOne", (filter) => {
    if (filter.version !== undefined) {
      return Promise.resolve(state.history.find((row) =>
        row.version === filter.version && String(row.journalId) === String(filter.journalId)
      ) || null);
    }
    return {
      sort() { return this; },
      select() { return this; },
      lean: async () => {
        const latest = [...state.history].sort((a, b) => b.version - a.version)[0];
        return latest ? { version: latest.version } : null;
      },
    };
  });
}

function put(url, baseVersion, title) {
  return fetch(url + "/journals/" + ID, {
    method: "PUT", headers: headers(),
    body: JSON.stringify({ baseVersion, title }),
  });
}

test("overlapping updates with one base version allow one CAS winner", async (t) => {
  const state = makeState({ version: 7 });
  installModels(t, state, { barrier: readBarrier(2) });
  await withServer(async (url) => {
    const responses = await Promise.all([put(url, 7, "first"), put(url, 7, "second")]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    const conflict = bodies.find((body) => body.error === "VERSION_CONFLICT");
    assert.equal(conflict.serverVersion, state.entry.version);
    assert.equal(conflict.serverEntry.title, state.entry.title);
    assert.ok(bodies.some((body) => body.title === state.entry.title));
  });
  assert.equal(state.entry.version, 8);
  assert.equal(state.legacySaves, 0);
  assert.equal(state.casCount, 2);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].version, 7);
  for (const { filter, options } of state.casFilters) {
    assert.deepEqual(filter, { _id: ID, userId: OWNER, version: 7, deleted: false });
    assert.deepEqual(options, { new: true, runValidators: true });
  }
});

test("an already stale update conflicts before snapshot or write", async (t) => {
  const state = makeState({ version: 5 });
  installModels(t, state);
  await withServer(async (url) => {
    const response = await put(url, 4, "stale");
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "VERSION_CONFLICT");
  });
  assert.equal(state.snapshotWrites.length, 0);
  assert.equal(state.casCount, 0);
  assert.equal(state.entry.title, "current");
});

test("historical restore snapshots current state and advances above history", async (t) => {
  const state = makeState({ version: 4 });
  state.history.push(
    { journalId: ID, version: 2, snapshot: { title: "old", scriptureRef: "", content: CONTENT, tags: [] } },
    { journalId: ID, version: 11, snapshot: { title: "high", scriptureRef: "", content: CONTENT, tags: [] } }
  );
  installModels(t, state);
  await withServer(async (url) => {
    const restored = await fetch(url + "/journals/" + ID + "/versions/2/restore", {
      method: "POST", headers: headers(), body: JSON.stringify({}),
    });
    assert.equal(restored.status, 200);
    const body = await restored.json();
    assert.equal(body.title, "old");
    assert.equal(body.version, 12);
    assert.equal(state.history.find((row) => row.version === 4).snapshot.title, "current");

    const stale = await put(url, 4, "pre-restore edit");
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).serverVersion, 12);
  });
  assert.equal(state.entry.title, "old");
});

test("restore and update racing from one read cannot overwrite each other", async (t) => {
  const state = makeState({ version: 5 });
  state.history.push({ journalId: ID, version: 2, snapshot: { title: "restored", scriptureRef: "", content: CONTENT, tags: [] } });
  installModels(t, state, { barrier: readBarrier(2) });
  await withServer(async (url) => {
    const responses = await Promise.all([
      fetch(url + "/journals/" + ID + "/versions/2/restore", {
        method: "POST", headers: headers(), body: JSON.stringify({}),
      }),
      put(url, 5, "edited"),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    const winner = await responses.find((response) => response.status === 200).json();
    const conflict = await responses.find((response) => response.status === 409).json();
    assert.equal(winner.version, 6);
    assert.equal(conflict.error, "VERSION_CONFLICT");
    assert.equal(state.entry.version, 6);
    assert.equal(state.entry.title, winner.title);
  });
  assert.equal(state.casCount, 2);
});

test("owner, deleted state, and permanent disappearance remain unavailable", async (t) => {
  const state = makeState({ userId: OTHER });
  installModels(t, state, { beforeCas: async () => { state.entry = null; } });
  await withServer(async (url) => {
    const hiddenRestore = await fetch(url + "/journals/" + ID + "/versions/2/restore", {
      method: "POST", headers: headers(), body: JSON.stringify({}),
    });
    assert.equal(hiddenRestore.status, 404);
    assert.equal((await put(url, 1, "cross-owner")).status, 404);
    state.entry = makeState({ deleted: true }).entry;
    assert.equal((await put(url, 1, "deleted")).status, 404);
    state.entry = makeState().entry;
    const gone = await put(url, 1, "gone");
    assert.equal(gone.status, 404);
    assert.deepEqual(await gone.json(), { error: "Journal not found" });
  });
  assert.equal(state.casCount, 1);
  assert.equal(state.entry, null);
});

test("snapshot failure prevents the journal write", async (t) => {
  const state = makeState();
  installModels(t, state, { snapshotFailure: true });
  await withServer(async (url) => {
    const response = await put(url, 1, "not saved");
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to update journal" });
  });
  assert.equal(state.casCount, 0);
  assert.equal(state.entry.title, "current");
});

test("storage errors are safe and exact duplicate snapshot races are tolerated", async (t) => {
  const failed = makeState();
  installModels(t, failed, { storageFailure: true });
  await withServer(async (url) => {
    const response = await put(url, 1, "not saved");
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.deepEqual(body, { error: "Failed to update journal" });
    assert.doesNotMatch(JSON.stringify(body), /sensitive/);
  });
  assert.equal(failed.entry.title, "current");

  const state = makeState({ version: 3 });
  state.history.push({ journalId: ID, version: 3, snapshot: { title: "current", scriptureRef: "John 1", content: CONTENT, tags: ["x"] } });
  installModels(t, state, { expectedDuplicate: true });
  await withServer(async (url) => {
    const response = await put(url, 3, "updated");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).version, 4);
  });
  assert.equal(state.entry.title, "updated");
  assert.equal(state.casCount, 1);
});

test("unrelated duplicate keys are not mistaken for the snapshot upsert race", async (t) => {
  const state = makeState();
  installModels(t, state, { expectedDuplicate: true, unrelatedDuplicate: true });
  await withServer(async (url) => {
    const response = await put(url, 1, "not saved");
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to update journal" });
  });
  assert.equal(state.casCount, 0);
  assert.equal(state.entry.title, "current");
});

test("restore snapshot or storage failures do not change the entry", async (t) => {
  const snapshotFailure = makeState({ version: 3 });
  snapshotFailure.history.push({
    journalId: ID, version: 2,
    snapshot: { title: "target", scriptureRef: "", content: CONTENT, tags: [] },
  });
  installModels(t, snapshotFailure, { snapshotFailure: true });
  await withServer(async (url) => {
    const response = await fetch(url + "/journals/" + ID + "/versions/2/restore", {
      method: "POST", headers: headers(), body: JSON.stringify({}),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to restore journal version" });
  });
  assert.equal(snapshotFailure.casCount, 0);
  assert.equal(snapshotFailure.entry.title, "current");

  const storageFailure = makeState({ version: 3 });
  storageFailure.history.push({
    journalId: ID, version: 2,
    snapshot: { title: "target", scriptureRef: "", content: CONTENT, tags: [] },
  });
  installModels(t, storageFailure, { storageFailure: true });
  await withServer(async (url) => {
    const response = await fetch(url + "/journals/" + ID + "/versions/2/restore", {
      method: "POST", headers: headers(), body: JSON.stringify({}),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to restore journal version" });
  });
  assert.equal(storageFailure.entry.title, "current");
});

test("version overflow fails safely without changing the journal", async (t) => {
  const state = makeState({ version: Number.MAX_SAFE_INTEGER });
  installModels(t, state);
  await withServer(async (url) => {
    const response = await put(url, Number.MAX_SAFE_INTEGER, "overflow");
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to update journal" });
  });
  assert.equal(state.casCount, 0);
  assert.equal(state.entry.version, Number.MAX_SAFE_INTEGER);
  assert.equal(state.entry.title, "current");
});
