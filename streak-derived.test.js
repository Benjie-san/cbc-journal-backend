const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");
const { activityDayInManila } = require("./src/activityDay");
const { summarizeEntries, recordLongestStreak } = require("./src/streakSummary");

const SECRET = "derived-streak-test-secret";
const OWNER = "64b64b64b64b64b64b64b641";
const OTHER = "64b64b64b64b64b64b64b642";
const ID = "64b64b64b64b64b64b64b643";
const config = { jsonBodyLimit: "16kb", bodyLimit: "16kb" };
process.env.JWT_SECRET = SECRET;

function token(userId = OWNER) {
  return jwt.sign({ userId, role: "user", tokenVersion: 0 }, SECRET, { expiresIn: "5m" });
}

function headers(userId = OWNER) {
  return { authorization: `Bearer ${token(userId)}`, "content-type": "application/json" };
}

async function withServer(callback, readyCheck) {
  const app = createApp({ config, env: { JWT_SECRET: SECRET }, ...(readyCheck ? { readyCheck } : {}) });
  const server = app.listen(0);
  await once(server, "listening");
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function dayOffset(dateKey, offset) {
  const epoch = Date.parse(`${dateKey}T00:00:00.000Z`) + offset * 86400000;
  return new Date(epoch).toISOString().slice(0, 10);
}

function installDatabase(t, state) {
  state.user ||= { _id: OWNER, tokenVersion: 0, longestStreak: 0 };
  t.mock.method(User, "findById", async (id) => String(id) === OWNER ? state.user : null);
  t.mock.method(User, "updateOne", async (filter, update) => {
    state.bestUpdates.push({ filter, update });
    if (String(filter._id) === OWNER && update.$max?.longestStreak !== undefined) {
      state.user.longestStreak = Math.max(state.user.longestStreak || 0, update.$max.longestStreak);
    }
    return { acknowledged: true };
  });
  t.mock.method(JournalEntry, "find", async (filter) => {
    state.findFilters.push(filter);
    return state.entries.filter((entry) =>
      String(entry.userId) === String(filter.userId) &&
      (filter.deleted === undefined || Boolean(entry.deleted) === filter.deleted)
    );
  });
  t.mock.method(JournalEntry, "findOne", async (filter) => state.entries.find((entry) =>
    String(entry.userId) === String(filter.userId) &&
    (filter._id === undefined || entry._id === filter._id) &&
    (filter.clientId === undefined || entry.clientId === filter.clientId)
  ) || null);
  t.mock.method(JournalEntry, "findOneAndUpdate", async (filter, update) => {
    const entry = state.entries.find((row) => row._id === filter._id && String(row.userId) === String(filter.userId));
    if (!entry) return null;
    Object.assign(entry, update.$set || update);
    return { ...entry };
  });
  t.mock.method(JournalEntry, "create", async (entry) => {
    const row = { _id: ID, ...entry, userId: String(entry.userId), deleted: false };
    state.entries.push(row);
    return row;
  });
  t.mock.method(JournalEntry, "deleteOne", async (filter) => {
    state.entries = state.entries.filter((row) => row._id !== filter._id || String(row.userId) !== String(filter.userId));
    return { deletedCount: 1 };
  });
  t.mock.method(JournalVersion, "deleteMany", async () => ({ deletedCount: 0 }));
}

function state(entries = [], user = { _id: OWNER, tokenVersion: 0, longestStreak: 0 }) {
  return { entries, user, bestUpdates: [], findFilters: [] };
}

test("summary counts unique meaningful active Manila days, valid fallback dates, and ignores future or invalid days", () => {
  const now = new Date("2026-05-02T02:00:00.000Z"); // May 2 in Manila
  const summary = summarizeEntries([
    { title: "one", activityDay: "2026-04-30" },
    { title: "two", activityDay: "2026-05-01" },
    { content: { prayer: "  real entry " }, activityDay: "2026-05-02" },
    { title: "duplicate", activityDay: "2026-05-02" },
    { title: "ISO createdAt fallback", activityDay: "invalid", createdAt: "2026-05-02T01:00:00.000Z" },
    { title: "future", activityDay: "2026-05-03" },
    { title: "invalid activity day falls back", activityDay: "2026-02-31", createdAt: new Date("2026-05-01T16:00:00Z") },
    { scriptureRef: "John 3", tags: ["faith"], content: { prayer: "" }, activityDay: "2026-05-02" },
    { title: "deleted", activityDay: "2026-05-03", deleted: true },
    { title: "updated only", updatedAt: new Date("2026-05-02T12:00:00Z") },
    { title: "invalid creation", createdAt: new Date("bad") },
  ], { now, historicalBest: 6 });
  assert.deepEqual(summary, {
    currentStreak: 3,
    longestStreak: 6,
    lastJournalDate: "2026-05-02",
    streakSource: "journals-v1",
  });
});

test("compatibility streak writes ignore reordered stale client counters and accept partial bodies", async (t) => {
  const today = activityDayInManila(new Date());
  const db = state([
    { userId: OWNER, activityDay: dayOffset(today, -1), title: "yesterday" },
    { userId: OWNER, activityDay: today, content: { question: "today" } },
  ]);
  installDatabase(t, db);

  await withServer(async (url) => {
    const staleRequests = [
      { currentStreak: 90, longestStreak: 900, lastJournalDate: "2020-01-01" },
      { currentStreak: 0, longestStreak: 1, lastJournalDate: null },
      {},
    ];
    for (const body of staleRequests) {
      const response = await fetch(`${url}/me/streak`, {
        method: "POST", headers: headers(), body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        currentStreak: 2, longestStreak: 2, lastJournalDate: today, streakSource: "journals-v1",
      });
    }
  });
  assert.equal(db.user.longestStreak, 2);
  assert.ok(db.bestUpdates.every(({ update }) => Object.keys(update).length === 1 && "$max" in update));
});

test("empty active data derives current zero and retains a larger historical best", async (t) => {
  const db = state([], { _id: OWNER, tokenVersion: 0, longestStreak: 8, currentStreak: 77 });
  installDatabase(t, db);
  await withServer(async (url) => {
    const response = await fetch(`${url}/me`, { headers: headers() });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.currentStreak, 0);
    assert.equal(body.longestStreak, 8);
    assert.equal(body.lastJournalDate, null);
    assert.equal(body.streakSource, "journals-v1");
  });
  assert.equal(db.bestUpdates.length, 0);
});

