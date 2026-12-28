"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const api = require("./scripts/readingPlanImport");

const DB = "journal_brp_test_2027";
const FIRST_SUNDAY = {
  2027: [3, 7, 7, 4, 2, 6, 4, 1, 5, 3, 7, 5],
  2024: [7, 4, 3, 7, 5, 2, 7, 4, 1, 6, 3, 1],
};
function planFor(year = 2027) {
  const lengths = [31, year === 2024 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let id = 0;
  return Object.fromEntries(api.MONTHS.map((month, m) => [month, Array.from({ length: lengths[m] }, (_, i) => ({
    id: id++, date: i + 1, month,
    verse: i + 1 >= FIRST_SUNDAY[year][m] && (i + 1 - FIRST_SUNDAY[year][m]) % 7 === 0 ? "Sermon Notes" : "John 3:16",
  }))]));
}
function fixture(t) {
  const base = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base, "cbc-import-unit-"));
  t.after(() => {
    assert.equal(path.dirname(dir), base);
    assert.ok(path.basename(dir).startsWith("cbc-import-unit-"));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, "2027.json");
  const bytes = JSON.stringify(planFor());
  fs.writeFileSync(file, bytes);
  return { dir, year: 2027, file, uri: api.LOCAL_URI, database: DB,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    manifest: path.join(dir, "first.jsonl"), confirmDatabase: DB, expectInserts: 365, apply: true };
}

// Minimal collection double for offline race/error tests. Real MongoDB is used
// separately for the isolated import rehearsal, not by this unit suite.
function database(rows = [], hooks = {}) {
  const state = { rows: [...rows], writes: [], collectionCalls: [] };
  const sameKey = (row, filter) => Object.entries(filter).every(([key, value]) => row[key] === value);
  const collection = {
    listIndexes() { return { toArray: async () => hooks.indexes || [{ key: { year: 1, month: 1, date: 1 }, unique: true }] }; },
    find(filter) {
      assert.deepEqual(Object.keys(filter), ["year"]);
      assert.ok(Array.isArray(filter.year.$in));
      return { toArray: async () => {
        state.reads = (state.reads || 0) + 1;
        if (hooks.find) await hooks.find(state);
        return state.rows.filter(row => filter.year.$in.includes(row.year)).map(row => ({ ...row }));
      } };
    },
    async findOne(filter) { return state.rows.find(row => sameKey(row, filter)) || null; },
    async updateOne(filter, update, options) {
      assert.deepEqual(Object.keys(filter), ["year", "month", "date"]);
      assert.deepEqual(Object.keys(update), ["$setOnInsert"]);
      assert.deepEqual(options, { upsert: true });
      state.writes.push({ filter, update, options });
      if (hooks.update) await hooks.update(state, filter, update);
      const found = state.rows.find(row => sameKey(row, filter));
      if (found) return { acknowledged: true, matchedCount: 1, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
      state.rows.push({ ...update.$setOnInsert });
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: update.$setOnInsert._id };
    },
  };
  const db = { databaseName: DB, collection(name) { state.collectionCalls.push(name); assert.equal(name, "readingplandays"); return collection; } };
  return { db, state };
}
const events = file => fs.readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));

test("validates ordered 365/366-day plans and preserves within-reading commas", () => {
  const plan = planFor();
  plan.September[28].verse = "Proverbs 17:15, 23";
  plan.December[15].verse = "Proverbs 15:8, 29";
  const rows = api.validatePlan(plan, 2027);
  assert.equal(rows.length, 365);
  assert.equal(rows.filter(row => row.isSermonNotes).length, 52);
  assert.equal(rows[271].verse, "Proverbs 17:15, 23");
  assert.equal(api.validatePlan(planFor(2024), 2024).length, 366);
});

