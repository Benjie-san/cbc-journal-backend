const express = require("express");
const jwtAuth = require("../middleware/jwtAuth");
const { createEsvService, normalizeEsvQuery } = require("../services/esvService");

function createBibleRouter({ esvService } = {}) {
  const router = express.Router();
  const service = esvService || createEsvService({ apiKey: process.env.ESV_API_KEY });

  router.use(jwtAuth);

  router.get("/esv", async (req, res) => {
    const rawQuery = req.query?.q;
    if (typeof rawQuery !== "string" || !normalizeEsvQuery(rawQuery)) {
      return res.status(400).json({ error: "Invalid scripture query" });
    }

    try {
      const passage = await service.getPassage(rawQuery);
      return res.json(passage);
    } catch (err) {
      if (err?.status === 400) {
        return res.status(400).json({ error: err.message });
      }
      if (err?.status === 429) {
        if (err.retryAfter) {
          res.setHeader("Retry-After", err.retryAfter);
        }
        return res.status(429).json({
          error: err.message,
          code: err.code || "ESV_RATE_LIMITED",
        });
      }
      console.error(`[bible] ESV request failed (${err?.code || err?.name || "Error"})`);
      return res.status(503).json({
        error: "ESV translation is currently unavailable",
        code: "ESV_UNAVAILABLE",
      });
    }
  });

  return router;
}

module.exports = { createBibleRouter };
