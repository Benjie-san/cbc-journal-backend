const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const User = require("./src/models/User");

const SECRET = "journal-create-idempotency-test-secret";
const OWNER = "64b64b64b64b64b64b64b641";
const OTHER = "64b64b64b64b64b64b64b642";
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

function duplicateError(userId, clientId) {
  const error = new Error("private database details");
  error.code = 11000;
  error.keyPattern = { userId: 1, clientId: 1 };
  error.keyValue = { userId: new mongoose.Types.ObjectId(userId), clientId };
  return error;
}

function spyErrors(t) {
  const errors = [];
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  return errors;
}

function barrier(count) {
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

function installModels(t, options = {}) {
  const state = { rows: [], createCalls: 0, findCalls: 0 };
  t.mock.method(User, "findById", async (userId) => ({ _id: userId, tokenVersion: 0 }));
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalEntry, "find", async (filter) =>
    state.rows.filter((row) => row.userId === String(filter.userId))
  );
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    state.findCalls += 1;
    if (options.findErrorAt === state.findCalls) throw new Error("private lookup details");
    const found = state.rows.find((row) =>
      row.userId === String(filter.userId) && row.clientId === filter.clientId
    ) || null;
    if (options.initialBarrier && state.findCalls <= 2) {
      await options.initialBarrier.wait();
    }
    return found;
  });
  t.mock.method(JournalEntry, "create", async (payload) => {
    state.createCalls += 1;
    if (options.createError) throw options.createError;
    if (payload.clientId !== null && state.rows.some((row) =>
      row.userId === String(payload.userId) && row.clientId === payload.clientId
    )) {
      throw duplicateError(payload.userId, payload.clientId);
    }
    const row = {
      _id: "entry-" + state.createCalls,
      ...payload,
      userId: String(payload.userId),
      content: payload.content || CONTENT,
      tags: payload.tags || [],
      version: 1,
      deleted: false,
    };
    state.rows.push(row);
    return row;
  });
  const app = createApp({
    config: { jsonBodyLimit: "16kb", bodyLimit: "16kb" },
    env: { JWT_SECRET: SECRET },
  });
  return { app, state };
}

