"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const LOCAL_URI = "mongodb://127.0.0.1:27017";
const ROOT = path.resolve(__dirname, "..");
const MONTHS = Object.freeze([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]);
const FIELDS = ["year", "month", "date", "order", "verse", "isSermonNotes"];
const REFERENCE = /^(?:[1-3]\s+)?[A-Za-z]+(?:\s+[A-Za-z]+)*\s+[1-9]\d*:[1-9]\d*(?:\s*[-\u2013\u2014\u2212]\s*[1-9]\d*)?(?:\s*,\s*[1-9]\d*(?:\s*[-\u2013\u2014\u2212]\s*[1-9]\d*)?)*$/;

class ImportError extends Error {
  constructor(message) { super(message); this.name = "ImportError"; }
}

function check(condition, message) {
  if (!condition) throw new ImportError(message);
}

function validatePlan(plan, year) {
  check(Number.isInteger(year) && year >= 1000 && year <= 9999, "Year must be four digits.");
  check(plan && typeof plan === "object" && !Array.isArray(plan), "Plan must be a month object.");
  check(JSON.stringify(Object.keys(plan)) === JSON.stringify(MONTHS), "Plan must contain January through December in order, with no extra keys.");
  const days = [];
  for (let m = 0; m < MONTHS.length; m++) {
    const month = MONTHS[m];
    const rows = plan[month];
    const length = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    check(Array.isArray(rows) && rows.length === length, month + " has an incorrect day count.");
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const label = month + " " + (i + 1);
      check(row && typeof row === "object" && !Array.isArray(row), label + " must be an object.");
      check(Object.keys(row).length === 4 && ["id", "date", "month", "verse"].every(k => Object.hasOwn(row, k)), label + " has an invalid row schema.");
      check(Number.isInteger(row.id) && row.id === days.length, label + " has a non-sequential ID.");
      check(Number.isInteger(row.date) && row.date === i + 1 && row.month === month, label + " has an invalid date/month mapping.");
      check(typeof row.verse === "string" && row.verse.length > 0 && row.verse.trim() === row.verse, label + " has a blank or untrimmed reading.");
      const sermon = row.verse === "Sermon Notes";
      check(sermon === (new Date(Date.UTC(year, m, i + 1)).getUTCDay() === 0), label + " has an incorrect Sunday marker.");
      check(sermon || REFERENCE.test(row.verse), label + " has invalid reference syntax.");
      if (!sermon) {
        for (const selection of row.verse.split(":")[1].split(",")) {
          const limits = selection.trim().split(/[-\u2013\u2014\u2212]/).map(Number);
          check(limits[0] <= limits[limits.length - 1], label + " has a reversed verse range.");
        }
      }
      days.push({ year, month, date: row.date, order: row.id, verse: row.verse, isSermonNotes: sermon });
    }
  }
  return days;
}

function readSource(options) {
  check(typeof options.file === "string" && path.basename(options.file) === options.year + ".json", "Input must be the explicit matching year JSON file.");
  check(typeof options.sha256 === "string" && /^[a-f\d]{64}$/i.test(options.sha256), "An explicit reviewed SHA-256 is required.");
  let bytes;
  try { bytes = fs.readFileSync(options.file); }
  catch { throw new ImportError("Cannot read the selected year JSON file."); }
  const sha256 = createHash("sha256").update(bytes).digest("hex").toUpperCase();
  check(sha256 === options.sha256.toUpperCase(), "Input SHA-256 does not match the reviewed file.");
  let plan;
  try { plan = JSON.parse(bytes.toString("utf8")); }
  catch { throw new ImportError("Input is not valid JSON."); }
  return { days: validatePlan(plan, options.year), sha256 };
}