test("rejects missing dates, wrong IDs/months, blanks, markers, malformed and reversed references", () => {
  const cases = [
    p => { delete p.February; }, p => { p.February.pop(); },
    p => { p.January[1].date = 1; }, p => { p.January[1].id = 0; },
    p => { p.January[0].month = "February"; }, p => { p.January[0].verse = " "; },
    p => { p.January[2].verse = "John 3:16"; }, p => { p.January[0].verse = "Sermon Notes"; },
    p => { p.January[0].verse = "John 3:16, Acts 2:1"; },
    p => { p.January[0].verse = "John 3:18-16"; }, p => { p.year = 2027; },
  ];
  for (const mutate of cases) { const p = planFor(); mutate(p); assert.throws(() => api.validatePlan(p, 2027), api.ImportError); }
});

test("CLI requires explicit targets and defaults to dry run without accepting legacy all-year arguments", () => {
  const args = ["--year", "2027", "--file", "2027.json", "--sha256", "a".repeat(64), "--uri", api.LOCAL_URI, "--database", DB];
  assert.equal(api.parseArgs(args).apply, false);
  assert.deepEqual(api.parseArgs(["--help"]), { help: true });
  for (const input of [[], ["2027"], [...args, "--year", "2027"], [...args, "--unknown"], [...args, "--apply", "--dry-run"], ...["constructor", "toString", "__proto__"].map(value => [...args, value])]) {
    assert.throws(() => api.parseArgs(input), api.ImportError);
  }
  for (const uri of ["mongodb://127.0.0.1:27017/journal", "mongodb://user:secret@127.0.0.1:27017", "mongodb://other-host:27017"]) {
    assert.throws(() => api.parseArgs(args.map(value => value === api.LOCAL_URI ? uri : value)), /explicit local URI/);
  }
});

test("input file name, checksum and JSON are validated offline", t => {
  const f = fixture(t);
  assert.equal(api.readSource(f).days.length, 365);
  assert.throws(() => api.readSource({ ...f, sha256: "0".repeat(64) }), /SHA-256/);
  assert.throws(() => api.readSource({ ...f, file: path.join(f.dir, "2027-monthly-themes.json") }), /matching year/);
  fs.writeFileSync(f.file, "not JSON");
  const sha256 = createHash("sha256").update("not JSON").digest("hex");
  assert.throws(() => api.readSource({ ...f, sha256 }), /not valid JSON/);
});

test("requiring entry point/helper is inert and invalid input never loads the Mongo driver", async t => {
  const module = { exports: {} }; const logs = []; let driverLoads = 0;
  const mockRequire = name => {
    if (name === "./readingPlanImport") return api;
    driverLoads++;
    throw new Error("Unexpected dependency load");
  };
  mockRequire.main = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "scripts/seedReadingPlan.js"), "utf8"), {
    require: mockRequire, module, process: { env: new Proxy({}, { get() { throw new Error("Unexpected environment read"); } }) },
    console: { log: value => logs.push(value), error: value => logs.push(value) },
  });
  assert.deepEqual(logs, []); assert.equal(driverLoads, 0);
  const f = fixture(t);
  const result = await module.exports.main(["--year", "2027", "--file", f.file, "--sha256", "0".repeat(64), "--uri", api.LOCAL_URI, "--database", DB]);
  assert.equal(result, 1); assert.equal(driverLoads, 0); assert.match(logs[0], /SHA-256/);
});

test("dry run is read-only and reports planned inserts", async t => {
  const f = fixture(t); const { db, state } = database();
  const report = await api.runImport(db, { ...f, apply: false });
  assert.equal(report.mode, "dry-run"); assert.equal(report.plannedInserts, 365);
  assert.equal(state.writes.length, 0); assert.equal(fs.existsSync(f.manifest), false);
});

