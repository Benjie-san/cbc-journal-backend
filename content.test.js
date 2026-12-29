const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { createApp } = require("./src/app");
const {
  isSafeHttpsUrl,
  validateAppConfig,
  validateAboutPage,
  validateTutorialPage,
} = require("./src/content/loader");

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

const testConfig = { jsonBodyLimit: "1kb", bodyLimit: "1kb" };

test("GET /content/config returns validated reading plan, legal, and support config", async () => {
  const themes2027 = JSON.parse(
    fs.readFileSync(path.join(__dirname, "data", "2027-monthly-themes.json"), "utf8")
  );
  const app = createApp({ config: testConfig });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/content/config`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");

    const body = await response.json();
    assert.equal(typeof body.version, "string");
    assert.deepEqual(body.readingPlan.years, [2024, 2025, 2026, 2027]);
    assert.ok(body.readingPlan.yearTitles["2027"].startsWith("SMARTER. WISER. PURER."));
    assert.deepEqual(body.readingPlan.monthlyMarkers["2027"], themes2027);
    assert.equal(isSafeHttpsUrl(body.legal.termsUrl), true);
    assert.equal(isSafeHttpsUrl(body.legal.privacyUrl), true);
    assert.ok(body.support.feedbackEmail.includes("@"));
  });
});

test("GET /content/pages/about returns all 11 sections including scripture copyright and 2027 updates", async () => {
  const app = createApp({ config: testConfig });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/content/pages/about`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");

    const body = await response.json();
    assert.deepEqual(
      body.sections.map((s) => s.id),
      [
        "legal",
        "scripture-copyright",
        "discipleship",
        "covenant",
        "poimen",
        "statement",
        "directory-main",
        "directory-ministry",
        "directory-nationwide",
        "song-taking-the-city",
        "song-taking-the-city-beyond",
      ]
    );
    const legal = body.sections.find((s) => s.id === "legal");
    assert.ok(legal.links.some((l) => l.id === "esv" && l.url === "https://www.esv.org"));
    const copyright = body.sections.find((s) => s.id === "scripture-copyright");
    assert.ok(copyright.body.includes("Crossway"));
    const poimen = body.sections.find((s) => s.id === "poimen");
    assert.ok(poimen.body.includes("2027"));
    assert.ok(poimen.body.includes("PURER"));
    const mainDir = body.sections.find((s) => s.id === "directory-main");
    assert.ok(mainDir.rows.some((r) => r[0] === "CBC ONLINE BROADCAST"));
    const nationwide = body.sections.find((s) => s.id === "directory-nationwide");
    assert.ok(nationwide.rows.some((r) => r[0] === "CBC MANDARIN"));
    assert.ok(!nationwide.rows.some((r) => r[0] === "CBC CALOOCAN KORONADAL"));
  });
});

test("GET /content/pages/tutorial returns updated 2027 tutorial sections", async () => {
  const app = createApp({ config: testConfig });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/content/pages/tutorial`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");

    const body = await response.json();
    assert.deepEqual(
      body.sections.map((s) => s.id),
      ["how-to-use", "best-use"]
    );
    assert.equal(body.sections[0].title, "How to Use the CBC Journal");
    assert.ok(body.sections[1].body.includes("CBC Journal 2027"));
  });
});

test("GET /content/pages rejects unknown slugs and traversal attempts with JSON 404", async () => {
  const app = createApp({ config: testConfig });

  await withServer(app, async (baseUrl) => {
    for (const slug of ["unknown", "..%2Fpackage", "ABOUT"]) {
      const response = await fetch(`${baseUrl}/content/pages/${slug}`);
      assert.equal(response.status, 404, `slug=${slug}`);
      assert.deepEqual(await response.json(), { error: "Content page not found" });
    }
  });
});

test("content validators reject unsafe URLs, empty years, and malformed sections", () => {
  assert.equal(isSafeHttpsUrl("https://example.com"), true);
  assert.equal(isSafeHttpsUrl("http://example.com"), false);
  assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);

  assert.throws(() =>
    validateAppConfig({
      version: "1",
      readingPlan: { years: [], yearTitles: {}, monthlyMarkers: {} },
      legal: { termsUrl: "https://a.example", privacyUrl: "https://b.example" },
      support: { feedbackEmail: "a@b.com", feedbackSubject: "Hi" },
    })
  );

  assert.throws(() =>
    validateAppConfig({
      version: "1",
      readingPlan: { years: [2027], yearTitles: {}, monthlyMarkers: {} },
      legal: { termsUrl: "http://a.example", privacyUrl: "https://b.example" },
      support: { feedbackEmail: "a@b.com", feedbackSubject: "Hi" },
    })
  );

  assert.throws(() =>
    validateAboutPage({
      version: "1",
      sections: [
        {
          id: "legal",
          title: "Legal",
          type: "links",
          links: [
            {
              id: "bad",
              title: "Bad",
              url: "javascript:alert(1)",
              icon: "document-text-outline",
            },
          ],
        },
      ],
    })
  );

  assert.throws(() =>
    validateTutorialPage({
      version: "1",
      sections: [{ id: "only-id", title: "Missing body" }],
    })
  );
});
