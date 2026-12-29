const { createApp } = require("./app");
const { loadConfig } = require("./config");
const { connectDB, closeDB } = require("./db");
const { createPushService } = require("./services/pushService");

function closeHttpServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Shutdown timed out")), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function startServer(options = {}) {
  const config = options.config || loadConfig(options.env || process.env, { requireSecrets: true });
  const pushService =
    options.pushService ||
    createPushService({
      vapidPublicKey: config.vapidPublicKey,
      vapidPrivateKey: config.vapidPrivateKey,
      vapidSubject: config.vapidSubject,
    });
  const app = options.app || createApp({ config, env: options.env, pushService });
  const connectDatabase = options.connectDatabase || connectDB;
  const closeDatabase = options.closeDatabase || closeDB;
  const connectOptions = options.connectOptions || { uri: config.mongodbUri };

  await connectDatabase(connectOptions);

  let server;
  try {
    server = await new Promise((resolve, reject) => {
      const candidate = app.listen(config.port, () => resolve(candidate));
      candidate.once("error", reject);
    });
  } catch (error) {
    await closeDatabase().catch(() => {});
    throw error;
  }

  const stopPushScheduler =
    options.startPushScheduler !== false &&
    config.pushSchedulerEnabled &&
    pushService.isConfigured()
      ? pushService.startScheduler()
      : () => {};

  let shuttingDown;
  const shutdown = async (signal = "shutdown") => {
    if (shuttingDown) return shuttingDown;
    shuttingDown = (async () => {
      let exitCode = 0;
      try {
        stopPushScheduler();
        // Closing the HTTP listener first stops new work from entering the app.
        await withTimeout(
          (async () => {
            await closeHttpServer(server);
            await closeDatabase();
          })(),
          config.shutdownTimeoutMs
        );
      } catch (error) {
        exitCode = 1;
        console.error(`[server] ${signal} shutdown failed (${error?.name || "Error"})`);
      }
      return exitCode;
    })();
    return shuttingDown;
  };

  if (options.installSignalHandlers !== false) {
    const handleSignal = (signal) => {
      shutdown(signal).then((exitCode) => {
        process.exit(exitCode);
      }).catch((error) => {
        console.error(`[server] ${signal} shutdown failed (${error?.name || "Error"})`);
        process.exit(1);
      });
    };
    process.once("SIGINT", () => handleSignal("SIGINT"));
    process.once("SIGTERM", () => handleSignal("SIGTERM"));
  }

  return { app, server, shutdown, config };
}

module.exports = { closeHttpServer, startServer, withTimeout };