test("target identity, production opt-in, counts and manifest boundaries fail before writes", async t => {
  const f = fixture(t);
  for (const options of [
    { ...f, confirmDatabase: "wrong" }, { ...f, expectInserts: undefined },
    { ...f, manifest: path.join(__dirname, "unsafe.jsonl") },
    { ...f, database: "journal", confirmDatabase: "journal" },
    { ...f, database: "JOURNAL", confirmDatabase: "JOURNAL" },
  ]) {
    const { db, state } = database(); db.databaseName = options.database;
    await assert.rejects(api.runImport(db, options), api.ImportError); assert.equal(state.writes.length, 0);
  }
  const { db, state } = database(); db.databaseName = "journal";
  await assert.rejects(api.runImport(db, f), /identity/); assert.equal(state.collectionCalls.length, 0);
  const changed = database();
  await assert.rejects(api.runImport(changed.db, { ...f, expectInserts: 364 }), /Insert count changed/);
  assert.equal(changed.state.writes.length, 0); assert.equal(fs.existsSync(f.manifest), false);
});

test("a full nonpartial unique date index is required without creating indexes", async t => {
  const f = fixture(t);
  for (const index of [
    { key: { year: 1, month: 1, date: 1 } },
    { key: { year: 1, month: 1, date: 1 }, unique: true, sparse: true },
    { key: { year: 1, month: 1, date: 1 }, unique: true, partialFilterExpression: { year: 2027 } },
  ]) {
    const { db, state } = database([], { indexes: [index] });
    await assert.rejects(api.runImport(db, { ...f, apply: false }), /unique/); assert.equal(state.writes.length, 0);
  }
});

test("conflicting, duplicated and extra target-year dates stop before any manifest or write", async t => {
  const f = fixture(t); const desired = api.readSource(f).days[0];
  for (const rows of [
    [{ _id: "conflict", ...desired, verse: "John 1:1" }],
    [{ _id: "a", ...desired }, { _id: "b", ...desired }],
    [{ _id: "extra", ...desired, date: 32 }],
  ]) {
    const { db, state } = database(rows);
    await assert.rejects(api.runImport(db, f), /conflict/);
    assert.equal(state.writes.length, 0); assert.equal(fs.existsSync(f.manifest), false);
  }
});

test("apply inserts only missing rows and rerun preserves IDs, fields and timestamps byte-for-byte", async t => {
  const f = fixture(t);
  const old = { _id: "historical", year: 2026, month: "January", date: 1, order: 0, verse: "John 3:16", isSermonNotes: false, updatedAt: "historical timestamp" };
  const { db, state } = database([old]);
  const first = await api.runImport(db, f);
  assert.equal(first.inserted, 365); assert.equal(first.modified, 0);
  const snapshot = JSON.stringify(state.rows);
  const manifest = events(f.manifest);
  assert.deepEqual(manifest.map(e => e.status), ["prepared", "complete"]);
  assert.equal(manifest[0].candidates.length, 365); assert.equal(manifest[1].insertedIds.length, 365);
  const second = await api.runImport(db, { ...f, expectInserts: 0, manifest: path.join(f.dir, "second.jsonl") });
  assert.equal(second.inserted, 0); assert.equal(second.skipped, 365); assert.equal(second.modified, 0);
  assert.equal(state.writes.length, 365); assert.equal(JSON.stringify(state.rows), snapshot);
  assert.deepEqual(state.rows[0], old);
});

test("identical pre-existing current-year rows retain their identities and timestamps", async t => {
  const f = fixture(t); const desired = api.readSource(f).days[0];
  const existing = { _id: "existing-day", ...desired, createdAt: "old-created", updatedAt: "old-updated" };
  const { db, state } = database([existing]);
  const result = await api.runImport(db, { ...f, expectInserts: 364 });
  assert.equal(result.inserted, 364); assert.equal(result.skipped, 1); assert.deepEqual(state.rows[0], existing);
});

test("existing manifest files are never overwritten and refuse before writes", async t => {
  const f = fixture(t); fs.writeFileSync(f.manifest, "keep this report");
  const { db, state } = database();
  await assert.rejects(api.runImport(db, f), { code: "EEXIST" });
  assert.equal(state.writes.length, 0); assert.equal(fs.readFileSync(f.manifest, "utf8"), "keep this report");
});