async function withServer(app, callback) {
  const server = app.listen(0);
  await once(server, "listening");
  try {
    return await callback("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function post(url, body, userId = OWNER) {
  return fetch(url + "/journals", {
    method: "POST",
    headers: headers(userId),
    body: JSON.stringify(body),
  });
}

function journal(clientId, title = "draft") {
  return { title, content: CONTENT, clientId };
}

test("simultaneous creates with one owner and clientId return one persisted entry", async (t) => {
  const { app, state } = installModels(t, { initialBarrier: barrier(2) });
  await withServer(app, async (url) => {
    const responses = await Promise.all([
      post(url, journal("offline-1")),
      post(url, journal("offline-1")),
    ]);
    assert.deepEqual(responses.map((response) => response.status), [200, 200]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    assert.equal(bodies[0]._id, bodies[1]._id);
    assert.equal(state.rows.length, 1);
    assert.equal(state.createCalls, 2);
  });
});

test("a lost-response retry returns the original entry without overwriting or reviving it", async (t) => {
  const { app, state } = installModels(t);
  await withServer(app, async (url) => {
    const first = await post(url, journal("offline-2", "first title"));
    const original = await first.json();
    state.rows[0].title = "newer title";
    state.rows[0].deleted = true;
    const retry = await post(url, journal("offline-2", "stale retry payload"));
    assert.equal(retry.status, 200);
    const replay = await retry.json();
    assert.equal(replay._id, original._id);
    assert.equal(replay.title, "newer title");
    assert.equal(replay.deleted, true);
  });
  assert.equal(state.createCalls, 1);
  assert.equal(state.rows.length, 1);
});

test("the same clientId remains scoped to the authenticated owner", async (t) => {
  const { app, state } = installModels(t);
  await withServer(app, async (url) => {
    const first = await post(url, journal("device-key", "owner"), OWNER);
    const second = await post(url, journal("device-key", "other"), OTHER);
    const spoofed = await post(url, {
      ...journal("spoofed-key", "body identity is ignored"),
      userId: OTHER,
    }, OWNER);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(spoofed.status, 200);
    const [a, b, c] = await Promise.all([first.json(), second.json(), spoofed.json()]);
    assert.notEqual(a._id, b._id);
    assert.equal(a.userId, OWNER);
    assert.equal(b.userId, OTHER);
    assert.equal(c.userId, OWNER);
  });
  assert.equal(state.rows.length, 3);
});

test("missing and empty keys keep ordinary creates; malformed keys reject before model access", async (t) => {
  const { app, state } = installModels(t);
  await withServer(app, async (url) => {
    for (const body of [{ title: "no key" }, journal("", "empty key")]) {
      assert.equal((await post(url, body)).status, 200);
    }
    for (const body of [journal(42), null]) {
      assert.equal((await post(url, body)).status, 400);
    }
  });
  assert.equal(state.rows.length, 2);
  assert.equal(state.createCalls, 2);
  assert.equal(state.findCalls, 0);
});

test("only the exact owner/clientId duplicate is recovered; other failures stay safe", async (t) => {
  const cases = [
    { failure: Object.assign(new Error("private"), {
      code: 11000, keyPattern: { email: 1 }, keyValue: { email: "x" },
    }) },
    { failure: Object.assign(new Error("private"), {
      code: 11000, keyPattern: { userId: 1, clientId: 1 },
      keyValue: { userId: OTHER, clientId: "key" },
    }) },
    { failure: Object.assign(new Error("private"), {
      code: 11000, keyPattern: { userId: 1, clientId: 1 },
      keyValue: { userId: OWNER, clientId: "different-key" },
    }) },
    { failure: Object.assign(new Error("private"), {
      code: 11000, keyPattern: { userId: 1, clientId: 1, email: 1 },
      keyValue: { userId: OWNER, clientId: "key", email: "x" },
    }) },
    { failure: Object.assign(new Error("private"), {
      code: 11000, keyPattern: { userId: 1, clientId: 1 },
      keyValue: { userId: new mongoose.Types.ObjectId(OWNER), clientId: "key" },
    }), body: { title: "no key" }, expectedLookups: 0 },
    { failure: new Error("private storage failure") },
  ];
  for (const [index, scenario] of cases.entries()) {
    await t.test("failure case " + (index + 1), async (t) => {
      const errors = spyErrors(t);
      const { app, state } = installModels(t, { createError: scenario.failure });
      await withServer(app, async (url) => {
        const response = await post(url, scenario.body || journal("key"));
        assert.equal(response.status, 500);
        const body = await response.json();
        assert.deepEqual(body, { error: "Failed to create journal" });
        assert.doesNotMatch(JSON.stringify(body), /private/);
      });
      assert.equal(state.findCalls, scenario.expectedLookups ?? 1);
      assert.doesNotMatch(errors.join(" "), /private/);
    });
  }
});

test("a duplicate without a visible winner or with a failed reread is a safe failure", async (t) => {
  const cases = [
    { name: "winner is absent", options: { createError: duplicateError(OWNER, "key") } },
    { name: "winner reread fails", options: { createError: duplicateError(OWNER, "key"), findErrorAt: 2 } },
  ];
  for (const { name, options } of cases) {
    await t.test(name, async (t) => {
      const errors = spyErrors(t);
      const { app, state } = installModels(t, options);
      await withServer(app, async (url) => {
        const response = await post(url, journal("key"));
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), { error: "Failed to create journal" });
      });
      assert.equal(state.createCalls, 1);
      assert.doesNotMatch(errors.join(" "), /private/);
    });
  }
});

test("initial lookup failures return a safe error without creating an entry", async (t) => {
  const errors = spyErrors(t);
  const { app, state } = installModels(t, { findErrorAt: 1 });
  await withServer(app, async (url) => {
    const response = await post(url, journal("key"));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to create journal" });
  });
  assert.equal(state.createCalls, 0);
  assert.equal(state.rows.length, 0);
  assert.doesNotMatch(errors.join(" "), /private/);
});
