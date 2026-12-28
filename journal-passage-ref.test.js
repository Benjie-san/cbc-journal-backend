const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("./src/app");
const { summarizeEntries } = require("./src/streakSummary");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");

const SECRET = "journal-passage-ref-test-secret";
const OWNER = "64b64b64b64b64b64b64b641";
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
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
}

test("passageRef schema path defaults to empty string", () => {
  assert.equal(JournalEntry.schema.path("passageRef").options.default, "");
});

test("POST /journals stores valid passageRef, accepts empty string, and rejects non-strings", async (t) => {
  installAuth(t);
  const rows = [];
  let modelCalls = 0;
  t.mock.method(JournalEntry, "findOne", async () => { modelCalls += 1; return null; });
  t.mock.method(JournalEntry, "find", async () => rows);
  t.mock.method(JournalEntry, "create", async (payload) => {
    modelCalls += 1;
    const doc = { _id: "entry-" + rows.length, ...payload };
    rows.push(doc);
    return doc;
  });

  await withServer(async (url) => {
    for (const passageRef of [42, null, {}]) {
      const bad = await fetch(url + "/journals", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ title: "Bad", passageRef }),
      });
      assert.equal(bad.status, 400, String(passageRef));
    }
    assert.equal(modelCalls, 0);

    const saved = await fetch(url + "/journals", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ title: "Sunday", scriptureRef: "Sermon Notes - January 3, 2027", passageRef: "Romans 8:1-4" }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).passageRef, "Romans 8:1-4");

    const cleared = await fetch(url + "/journals", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ title: "No passage", passageRef: "" }),
    });
    assert.equal(cleared.status, 200);
    assert.equal((await cleared.json()).passageRef, "");
  });
});

test("PUT /journals/:id updates, preserves when omitted, snapshots, conflicts, clears, and restores passageRef", async (t) => {
  installAuth(t);
  const stored = {
    _id: ID,
    userId: OWNER,
    title: "Sunday",
    scriptureRef: "Sermon Notes - January 3, 2027",
    passageRef: "Romans 8:1-4",
    content: { ...CONTENT },
    tags: [],
    version: 1,
    deleted: false,
    createdAt: new Date("2027-01-03T04:00:00.000Z"),
    activityDay: "2027-01-03",
  };
  const snapshots = [];
  t.mock.method(JournalEntry, "findOne", async () => ({ ...stored }));
  t.mock.method(JournalEntry, "find", async () => [stored]);
  t.mock.method(JournalVersion, "updateOne", async (_filter, update) => {
    snapshots.push(update.$setOnInsert);
    return { acknowledged: true };
  });
  t.mock.method(JournalVersion, "findOne", (filter) => {
    if (filter.version !== undefined) {
      return snapshots.find((s) => s.version === filter.version) ?? null;
    }
    return {
      sort: () => ({ select: () => ({ lean: async () => ({ version: stored.version }) }) }),
    };
  });
  t.mock.method(JournalEntry, "findOneAndUpdate", async (_filter, update) => {
    Object.assign(stored, update.$set);
    return { ...stored };
  });

  await withServer(async (url) => {
    // 409 conflict includes passageRef in serverEntry.
    const conflict = await fetch(url + "/journals/" + ID, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ baseVersion: 0, title: "Stale" }),
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).serverEntry.passageRef, "Romans 8:1-4");

    // Older client omitting passageRef preserves existing value and snapshots it.
    const preserved = await fetch(url + "/journals/" + ID, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ baseVersion: 1, title: "Sunday edited" }),
    });
    assert.equal(preserved.status, 200);
    assert.equal((await preserved.json()).passageRef, "Romans 8:1-4");
    assert.equal(snapshots[0].snapshot.passageRef, "Romans 8:1-4");

    // Clearing passageRef with "" works explicitly.
    const cleared = await fetch(url + "/journals/" + ID, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ baseVersion: 2, passageRef: "" }),
    });
    assert.equal(cleared.status, 200);
    assert.equal((await cleared.json()).passageRef, "");

    // Restoring v1 restores passageRef back to "Romans 8:1-4".
    const restored = await fetch(url + "/journals/" + ID + "/versions/1/restore", {
      method: "POST",
      headers: headers(),
    });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).passageRef, "Romans 8:1-4");
  });
});

test("streak summary ignores passageRef-only entries with blank title and content", () => {
  const summary = summarizeEntries(
    [{
      deleted: false,
      title: "",
      scriptureRef: "Sermon Notes - January 3, 2027",
      passageRef: "Romans 8:1-4",
      content: { question: "", observation: "", application: "", prayer: "" },
      activityDay: "2027-01-03",
    }],
    { now: new Date("2027-01-03T04:00:00.000Z"), historicalBest: 0 }
  );
  assert.equal(summary.currentStreak, 0);
  assert.equal(summary.longestStreak, 0);
});
