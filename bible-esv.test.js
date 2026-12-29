const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const { createApp } = require("./src/app");
const User = require("./src/models/User");
const {
  ESV_COPYRIGHT_TEXT,
  createEsvService,
  formatEsvPassagesToLines,
  normalizeEsvQuery,
} = require("./src/services/esvService");

const TEST_SECRET = "test-only-esv-secret-that-is-long-enough-for-hmac";
const USER_A = "64b64b64b64b64b64b64b641";
const TEST_API_KEY = "unit-test-only-dummy-esv-key";
const testConfig = { jsonBodyLimit: "16kb", bodyLimit: "16kb" };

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

function backendToken() {
  return jwt.sign(
    { userId: USER_A, role: "user", tokenVersion: 0 },
    TEST_SECRET,
    { expiresIn: "5m" }
  );
}

function authHeaders() {
  return { authorization: `Bearer ${backendToken()}` };
}

function jsonResponse(body, status = 200, headers = {}) {
  const headerMap = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headerMap.get(name.toLowerCase()) ?? null },
    async json() {
      return body;
    },
  };
}

test("GET /bible/esv rejects missing and invalid JWT with 401 and no-store", async () => {
  const app = createApp({
    config: testConfig,
    env: { JWT_SECRET: TEST_SECRET },
    esvService: createEsvService({ apiKey: TEST_API_KEY }),
  });

  await withServer(app, async (baseUrl) => {
    for (const headers of [{}, { authorization: "Bearer not-a-valid-jwt" }]) {
      const response = await fetch(`${baseUrl}/bible/esv?q=John+1:1`, { headers });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });
});

test("GET /bible/esv rejects missing, blank, Sermon Notes, and overlong queries with 400", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));
  let upstreamCalls = 0;
  const esvService = createEsvService({
    apiKey: TEST_API_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return jsonResponse({ passages: [] });
    },
  });
  const app = createApp({
    config: testConfig,
    env: { JWT_SECRET: TEST_SECRET },
    esvService,
  });

  await withServer(app, async (baseUrl) => {
    const queries = [
      "",
      "?q=",
      "?q=%20%20%20",
      "?q=Sermon%20Notes%20-%20Jan%203",
      "?q=123:4",
      `?q=${encodeURIComponent(`John ${"1".repeat(120)}`)}`,
    ];
    for (const qs of queries) {
      const response = await fetch(`${baseUrl}/bible/esv${qs}`, {
        headers: authHeaders(),
      });
      assert.equal(response.status, 400, `expected 400 for ${qs}`);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });

  assert.equal(upstreamCalls, 0);
  assert.equal(normalizeEsvQuery("Psalm 1:1\u20136"), "Psalm 1:1-6");
});

test("formatEsvPassagesToLines formats prose, poetry, and multi-passage cleanly without duplicate (ESV)", () => {
  const prose = formatEsvPassagesToLines([
    "[1] In the beginning was the Word, and the Word was with God, and the Word was God. [2] He was in the beginning with God. (ESV)",
  ]);
  assert.deepEqual(prose, [
    "1 In the beginning was the Word, and the Word was with God, and the Word was God.",
    "2 He was in the beginning with God.",
  ]);

  const poetry = formatEsvPassagesToLines([
    "[1] Blessed is the man\nwho walks not in the counsel of the wicked,\n[2] but his delight is in the law of the LORD. (ESV)",
  ]);
  assert.deepEqual(poetry, [
    "1 Blessed is the man who walks not in the counsel of the wicked,",
    "2 but his delight is in the law of the LORD.",
  ]);

  const multi = formatEsvPassagesToLines([
    "[15] He who justifies the wicked\nare both alike an abomination to the LORD. (ESV)",
    "[23] The wicked accepts a bribe in secret\nto pervert the ways of justice. (ESV)",
  ]);
  assert.deepEqual(multi, [
    "15 He who justifies the wicked are both alike an abomination to the LORD.",
    "23 The wicked accepts a bribe in secret to pervert the ways of justice.",
  ]);
});

