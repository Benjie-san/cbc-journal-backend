const fs = require("node:fs");
const path = require("node:path");

const REQUIRED_KEYS = [
  "MONGODB_URI",
  "JWT_SECRET",
  "PORT",
  "JSON_BODY_LIMIT",
  "SHUTDOWN_TIMEOUT_MS",
  "FIREBASE_SERVICE_ACCOUNT_PATH",
  "CORS_ORIGIN",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "PUSH_SCHEDULER_ENABLED",
  "ESV_API_KEY",
];

const MUST_BE_EMPTY_KEYS = [
  "ESV_API_KEY",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
];

function parseEnvExample(contents) {
  const entries = new Map();
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    entries.set(key, value);
  }
  return entries;
}

function main() {
  const envExamplePath = path.join(__dirname, "..", ".env.example");
  if (!fs.existsSync(envExamplePath)) {
    console.error(`Missing .env.example at ${envExamplePath}`);
    process.exit(1);
  }

  const contents = fs.readFileSync(envExamplePath, "utf8");
  const entries = parseEnvExample(contents);
  const errors = [];

  for (const key of REQUIRED_KEYS) {
    if (!entries.has(key)) {
      errors.push(`Missing documented key in .env.example: ${key}`);
    }
  }

  if (contents.includes("-----BEGIN") || contents.includes("private_key")) {
    errors.push(".env.example appears to contain private key material.");
  }

  for (const key of MUST_BE_EMPTY_KEYS) {
    const value = entries.get(key);
    if (value) {
      errors.push(`Secret key ${key} must be empty in .env.example.`);
    }
  }

  const jwtValue = entries.get("JWT_SECRET") || "";
  if (jwtValue.length > 32 && !jwtValue.toLowerCase().includes("replace")) {
    errors.push("JWT_SECRET in .env.example looks like a real secret instead of a placeholder.");
  }

  if (errors.length > 0) {
    for (const error of errors) {
      console.error(`[check:env] ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `[check:env] OK — verified ${REQUIRED_KEYS.length} required keys and no secret material in .env.example.`
  );
}

main();
