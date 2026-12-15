const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const ReadingPlanDay = require("./src/models/ReadingPlanDay");
const User = require("./src/models/User");

const SECRET = "request-validation-test-secret";
const USER_ID = "64b64b64b64b64b64b64b641";
const VALID_ID = "64b64b64b64b64b64b64b642";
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
  return {
    authorization: `Bearer ${token()}`,
    "content-type": "application/json",
  };
}

function appWithUser() {
  return createApp({ config, env: { JWT_SECRET: SECRET } });
}

test("auth rejects missing and non-string idToken without invoking Firebase", async () => {
  const app = createApp({ config, env: { JWT_SECRET: SECRET } });
  await withServer(app, async (baseUrl) => {
    for (const body of [{}, { idToken: 42 }, { idToken: "  " }, null]) {
      const response = await fetch(`${baseUrl}/auth`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, "string");
    }
  });
});

test("journal and reading-plan malformed identifiers return 400 before database calls", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_ID, tokenVersion: 0 }));
  let calls = 0;
  for (const method of ["findOne", "findOneAndUpdate", "findOneAndDelete"]) {
    t.mock.method(JournalEntry, method, async () => {
      calls += 1;
      return null;
    });
  }
  t.mock.method(ReadingPlanDay, "findById", async () => {
    calls += 1;
    return null;
  });

  const app = appWithUser();
  await withServer(app, async (baseUrl) => {
    const requests = [
      fetch(`${baseUrl}/journals/not-an-object-id`, { headers: headers() }),
      fetch(`${baseUrl}/journals/not-an-object-id/versions`, { headers: headers() }),
      fetch(`${baseUrl}/journals/not-an-object-id/versions/1/restore`, {
        method: "POST", headers: headers(),
      }),
      fetch(`${baseUrl}/journals/not-an-object-id`, {
        method: "PUT", headers: headers(), body: JSON.stringify({ baseVersion: 1 }),
      }),
      fetch(`${baseUrl}/journals/not-an-object-id`, { method: "DELETE", headers: headers() }),
      fetch(`${baseUrl}/journals/not-an-object-id/restore`, {
        method: "POST", headers: headers(),
      }),
      fetch(`${baseUrl}/journals/not-an-object-id/permanent`, {
        method: "DELETE", headers: headers(),
      }),
      fetch(`${baseUrl}/journals/${VALID_ID}/versions/not-a-version/restore`, {
        method: "POST", headers: headers(),
      }),
      fetch(`${baseUrl}/reading-plan/not-an-object-id/complete`, {
        method: "POST", headers: headers(), body: JSON.stringify({ journalEntryId: VALID_ID }),
      }),
      fetch(`${baseUrl}/reading-plan/not-a-year/September`, { headers: headers() }),
      fetch(`${baseUrl}/reading-plan/2026/Sep%40`, { headers: headers() }),
    ];
    for (const response of await Promise.all(requests)) {
      assert.equal(response.status, 400);
      assert.deepEqual(Object.keys(await response.json()), ["error"]);
    }
  });
  assert.equal(calls, 0);
});

test("a signed token with a malformed user id is rejected before user lookup", async (t) => {
  let userLookups = 0;
  t.mock.method(User, "findById", async () => {
    userLookups += 1;
    return null;
  });
  const malformedClaimToken = jwt.sign(
    { userId: "not-an-object-id", role: "user", tokenVersion: 0 },
    SECRET,
    { expiresIn: "5m" }
  );

  const app = appWithUser();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/journals`, {
      headers: {
        authorization: `Bearer ${malformedClaimToken}`,
        "content-type": "application/json",
      },
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid or expired token" });
  });
  assert.equal(userLookups, 0);
});

test("request bodies reject wrong types while accepting the mobile journal shape", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_ID, tokenVersion: 0 }));
  let created;
  t.mock.method(JournalEntry, "findOne", async () => null);
  t.mock.method(JournalEntry, "find", async () => []);
  t.mock.method(User, "updateOne", async () => ({ acknowledged: true }));
  t.mock.method(JournalEntry, "create", async (payload) => {
    created = payload;
    return payload;
  });

  const app = appWithUser();
  await withServer(app, async (baseUrl) => {
    const invalidRequests = [
      ["POST", "/journals", { title: 7 }],
      ["POST", "/journals", { tags: "prayer" }],
      ["POST", "/journals", { content: { prayer: false } }],
      ["PUT", "/journals/" + VALID_ID, { baseVersion: "1" }],
      ["POST", "/me/streak", { currentStreak: 1.5 }],
      ["POST", "/me/streak", { longestStreak: -1 }],
      ["POST", "/me/streak", { lastJournalDate: "tomorrow" }],
      ["POST", "/reading-plan/" + VALID_ID + "/complete", {}],
    ];
    for (const [method, path, body] of invalidRequests) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: headers(),
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400, path);
    }

    const response = await fetch(`${baseUrl}/journals`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        title: "Morning",
        scriptureRef: "John 3:16",
        content: { question: "q", observation: "o", application: "a", prayer: "p" },
        tags: ["faith"],
        clientId: "local-uuid-or-device-id",
      }),
    });
    assert.equal(response.status, 200);
  });
  assert.equal(created.clientId, "local-uuid-or-device-id");
  assert.deepEqual(created.tags, ["faith"]);
});

test("streak accepts omitted optional fields and valid date keys", async (t) => {
  const user = { _id: USER_ID, tokenVersion: 0, longestStreak: 0 };
  t.mock.method(User, "findById", async () => user);
  t.mock.method(JournalEntry, "find", async () => []);
  const app = appWithUser();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/me/streak`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ currentStreak: 2, longestStreak: 3, lastJournalDate: "2026-09-18" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      currentStreak: 0,
      longestStreak: 0,
      lastJournalDate: null,
      streakSource: "journals-v1",
    });
  });
});