function guardOptions(options) {
  check(options.uri === LOCAL_URI, "This importer requires the explicit local URI mongodb://127.0.0.1:27017 without a database path or credentials.");
  check(typeof options.database === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(options.database), "An explicit database name is required.");
  check(!["admin", "config", "local"].includes(options.database.toLowerCase()), "System databases are not import targets.");
  check(Number.isInteger(options.year) && options.year >= 1000 && options.year <= 9999, "Year must be four digits.");
  check(options.apply === undefined || typeof options.apply === "boolean", "Apply must be an explicit boolean.");
  if (options.apply) {
    check(options.confirmDatabase === options.database, "Apply requires --confirm-database matching the target database.");
    check(options.database.toLowerCase() !== "journal" || options.allowProduction === true, "Production apply additionally requires --allow-production after separate approval.");
    check(Number.isInteger(options.expectInserts) && options.expectInserts >= 0 && options.expectInserts <= 366, "Apply requires --expect-inserts from the reviewed dry run.");
    check(typeof options.manifest === "string" && options.manifest.length > 0, "Apply requires a new --manifest path outside the repository.");
    let parent;
    try { parent = fs.realpathSync(path.dirname(path.resolve(options.manifest))); }
    catch { throw new ImportError("Manifest parent directory must already exist."); }
    const relative = path.relative(fs.realpathSync(ROOT), path.join(parent, path.basename(options.manifest)));
    check(relative.startsWith(".." + path.sep) || path.isAbsolute(relative), "Keep import manifests outside the repository.");
  }
}

function parseArgs(args) {
  if (args.length === 1 && args[0] === "--help") return { help: true };
  const names = {
    "--year": "year", "--file": "file", "--uri": "uri", "--database": "database",
    "--sha256": "sha256", "--manifest": "manifest", "--expect-inserts": "expectInserts",
    "--confirm-database": "confirmDatabase",
  };
  const flags = { "--apply": "apply", "--dry-run": "dryRun", "--allow-production": "allowProduction" };
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const valueOption = Object.hasOwn(names, arg);
    const flagOption = Object.hasOwn(flags, arg);
    const key = valueOption ? names[arg] : flagOption ? flags[arg] : undefined;
    check(key && !Object.hasOwn(options, key), "Unknown or repeated command-line option.");
    if (flagOption) options[key] = true;
    else {
      check(typeof args[i + 1] === "string" && !args[i + 1].startsWith("--") && args[i + 1].length > 0, arg + " requires a value.");
      options[key] = args[++i];
    }
  }
  check(!(options.apply && options.dryRun), "Choose apply or dry-run, not both.");
  check(typeof options.year === "string" && /^\d{4}$/.test(options.year), "An explicit --year is required.");
  options.year = Number(options.year);
  if (options.expectInserts !== undefined) {
    check(/^\d+$/.test(options.expectInserts), "Expected insert count must be a nonnegative integer.");
    options.expectInserts = Number(options.expectInserts);
  }
  if (typeof options.file === "string") options.file = path.resolve(options.file);
  if (typeof options.manifest === "string") options.manifest = path.resolve(options.manifest);
  options.apply = options.apply === true;
  guardOptions(options);
  return options;
}

const keyOf = row => row.month + "|" + row.date;
const matches = (row, desired) => FIELDS.every(field => row[field] === desired[field]);

function compareRows(days, existing) {
  const desired = new Map(days.map(row => [keyOf(row), row]));
  const current = new Map();
  const conflicts = [];
  for (const row of existing) {
    const key = keyOf(row);
    if (current.has(key) || !desired.has(key) || !matches(row, desired.get(key))) conflicts.push(key);
    current.set(key, row);
  }
  return { current, missing: days.filter(row => !current.has(keyOf(row))), conflicts };
}

function requireDateIndex(indexes) {
  check(indexes.some(index => index.unique === true && !index.sparse && !index.partialFilterExpression &&
    (!index.collation || index.collation.locale === "simple") &&
    JSON.stringify(index.key) === JSON.stringify({ year: 1, month: 1, date: 1 })),
  "The target needs the nonpartial unique (year, month, date) index; this importer never creates indexes.");
}

function appendEvent(fd, event) {
  fs.writeFileSync(fd, JSON.stringify(event) + "\n");
  fs.fsyncSync(fd);
}

