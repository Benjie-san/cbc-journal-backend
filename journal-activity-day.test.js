const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("./src/app");
const { activityDayInManila } = require("./src/activityDay");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");

const SECRET = "journal-activity-day-test-secret";
const OWNER = "64b64b64b64b64b64b64b641";
const OTHER = "64b64b64b64b64b64b64b642";
const ID = "64b64b64b64b64b64b64b643";
const CONTENT = { question: "Q", observation: "O", application: "A", prayer: "P" };
process.env.JWT_SECRET = SECRET;

function token(userId = OWNER) {
  return jwt.sign({ userId, role: "user", tokenVersion: 0 }, SECRET, { expiresIn: "5m" });
}

function headers(userId = OWNER) {
  return {
    authorization: "Bearer " + token(userId),
    "content-type": "application/json",
  };
}

function app() {
  return createApp({
    config: { jsonBodyLimit: "16kb", bodyLimit: "16kb" },
    env: { JWT_SECRET: SECRET },
  });
}

async function withServer(callback) {
  const server = app().listen(0);
  await once(server, "listening");
  try {
    await callback("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function installAuth(t) {
  t.mock.method(User, "findById", async (userId) => ({ _id: userId, tokenVersion: 0 }));
}

function post(url, body, userId = OWNER) {
  return fetch(url + "/journals", {
    method: "POST", headers: headers(userId), body: JSON.stringify(body),
  });
}

function duplicateError(userId, clientId) {
  return Object.assign(new Error("duplicate"), {
    code: 11000,
    keyPattern: { userId: 1, clientId: 1 },
    keyValue: { userId, clientId },
  });
}

test("Manila activity days use the calendar day at the UTC boundary, including legacy fallback", () => {
  assert.equal(JournalEntry.schema.path("activityDay").options.immutable, true);
  const legacyEntry = { createdAt: new Date("2026-04-30T16:30:00.000Z") };
  assert.equal(activityDayInManila(legacyEntry.createdAt), "2026-05-01");
  assert.equal(activityDayInManila(new Date("2026-05-01T15:59:59.999Z")), "2026-05-01");
  assert.equal(activityDayInManila(new Date("2026-05-01T16:00:00.000Z")), "2026-05-02");
});

test("create stores a valid supplied activityDay and derives omitted days from the captured createdAt", async (t) => {
  installAuth(t);
  const rows = [];
  t.mock.method(JournalEntry, "findOne", async () => null);
  t.mock.method(JournalEntry, "find", async () => rows);
  t.mock.method(JournalEntry, "create", async (payload) => {
    rows.push({ _id: "entry-" + rows.length, ...payload });
    return rows.at(-1);
  });
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));

  await withServer(async (url) => {
    const supplied = await post(url, { title: "mobile", activityDay: "2026-05-02" });
    assert.equal(supplied.status, 200);
    assert.equal((await supplied.json()).activityDay, "2026-05-02");

    const omitted = await post(url, { title: "old client" });
    assert.equal(omitted.status, 200);
    const body = await omitted.json();
    assert.equal(body.activityDay, activityDayInManila(new Date(body.createdAt)));
    assert.ok(body.createdAt);
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].createdAt instanceof Date, true);
  assert.equal(rows[0].activityDay, "2026-05-02");
});

test("invalid activityDay values return 400 before any journal model access", async (t) => {
  installAuth(t);
  let modelCalls = 0;
  t.mock.method(JournalEntry, "findOne", async () => { modelCalls += 1; return null; });
  t.mock.method(JournalEntry, "create", async () => { modelCalls += 1; return {}; });

  await withServer(async (url) => {
    for (const activityDay of ["2026-02-29", "2026-2-03", null, 20260503, {}]) {
      const response = await post(url, { activityDay });
      assert.equal(response.status, 400, String(activityDay));
    }
  });
  assert.equal(modelCalls, 0);
});

