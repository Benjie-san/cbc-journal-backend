const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const { createApp } = require("./src/app");
const accountDeletion = require("./src/services/accountDeletion");
const JournalEntry = require("./src/models/JournalEntry");
const JournalVersion = require("./src/models/JournalVersion");
const User = require("./src/models/User");
const { deleteAccount } = accountDeletion;

const SECRET = "account-deletion-test-secret";
const USER_ID = "64b64b64b64b64b64b64b641";
const OTHER_USER_ID = "64b64b64b64b64b64b64b699";
const JOURNAL_A = "64b64b64b64b64b64b64b642";
const JOURNAL_B = "64b64b64b64b64b64b64b643";
const config = { jsonBodyLimit: "16kb", bodyLimit: "16kb" };
process.env.JWT_SECRET = SECRET;

async function withServer(app, callback) {
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();
  try {
    return await callback(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function token() {
  return jwt.sign({ userId: USER_ID, role: "user", tokenVersion: 0 }, SECRET, {
    expiresIn: "5m",
  });
}

function headers() {
  return { authorization: `Bearer ${token()}`, "content-type": "application/json" };
}

test("account deletion removes only owned records in retry-safe order", async () => {
  const events = [];
  const user = { _id: USER_ID, firebaseUid: "firebase-user-a" };
  const models = {
    User: {
      findById: async (id) => {
        events.push(["user.findById", id]);
        return user;
      },
      deleteOne: async (filter) => events.push(["user.deleteOne", filter]),
    },
    JournalEntry: {
      find: async (filter, projection) => {
        events.push(["journal.find", filter, projection]);
        return [{ _id: JOURNAL_A }, { _id: JOURNAL_B }];
      },
      deleteMany: async (filter) => events.push(["journal.deleteMany", filter]),
    },
    JournalVersion: {
      deleteMany: async (filter) => events.push(["version.deleteMany", filter]),
    },
    ReadingCompletion: {
      deleteMany: async (filter) => events.push(["completion.deleteMany", filter]),
    },
  };
  const firebaseAuth = {
    deleteUser: async (uid) => events.push(["firebase.deleteUser", uid]),
  };

  await deleteAccount({ userId: USER_ID, firebaseAuth, models });

  assert.deepEqual(events, [
    ["user.findById", USER_ID],
    ["journal.find", { userId: USER_ID }, { _id: 1 }],
    ["version.deleteMany", { journalId: { $in: [JOURNAL_A, JOURNAL_B] } }],
    ["completion.deleteMany", { userId: USER_ID }],
    ["journal.deleteMany", { userId: USER_ID }],
    ["firebase.deleteUser", "firebase-user-a"],
    ["user.deleteOne", { _id: USER_ID }],
  ]);
});

test("missing Firebase identity is an idempotent success, while Mongo user is last", async () => {
  const events = [];
  const models = {
    User: {
      findById: async () => ({ firebaseUid: "already-gone" }),
      deleteOne: async (filter) => events.push(["user.deleteOne", filter]),
    },
    JournalEntry: {
      find: async () => [],
      deleteMany: async (filter) => events.push(["journal.deleteMany", filter]),
    },
    JournalVersion: { deleteMany: async () => events.push(["version.deleteMany"]) },
    ReadingCompletion: {
      deleteMany: async (filter) => events.push(["completion.deleteMany", filter]),
    },
  };
  const firebaseAuth = {
    deleteUser: async () => {
      const error = new Error("not found");
      error.code = "auth/user-not-found";
      throw error;
    },
  };

  const result = await deleteAccount({ userId: USER_ID, firebaseAuth, models });
  assert.deepEqual(result, { success: true });
  assert.deepEqual(events, [
    ["completion.deleteMany", { userId: USER_ID }],
    ["journal.deleteMany", { userId: USER_ID }],
    ["user.deleteOne", { _id: USER_ID }],
  ]);
});

test("a Firebase failure preserves the Mongo user for a later retry", async () => {
  let userDeleteCalls = 0;
  const models = {
    User: {
      findById: async () => ({ firebaseUid: "firebase-user-a" }),
      deleteOne: async () => { userDeleteCalls += 1; },
    },
    JournalEntry: { find: async () => [], deleteMany: async () => {} },
    JournalVersion: { deleteMany: async () => {} },
    ReadingCompletion: { deleteMany: async () => {} },
  };
  const firebaseAuth = {
    deleteUser: async () => {
      const error = new Error("provider unavailable");
      error.code = "auth/internal-error";
      throw error;
    },
  };

  await assert.rejects(
    deleteAccount({ userId: USER_ID, firebaseAuth, models }),
    (error) => error.code === "auth/internal-error"
  );
  assert.equal(userDeleteCalls, 0);
});

test("a database failure stops deletion while the ownership record still exists", async () => {
  const events = [];
  const expectedFailure = new Error("stubbed version deletion failure");
  const models = {
    User: {
      findById: async () => ({ firebaseUid: "firebase-user-a" }),
      deleteOne: async () => events.push("user.delete"),
    },
    JournalEntry: {
      find: async () => [{ _id: JOURNAL_A }],
      deleteMany: async () => events.push("journal.delete"),
    },
    JournalVersion: {
      deleteMany: async () => {
        events.push("version.delete");
        throw expectedFailure;
      },
    },
    ReadingCompletion: {
      deleteMany: async () => events.push("completion.delete"),
    },
  };
  const firebaseAuth = {
    deleteUser: async () => events.push("firebase.delete"),
  };

  await assert.rejects(
    deleteAccount({ userId: USER_ID, firebaseAuth, models }),
    expectedFailure
  );
  assert.deepEqual(events, ["version.delete"]);
});

test("permanent journal deletion removes owned version snapshots first", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_ID, tokenVersion: 0 }));
  t.mock.method(JournalEntry, "find", async () => []);
  const events = [];
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    assert.deepEqual(filter, { _id: JOURNAL_A, userId: USER_ID });
    return { _id: JOURNAL_A };
  });
  t.mock.method(JournalVersion, "deleteMany", async (filter) => {
    events.push(["versions", filter]);
  });
  t.mock.method(JournalEntry, "deleteOne", async (filter) => {
    events.push(["journal", filter]);
  });
  const app = createApp({ config, env: { JWT_SECRET: SECRET } });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/journals/${JOURNAL_A}/permanent`, {
      method: "DELETE",
      headers: headers(),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
  });
  assert.deepEqual(events, [
    ["versions", { journalId: JOURNAL_A }],
    ["journal", { _id: JOURNAL_A, userId: USER_ID }],
  ]);
});

test("POST /auth/delete is protected and derives identity only from the token", async (t) => {
  const user = { _id: USER_ID, tokenVersion: 0 };
  t.mock.method(User, "findById", async () => user);
  let requestedUserId;
  t.mock.method(accountDeletion, "deleteAccount", async ({ userId }) => {
    requestedUserId = userId;
    return { success: true };
  });
  const app = createApp({ config, env: { JWT_SECRET: SECRET } });

  await withServer(app, async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/auth/delete`, { method: "POST" });
    assert.equal(missing.status, 401);

    const response = await fetch(`${baseUrl}/auth/delete`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ userId: OTHER_USER_ID }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
  });

  assert.equal(requestedUserId, USER_ID);
});

test("account deletion route returns a safe error without exposing provider details", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_ID, tokenVersion: 0 }));
  t.mock.method(accountDeletion, "deleteAccount", async () => {
    const error = new Error("firebase token/email should not be returned");
    error.code = "auth/internal-error";
    throw error;
  });
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args));
  const app = createApp({ config, env: { JWT_SECRET: SECRET } });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/auth/delete`, {
      method: "POST", headers: headers(), body: "{}",
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Failed to delete account" });
  });
  assert.deepEqual(logged, [["Account deletion failed:", "auth/internal-error"]]);
});