async function runImport(db, options) {
  guardOptions(options);
  check(db.databaseName === options.database, "Connected database identity does not match the explicit target.");
  const source = readSource(options);
  const collection = db.collection("readingplandays");
  requireDateIndex(await collection.listIndexes().toArray());
  // Include the common malformed string representation so it causes a conflict
  // rather than creating a second logical year beside numeric year rows.
  const yearFilter = { year: { $in: [options.year, String(options.year)] } };
  const before = await collection.find(yearFilter).toArray();
  const proposal = compareRows(source.days, before);
  check(proposal.conflicts.length === 0, "Existing target-year rows conflict with the input (" + proposal.conflicts.length + " date mappings); no import was started.");
  const report = {
    mode: options.apply ? "apply" : "dry-run", target: { uri: LOCAL_URI, database: options.database, collection: "readingplandays" },
    year: options.year, sourceSha256: source.sha256, rows: source.days.length,
    plannedInserts: proposal.missing.length, skipped: before.length, inserted: 0, modified: 0,
  };
  if (!options.apply) return report;
  check(proposal.missing.length === options.expectInserts, "Insert count changed from --expect-inserts; review a fresh dry run.");
  const { ObjectId } = require("mongoose").mongo;
  const now = new Date();
  const documents = proposal.missing.map(row => ({ _id: new ObjectId(), ...row, createdAt: now, updatedAt: now }));
  const fd = fs.openSync(options.manifest, "wx", 0o600);
  const insertedIds = [];
  try {
    appendEvent(fd, { status: "prepared", runId: randomUUID(), at: now.toISOString(), ...report,
      candidates: documents.map(row => ({ id: row._id.toHexString(), month: row.month, date: row.date })) });
    for (const document of documents) {
      const filter = { year: document.year, month: document.month, date: document.date };
      let result;
      try { result = await collection.updateOne(filter, { $setOnInsert: document }, { upsert: true }); }
      catch (error) {
        if (error.code !== 11000) throw error;
        const raced = await collection.findOne(filter);
        check(raced && matches(raced, document), "A concurrent insert conflicts with a planned date; inspect the manifest before retrying.");
        report.skipped++;
        continue;
      }
      check(result.acknowledged === true && result.modifiedCount === 0, "Unexpected write acknowledgement; inspect the manifest before retrying.");
      if (result.upsertedCount === 1) {
        check(String(result.upsertedId) === String(document._id), "Unexpected inserted identity; inspect the manifest.");
        insertedIds.push(document._id.toHexString());
      } else {
        const raced = await collection.findOne(filter);
        check(result.matchedCount === 1 && raced && matches(raced, document), "A concurrent record conflicts with a planned date; inspect the manifest before retrying.");
        report.skipped++;
      }
    }
    const after = await collection.find(yearFilter).toArray();
    const verified = compareRows(source.days, after);
    check(verified.missing.length === 0 && verified.conflicts.length === 0 && after.length === source.days.length, "Post-import verification failed; inspect the manifest.");
    for (const row of before) check(String(verified.current.get(keyOf(row))._id) === String(row._id), "An existing identity changed during import; inspect the manifest.");
    for (const row of documents.filter(row => insertedIds.includes(row._id.toHexString()))) {
      check(String(verified.current.get(keyOf(row))._id) === String(row._id), "An inserted identity changed during import; inspect the manifest.");
    }
    report.inserted = insertedIds.length;
    report.manifest = path.resolve(options.manifest);
    appendEvent(fd, { status: "complete", at: new Date().toISOString(), ...report, insertedIds });
    return report;
  } catch (error) {
    try { appendEvent(fd, { status: "failed", at: new Date().toISOString(), acknowledgedInsertedIds: insertedIds,
      error: { name: error.name, code: error.code || null } }); } catch { /* The durable prepared event still lists candidate IDs. */ }
    throw error;
  } finally { fs.closeSync(fd); }
}

module.exports = { ImportError, LOCAL_URI, MONTHS, validatePlan, readSource, guardOptions, parseArgs, compareRows, requireDateIndex, runImport };