test("deletion preserves the peak before mutation and restore recomputes the active streak", async (t) => {
  const today = activityDayInManila(new Date());
  const db = state([-2, -1, 0].map((offset, index) => ({
    _id: index === 2 ? ID : `64b64b64b64b64b64b64b64${index}`,
    userId: OWNER,
    activityDay: dayOffset(today, offset),
    title: `day ${index}`,
    deleted: false,
  })));
  installDatabase(t, db);
  await withServer(async (url) => {
    const deleted = await fetch(`${url}/journals/${ID}`, { method: "DELETE", headers: headers() });
    assert.equal(deleted.status, 200);
    assert.equal(db.user.longestStreak, 3);
    const afterDelete = await fetch(`${url}/me/streak`, {
      method: "POST", headers: headers(), body: JSON.stringify({}),
    });
    assert.deepEqual(await afterDelete.json(), {
      currentStreak: 2, longestStreak: 3, lastJournalDate: dayOffset(today, -1), streakSource: "journals-v1",
    });
    const restored = await fetch(`${url}/journals/${ID}/restore`, { method: "POST", headers: headers() });
    assert.equal(restored.status, 200);
    const afterRestore = await fetch(`${url}/me/streak`, {
      method: "POST", headers: headers(), body: JSON.stringify({ longestStreak: 0 }),
    });
    assert.deepEqual(await afterRestore.json(), {
      currentStreak: 3, longestStreak: 3, lastJournalDate: today, streakSource: "journals-v1",
    });
  });
  assert.ok(db.bestUpdates.length > 0);
});