test("GET /bible/esv returns clean ESV payload and empty lines for unrecognized passages", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));
  const seenUrls = [];
  const seenAuth = [];
  const esvService = createEsvService({
    apiKey: TEST_API_KEY,
    fetchImpl: async (url, init) => {
      seenUrls.push(url);
      seenAuth.push(init.headers.Authorization);
      if (url.includes("Unknown")) {
        return jsonResponse({ canonical: "", parsed: [], passages: [] });
      }
      return jsonResponse({
        canonical: "Psalm 1",
        parsed: [[19001001, 19001002]],
        passages: [
          "[1] Blessed is the man\nwho walks not in the counsel of the wicked;\n\n[2] but his delight is in the law of the LORD. (ESV)",
        ],
      });
    },
  });
  const app = createApp({
    config: testConfig,
    env: { JWT_SECRET: TEST_SECRET },
    esvService,
  });

  await withServer(app, async (baseUrl) => {
    const ok = await fetch(
      `${baseUrl}/bible/esv?q=${encodeURIComponent("Psalm 1:1\u20132")}`,
      { headers: authHeaders() }
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ok.json(), {
      query: "Psalm 1:1-2",
      canonical: "Psalm 1",
      lines: [
        "1 Blessed is the man who walks not in the counsel of the wicked;",
        "2 but his delight is in the law of the LORD.",
      ],
      translation: "ESV",
      shortCopyright: "(ESV)",
      copyright: ESV_COPYRIGHT_TEXT,
    });

    const empty = await fetch(
      `${baseUrl}/bible/esv?q=${encodeURIComponent("Unknown 99:1")}`,
      { headers: authHeaders() }
    );
    assert.equal(empty.status, 200);
    const emptyBody = await empty.json();
    assert.deepEqual(emptyBody.lines, []);
    assert.equal(emptyBody.translation, "ESV");
  });

  assert.equal(seenAuth[0], `Token ${TEST_API_KEY}`);
  assert.ok(seenUrls[0].includes("q=Psalm+1%3A1-2"));
});

test("ESV service caches hits, coalesces concurrent requests, and enforces maxCachedVerses", async () => {
  let calls = 0;
  let clock = 1000;
  const service = createEsvService({
    apiKey: TEST_API_KEY,
    maxCachedVerses: 4,
    cacheTtlMs: 60_000,
    now: () => clock,
    fetchImpl: async (url) => {
      calls += 1;
      await Promise.resolve();
      if (url.includes("John+1%3A1-2")) {
        return jsonResponse({
          canonical: "John 1:1-2",
          parsed: [[43001001, 43001002]],
          passages: ["[1] One [2] Two (ESV)"],
        });
      }
      if (url.includes("John+1%3A3-5")) {
        return jsonResponse({
          canonical: "John 1:3-5",
          parsed: [[43001003, 43001005]],
          passages: ["[3] Three [4] Four [5] Five (ESV)"],
        });
      }
      return jsonResponse({
        canonical: "John 1",
        parsed: [[43001001, 43001006]],
        passages: ["[1] A [2] B [3] C [4] D [5] E [6] F (ESV)"],
      });
    },
  });

  // Concurrent identical requests coalesce into a single upstream call.
  const [a, b] = await Promise.all([
    service.getPassage("John 1:1-2"),
    service.getPassage("john 1:1–2"),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);

  // Subsequent hit is served from cache.
  await service.getPassage("John 1:1-2");
  assert.equal(calls, 1);

  // Adding 3 verses evicts the previous 2 verses to stay within maxCachedVerses=4.
  await service.getPassage("John 1:3-5");
  assert.equal(calls, 2);
  await service.getPassage("John 1:3-5");
  assert.equal(calls, 2);
  await service.getPassage("John 1:1-2");
  assert.equal(calls, 3);

  // Oversized passage (6 > 4) is returned but not cached.
  await service.getPassage("John 1:1-6");
  assert.equal(calls, 4);
  await service.getPassage("John 1:1-6");
  assert.equal(calls, 5);
});

test("GET /bible/esv maps 429, missing key, upstream 500, and network errors safely", async (t) => {
  t.mock.method(User, "findById", async () => ({ _id: USER_A, tokenVersion: 0 }));

  const cases = [
    {
      name: "upstream 429",
      service: createEsvService({
        apiKey: TEST_API_KEY,
        fetchImpl: async () => jsonResponse({}, 429, { "retry-after": "30" }),
      }),
      status: 429,
      code: "ESV_RATE_LIMITED",
      retryAfter: "30",
    },
    {
      name: "missing api key",
      service: createEsvService({ apiKey: "" }),
      status: 503,
      code: "ESV_UNAVAILABLE",
    },
    {
      name: "upstream 500",
      service: createEsvService({
        apiKey: TEST_API_KEY,
        fetchImpl: async () => jsonResponse({ error: "secret" }, 500),
      }),
      status: 503,
      code: "ESV_UNAVAILABLE",
    },
    {
      name: "network error",
      service: createEsvService({
        apiKey: TEST_API_KEY,
        fetchImpl: async () => {
          throw new Error(`boom ${TEST_API_KEY}`);
        },
      }),
      status: 503,
      code: "ESV_UNAVAILABLE",
    },
  ];

  for (const item of cases) {
    const app = createApp({
      config: testConfig,
      env: { JWT_SECRET: TEST_SECRET },
      esvService: item.service,
    });
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/bible/esv?q=John+1:1`, {
        headers: authHeaders(),
      });
      assert.equal(response.status, item.status, item.name);
      if (item.retryAfter) {
        assert.equal(response.headers.get("retry-after"), item.retryAfter);
      }
      const raw = await response.text();
      assert.equal(raw.includes(TEST_API_KEY), false, `${item.name} must not leak API key`);
      const body = JSON.parse(raw);
      assert.equal(body.code, item.code, item.name);
    });
  }
});