test("partial write failures preserve a durable candidate/acknowledged-ID manifest and never roll back automatically", async t => {
  const f = fixture(t);
  const { db, state } = database([], { update(s) { if (s.writes.length === 3) throw Object.assign(new Error("test-only failure"), { code: 91 }); } });
  await assert.rejects(api.runImport(db, f), /test-only failure/);
  assert.equal(state.rows.length, 2);
  const log = events(f.manifest); assert.equal(log[0].status, "prepared"); assert.equal(log[0].candidates.length, 365);
  assert.equal(log[1].status, "failed"); assert.equal(log[1].acknowledgedInsertedIds.length, 2);
});

test("concurrent identical inserts are skipped for both matched and duplicate-key results", async t => {
  for (const duplicate of [false, true]) {
    const f = fixture(t);
    const { db, state } = database([], { update(s, filter, update) {
      if (s.writes.length !== 1) return;
      s.rows.push({ ...update.$setOnInsert, _id: "another-writer" });
      if (duplicate) throw Object.assign(new Error("test-only duplicate race"), { code: 11000 });
    } });
    const result = await api.runImport(db, f);
    assert.equal(result.inserted, 364); assert.equal(result.skipped, 1); assert.equal(state.rows[0]._id, "another-writer");
  }
});

test("a late concurrent conflict stops without overwriting the competing row", async t => {
  const f = fixture(t);
  const { db, state } = database([], { update(s, filter, update) {
    if (s.writes.length === 1) s.rows.push({ ...update.$setOnInsert, _id: "competing", verse: "John 1:1" });
  } });
  await assert.rejects(api.runImport(db, f), /concurrent record conflicts/);
  assert.equal(state.writes.length, 1); assert.equal(state.rows[0].verse, "John 1:1");
  assert.equal(events(f.manifest)[1].status, "failed");
});

test("canonical manifest-parent check rejects a path resolving back inside the repository", async t => {
  const f = fixture(t);
  const realpath = fs.realpathSync;
  // Explicit filesystem double for an external junction targeting the repo.
  t.mock.method(fs, "realpathSync", value => path.resolve(value) === path.dirname(f.manifest) ? __dirname : realpath(value));
  const { db, state } = database();
  await assert.rejects(api.runImport(db, f), /outside the repository/);
  assert.equal(state.writes.length, 0);
});

test("malformed string-valued target years cause conflicts instead of duplicate logical dates", async t => {
  const f = fixture(t);
  const row = { _id: "string-year", ...api.readSource(f).days[0], year: "2027" };
  const { db, state } = database([row]);
  await assert.rejects(api.runImport(db, f), /conflict/);
  assert.equal(state.writes.length, 0);
});

test("a lost write acknowledgement leaves candidate IDs for reconciliation", async t => {
  const f = fixture(t);
  const { db, state } = database([], { update(s, filter, update) {
    if (s.writes.length === 1) {
      s.rows.push({ ...update.$setOnInsert });
      throw Object.assign(new Error("test-only lost acknowledgement"), { code: 89 });
    }
  } });
  await assert.rejects(api.runImport(db, f), /lost acknowledgement/);
  const log = events(f.manifest);
  assert.equal(state.rows.length, 1);
  assert.equal(log[0].candidates[0].id, String(state.rows[0]._id));
  assert.equal(log[1].status, "failed");
  assert.deepEqual(log[1].acknowledgedInsertedIds, []);
});

test("prepared-manifest durability failure stops before any database write", async t => {
  const f = fixture(t); const { db, state } = database();
  // Explicit filesystem failure double; no MongoDB connection is made.
  t.mock.method(fs, "fsyncSync", () => { throw new Error("test-only manifest flush failure"); });
  await assert.rejects(api.runImport(db, f), /manifest flush failure/);
  assert.equal(state.writes.length, 0);
});

test("post-import identity replacement fails verification and retains the manifest", async t => {
  const f = fixture(t);
  const row = { _id: "original", ...api.readSource(f).days[0] };
  const { db } = database([row], { find(s) { if (s.reads === 2) s.rows[0]._id = "external-replacement"; } });
  await assert.rejects(api.runImport(db, { ...f, expectInserts: 364 }), /existing identity changed/);
  assert.equal(events(f.manifest)[1].status, "failed");
});