test("sync uses one owner scoped snapshot containing active and trashed journals", async (t) => {
  const db = state([
    { _id: ID, userId: OWNER, title: "active", activityDay: activityDayInManila(new Date()), deleted: false },
    { _id: OTHER, userId: OWNER, title: "trashed", activityDay: activityDayInManila(new Date()), deleted: true },
    { _id: "64b64b64b64b64b64b64b644", userId: OTHER, title: "other owner", deleted: false },
  ]);
  installDatabase(t, db);
  await withServer(async (url) => {
    const response = await fetch(`${url}/journals/sync`, { headers: headers() });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.entries.map((entry) => entry.title), ["active", "trashed"]);
    assert.equal(body.streak.streakSource, "journals-v1");
    assert.equal(body.streak.currentStreak, 1);
  });
  assert.equal(db.findFilters.length, 1);
  assert.deepEqual(db.findFilters[0], { userId: OWNER });
});

test("concurrent historical peak writes use nondecreasing Mongo $max updates without upsert", async (t) => {
  let storedBest = 0;
  const updates = [];
  t.mock.method(User, "updateOne", async (filter, update, options) => {
    updates.push({ filter, update, options });
    storedBest = Math.max(storedBest, update.$max.longestStreak);
  });
  await Promise.all([9, 3, 7, 1, 8].map((best) => recordLongestStreak(OWNER, best)));
  assert.equal(storedBest, 9);
  assert.equal(updates.length, 5);
  for (const { filter, update, options } of updates) {
    assert.deepEqual(filter, { _id: OWNER });
    assert.deepEqual(update, { $max: { longestStreak: update.$max.longestStreak } });
    assert.equal(options?.upsert, undefined);
  }
});

test("sync database errors return 500 and readiness failures remain 503", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: OWNER, tokenVersion: 0, longestStreak: 0 }));
  t.mock.method(JournalEntry, "find", async () => { throw new Error("database unavailable"); });
  await withServer(async (url) => {
    const response = await fetch(`${url}/journals/sync`, { headers: headers() });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to sync journals" });
  });

  await withServer(async (url) => {
    const response = await fetch(`${url}/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: "not_ready" });
  }, async () => { throw new Error("not ready"); });
});

test("failed historical-best preservation prevents destructive writes and content clearing", async (t) => {
  const today = activityDayInManila(new Date());
  const db = state([-2, -1, 0].map((offset, index) => ({
    _id: index === 2 ? ID : `64b64b64b64b64b64b64b64${index}`,
    userId: OWNER, activityDay: dayOffset(today, offset),
    title: `Written ${index}`, deleted: false, version: 1,
  })));
  installDatabase(t, db);
  const before = JSON.stringify(db.entries);
  let mutations = 0;
  t.mock.method(User, "updateOne", async () => { throw new Error("private database failure detail"); });
  t.mock.method(JournalEntry, "findOneAndUpdate", async () => { mutations += 1; });
  t.mock.method(JournalEntry, "deleteOne", async () => { mutations += 1; });
  t.mock.method(JournalVersion, "deleteMany", async () => { mutations += 1; });
  t.mock.method(JournalVersion, "updateOne", async () => { mutations += 1; });
  await withServer(async (url) => {
    for (const [method, route, body] of [
      ["DELETE", `/journals/${ID}`],
      ["DELETE", `/journals/${ID}/permanent`],
      ["PUT", `/journals/${ID}`, { baseVersion: 1, title: "", content: {} }],
    ]) {
      const response = await fetch(url + route, {
        method, headers: headers(), ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal(response.status, 500);
      assert.doesNotMatch(JSON.stringify(await response.json()), /private database/);
    }
  });
  assert.equal(mutations, 0);
  assert.equal(JSON.stringify(db.entries), before);
});

test("post-create best maintenance failure does not misreport a committed journal as failed", async (t) => {
  const db = state();
  installDatabase(t, db);
  t.mock.method(JournalEntry, "find", async () => { throw new Error("private database failure detail"); });
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args.join(" ")));
  await withServer(async (url) => {
    const response = await fetch(`${url}/journals`, {
      method: "POST", headers: headers(), body: JSON.stringify({ title: "Actual writing", clientId: "audit-create" }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).title, "Actual writing");
  });
  assert.equal(db.entries.length, 1);
  assert.deepEqual(logs, ["Streak best refresh failed after journal mutation"]);
});
