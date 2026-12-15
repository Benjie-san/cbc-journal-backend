const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const { createApp } = require("./src/app");
const JournalEntry = require("./src/models/JournalEntry");
const ReadingPlanDay = require("./src/models/ReadingPlanDay");
const User = require("./src/models/User");

const TEST_SECRET = "test-only-secret-that-is-long-enough-for-hmac";
const USER_A = "64b64b64b64b64b64b64b641";
const JOURNAL_ID = "64b64b64b64b64b64b64b642";
const DAY_ID = "64b64b64b64b64b64b64b643";
const testConfig = { jsonBodyLimit: "16kb", bodyLimit: "16kb" };

// jwtAuth reads the same process-level secret populated by dotenv in production.
process.env.JWT_SECRET = TEST_SECRET;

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

function backendToken(overrides = {}, options = {}) {
  return jwt.sign(
    { userId: USER_A, role: "user", tokenVersion: 0, ...overrides },
    TEST_SECRET,
    { expiresIn: "5m", ...options }
  );
}

function authorizedHeaders(token = backendToken()) {
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

function appWithTestSecret() {
  return createApp({
    config: testConfig,
    env: { JWT_SECRET: TEST_SECRET },
  });
}

test("every protected route group rejects a missing backend token", async () => {
  const app = appWithTestSecret();
  await withServer(app, async (baseUrl) => {
    const requests = [
      fetch(`${baseUrl}/me`),
      fetch(`${baseUrl}/journals`),
      fetch(`${baseUrl}/reading-plan/2026/September`),
      fetch(`${baseUrl}/auth/revoke`, { method: "POST" }),
    ];

    for (const response of await Promise.all(requests)) {
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });
});

test("invalid, expired, and revoked backend tokens are rejected", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 1 }));
  const expiredToken = jwt.sign(
    { userId: USER_A, role: "user", tokenVersion: 0 },
    TEST_SECRET,
    { expiresIn: -1 }
  );
  const app = appWithTestSecret();

  await withServer(app, async (baseUrl) => {
    for (const token of ["not-a-jwt", expiredToken, backendToken()]) {
      const response = await fetch(`${baseUrl}/journals`, {
        headers: authorizedHeaders(token),
      });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });
});

test("journal item operations always include the authenticated user id", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));

  const findOneFilters = [];
  const findOneAndUpdateFilters = [];
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    findOneFilters.push(filter);
    return null;
  });
  t.mock.method(JournalEntry, "find", async () => []);
  t.mock.method(JournalEntry, "findOneAndUpdate", async (filter) => {
    findOneAndUpdateFilters.push(filter);
    return null;
  });

  const app = appWithTestSecret();
  await withServer(app, async (baseUrl) => {
    const cases = [
      [`/journals/${JOURNAL_ID}`, { method: "GET" }],
      [`/journals/${JOURNAL_ID}/versions`, { method: "GET" }],
      [`/journals/${JOURNAL_ID}`, {
        method: "PUT",
        headers: authorizedHeaders(),
        body: JSON.stringify({ baseVersion: 1, title: "not applied" }),
      }],
      [`/journals/${JOURNAL_ID}`, { method: "DELETE" }],
      [`/journals/${JOURNAL_ID}/restore`, { method: "POST" }],
      [`/journals/${JOURNAL_ID}/permanent`, { method: "DELETE" }],
    ];

    for (const [path, init] of cases) {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: init.headers || authorizedHeaders(),
      });
      assert.equal(response.status, 404);
    }
  });

  assert.equal(findOneFilters.length, 4);
  assert.equal(findOneAndUpdateFilters.length, 2);
  for (const filter of [
    ...findOneFilters,
    ...findOneAndUpdateFilters,
  ]) {
    assert.equal(filter.userId, USER_A);
    assert.equal(filter._id, JOURNAL_ID);
  }
});

