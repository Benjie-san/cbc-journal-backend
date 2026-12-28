"use strict";

const { ImportError, parseArgs, readSource, runImport } = require("./readingPlanImport");

const HELP = "Usage: node scripts/seedReadingPlan.js --year 2027 --file data/2027.json " +
  "--sha256 <reviewed-file-sha256> --uri mongodb://127.0.0.1:27017 --database <database> " +
  "[--dry-run] [--apply --confirm-database <database> --expect-inserts <count> --manifest <new-external-path.jsonl>]\n" +
  "Dry run is the default. No .env file is loaded. Production apply also needs --allow-production and separate operator approval.";

async function main(args = process.argv.slice(2)) {
  let client;
  try {
    const options = parseArgs(args);
    if (options.help) { console.log(HELP); return 0; }
    readSource(options); // Fail offline before loading the driver or making a connection.
    const { MongoClient } = require("mongoose").mongo;
    client = new MongoClient(options.uri, {
      appName: "cbc-reading-plan-import", maxPoolSize: 1,
      serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000,
    });
    await client.connect();
    const report = await runImport(client.db(options.database), options);
    console.log(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    // Do not print driver errors, connection strings, credentials, or file contents.
    console.error(error instanceof ImportError ? error.message :
      "Import failed (" + error.name + (error.code ? ", code " + error.code : "") + "). Inspect any prepared manifest before retrying.");
    return 1;
  } finally { if (client) await client.close(); }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(() => {
    console.error("Import cleanup failed; inspect any prepared manifest before retrying.");
    process.exitCode = 1;
  });
}

module.exports = { main, HELP };