test("clientId replay and duplicate recovery keep the canonical day and remain owner scoped", async (t) => {
  installAuth(t);
  const rows = [];
  let firstReads = 0;
  let releaseReads;
  const ready = new Promise((resolve) => { releaseReads = resolve; });
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    if (firstReads < 2) {
      firstReads += 1;
      if (firstReads === 2) releaseReads();
      await ready;
    }
    return rows.find((row) => row.userId === String(filter.userId) && row.clientId === filter.clientId) || null;
  });
  t.mock.method(JournalEntry, "find", async () => rows);
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalEntry, "create", async (payload) => {
    const existing = rows.find((row) => row.userId === String(payload.userId) && row.clientId === payload.clientId);
    if (existing) throw duplicateError(payload.userId, payload.clientId);
    const row = { _id: "entry-" + rows.length, ...payload, userId: String(payload.userId) };
    rows.push(row);
    return row;
  });

  await withServer(async (url) => {
    const [first, racingRetry] = await Promise.all([
      post(url, { clientId: "offline", activityDay: "2026-05-02" }),
      post(url, { clientId: "offline", activityDay: "2026-05-03" }),
    ]);
    assert.deepEqual([first.status, racingRetry.status], [200, 200]);
    const bodies = await Promise.all([first.json(), racingRetry.json()]);
    assert.equal(bodies[0]._id, bodies[1]._id);
    assert.equal(bodies[0].activityDay, bodies[1].activityDay);

    const changedRetry = await post(url, { clientId: "offline", activityDay: "2026-05-04" });
    assert.equal((await changedRetry.json()).activityDay, bodies[0].activityDay);

    const otherOwner = await post(url, {
      clientId: "offline", activityDay: "2026-05-04",
    }, OTHER);
    assert.equal(otherOwner.status, 200);
    assert.notEqual((await otherOwner.json())._id, bodies[0]._id);
  });
  assert.equal(rows.length, 2);
});

test("PUT rejects any activityDay mutation, valid or invalid, before reading the journal", async (t) => {
  installAuth(t);
  let reads = 0;
  t.mock.method(JournalEntry, "findOne", async () => { reads += 1; return null; });
  await withServer(async (url) => {
    for (const body of [
      { baseVersion: 1, activityDay: "2026-05-02" },
      { baseVersion: 1, activityDay: null },
      { baseVersion: 1, activityDay: "bad" },
      null,
      [],
    ]) {
      const response = await fetch(url + "/journals/" + ID, {
        method: "PUT", headers: headers(), body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
    }
  });
  assert.equal(reads, 0);
});

test("updates, historical restore, and recycle-bin restore preserve activityDay", async (t) => {
  installAuth(t);
  const state = {
    entry: {
      _id: ID, userId: OWNER, title: "old", scriptureRef: "", content: CONTENT,
      tags: [], activityDay: "2026-05-02", version: 1, deleted: false,
    },
    history: [{ journalId: ID, version: 1, snapshot: { title: "snapshot" } }],
  };
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    if (filter.clientId !== undefined) return null;
    if (filter._id !== ID || filter.userId !== OWNER) return null;
    if (filter.deleted !== undefined && filter.deleted !== state.entry.deleted) return null;
    return { ...state.entry };
  });
  t.mock.method(JournalEntry, "find", async () => [{ ...state.entry }]);
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalEntry, "findOneAndUpdate", async (filter, update) => {
    if (state.entry._id !== filter._id || state.entry.userId !== filter.userId) return null;
    Object.assign(state.entry, update.$set || update);
    state.entry.updatedAt = new Date();
    return { ...state.entry };
  });
  t.mock.method(JournalVersion, "updateOne", async (filter, update) => {
    if (!state.history.some((row) => row.version === filter.version)) {
      state.history.push({
        journalId: ID, version: filter.version,
        snapshot: update.$setOnInsert.snapshot,
      });
    }
    return { acknowledged: true };
  });
  t.mock.method(JournalVersion, "findOne", (filter) => {
    if (filter.version !== undefined) {
      return Promise.resolve(state.history.find((row) => row.version === filter.version) || null);
    }
    return {
      sort() { return this; },
      select() { return this; },
      lean: async () => ({ version: Math.max(...state.history.map((row) => row.version)) }),
    };
  });

  await withServer(async (url) => {
    const updated = await fetch(url + "/journals/" + ID, {
      method: "PUT", headers: headers(),
      body: JSON.stringify({ baseVersion: 1, title: "edited" }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).activityDay, "2026-05-02");

    const historical = await fetch(url + "/journals/" + ID + "/versions/1/restore", {
      method: "POST", headers: headers(), body: "{}",
    });
    assert.equal(historical.status, 200);
    assert.equal((await historical.json()).activityDay, "2026-05-02");

    await fetch(url + "/journals/" + ID, { method: "DELETE", headers: headers() });
    const restored = await fetch(url + "/journals/" + ID + "/restore", {
      method: "POST", headers: headers(), body: "{}",
    });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).activityDay, "2026-05-02");
  });
  assert.equal(state.entry.activityDay, "2026-05-02");
});