test("reading completion rejects a journal owned by another user", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));
  t.mock.method(ReadingPlanDay, "findById", async () => ({ _id: DAY_ID }));
  let journalFilter;
  t.mock.method(JournalEntry, "findOne", async (filter) => {
    journalFilter = filter;
    return null;
  });

  const app = appWithTestSecret();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/reading-plan/${DAY_ID}/complete`, {
      method: "POST",
      headers: authorizedHeaders(),
      body: JSON.stringify({ journalEntryId: JOURNAL_ID }),
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Journal entry not found" });
  });

  assert.equal(journalFilter._id, JOURNAL_ID);
  assert.equal(journalFilter.userId, USER_A);
});

test("profile and streak routes derive identity only from the token", async (t) => {
  const lookedUpUserIds = [];
  const user = {
    _id: USER_A,
    tokenVersion: 0,
    role: "user",
    longestStreak: 0,
  };
  t.mock.method(User, "findById", async (userId) => {
    lookedUpUserIds.push(String(userId));
    return user;
  });
  t.mock.method(JournalEntry, "find", async () => []);

  const app = appWithTestSecret();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/me/streak`, {
      method: "POST",
      headers: authorizedHeaders(),
      body: JSON.stringify({
        userId: "64b64b64b64b64b64b64b699",
        currentStreak: 4,
        longestStreak: 7,
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      currentStreak: 0,
      longestStreak: 0,
      lastJournalDate: null,
      streakSource: "journals-v1",
    });
  });

  assert.deepEqual(lookedUpUserIds, [USER_A, USER_A]);
  assert.equal(user.longestStreak, 0);
});

test("POST /auth/revoke revokes Firebase refresh tokens and invalidates the old backend token", async (t) => {
  const user = {
    _id: USER_A,
    firebaseUid: "firebase-user-a",
    tokenVersion: 0,
    save: async () => {},
  };
  let firebaseUid;
  let saveCalls = 0;
  user.save = async () => {
    saveCalls += 1;
  };
  t.mock.method(User, "findById", async () => user);
  const firebaseAdminPath = require.resolve("./src/firebaseAdmin");
  const previousFirebaseAdminModule = require.cache[firebaseAdminPath];
  require.cache[firebaseAdminPath] = {
    exports: {
      auth: () => ({
        revokeRefreshTokens: async (uid) => {
          firebaseUid = uid;
        },
      }),
    },
  };
  t.after(() => {
    if (previousFirebaseAdminModule) {
      require.cache[firebaseAdminPath] = previousFirebaseAdminModule;
    } else {
      delete require.cache[firebaseAdminPath];
    }
  });

  const oldToken = backendToken();
  const app = appWithTestSecret();
  await withServer(app, async (baseUrl) => {
    const revokeResponse = await fetch(`${baseUrl}/auth/revoke`, {
      method: "POST",
      headers: authorizedHeaders(oldToken),
    });
    assert.equal(revokeResponse.status, 200);
    assert.deepEqual(await revokeResponse.json(), { success: true });

    const oldTokenResponse = await fetch(`${baseUrl}/me`, {
      headers: authorizedHeaders(oldToken),
    });
    assert.equal(oldTokenResponse.status, 401);
    assert.deepEqual(await oldTokenResponse.json(), { error: "Session revoked" });
  });

  assert.equal(firebaseUid, user.firebaseUid);
  assert.equal(user.tokenVersion, 1);
  assert.equal(saveCalls, 1);
});

test("backend tokens signed with a previous JWT secret are rejected after rotation", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));
  const oldSecret = "old-test-only-secret-that-is-long-enough-for-hmac";
  const activeSecret = "new-test-only-secret-that-is-long-enough-for-hmac";
  const oldToken = jwt.sign(
    { userId: USER_A, role: "user", tokenVersion: 0 },
    oldSecret,
    { expiresIn: "5m" }
  );
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = activeSecret;
  try {
    const app = createApp({
      config: testConfig,
      env: { JWT_SECRET: activeSecret },
    });
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/me`, {
        headers: authorizedHeaders(oldToken),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: "Invalid or expired token" });
    });
  } finally {
    process.env.JWT_SECRET = previousSecret;
  }
});
