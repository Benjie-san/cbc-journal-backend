const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");

const SECRET = "journal-plan-day-key-test-secret";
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

test("planDayKey schema path is immutable", () => {
  assert.equal(JournalEntry.schema.path("planDayKey").options.immutable, true);
});

test("POST /journals stores valid planDayKey and omits it when absent", async (t) => {
  installAuth(t);
  const rows = [];
  t.mock.method(JournalEntry, "findOne", async () => null);
  t.mock.method(JournalEntry, "find", async () => rows);
  t.mock.method(JournalEntry, "create", async (payload) => {
    const doc = { _id: "entry-" + rows.length, ...payload };
    rows.push(doc);
    return doc;
  });

  await withServer(async (url) => {
    const withKey = await fetch(url + "/journals", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ title: "June reading", scriptureRef: "Psalm 1:1–6", planDayKey: "2027-06-24" }),
    });
    assert.equal(withKey.status, 200);
    assert.equal((await withKey.json()).planDayKey, "2027-06-24");

    const withoutKey = await fetch(url + "/journals", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ title: "Manual entry" }),
    });
    assert.equal(withoutKey.status, 200);
    assert.equal(Object.hasOwn(await withoutKey.json(), "planDayKey"), false);
  });

  assert.equal(rows[0].planDayKey, "2027-06-24");
  assert.equal(Object.hasOwn(rows[1], "planDayKey"), false);
});

test("POST /journals rejects invalid planDayKey before model access", async (t) => {
  installAuth(t);
  let calls = 0;
  t.mock.method(JournalEntry, "findOne", async () => { calls += 1; return null; });
  t.mock.method(JournalEntry, "create", async () => { calls += 1; return {}; });

  await withServer(async (url) => {
    for (const planDayKey of ["2027-02-29", "2027-6-24", null, 20270624, {}]) {
      const response = await fetch(url + "/journals", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ title: "Bad", planDayKey }),
      });
      assert.equal(response.status, 400, String(planDayKey));
    }
  });
  assert.equal(calls, 0);
});

test("PUT /journals/:id rejects planDayKey mutations and preserves existing planDayKey", async (t) => {
  installAuth(t);
  const stored = {
    _id: ID,
    userId: OWNER,
    title: "Initial",
    scriptureRef: "Psalm 1:1–6",
    planDayKey: "2027-02-11",
    content: { ...CONTENT },
    tags: [],
    version: 1,
    deleted: false,
    createdAt: new Date("2027-02-11T04:00:00.000Z"),
    activityDay: "2027-02-11",
  };
  let findOneCalls = 0;
  t.mock.method(JournalEntry, "findOne", async () => {
    findOneCalls += 1;
    return { ...stored };
  });
  t.mock.method(JournalEntry, "find", async () => [stored]);
  t.mock.method(JournalVersion, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalVersion, "findOne", () => ({
    sort: () => ({ select: () => ({ lean: async () => ({ version: 1 }) }) }),
  }));
  let lastSet = null;
  t.mock.method(JournalEntry, "findOneAndUpdate", async (_filter, update) => {
    lastSet = update.$set;
    Object.assign(stored, update.$set);
    return { ...stored };
  });

  await withServer(async (url) => {
    for (const planDayKey of ["2027-06-24", null, "invalid"]) {
      const rejected = await fetch(url + "/journals/" + ID, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({ baseVersion: 1, title: "Changed", planDayKey }),
      });
      assert.equal(rejected.status, 400);
    }
    assert.equal(findOneCalls, 0);

    const updated = await fetch(url + "/journals/" + ID, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ baseVersion: 1, title: "Updated" }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).planDayKey, "2027-02-11");
  });

  assert.equal(Object.hasOwn(lastSet, "planDayKey"), false);
  assert.equal(stored.planDayKey, "2027-02-11");
});
