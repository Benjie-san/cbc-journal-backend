const express = require("express");
const { getAppConfig, getContentPage } = require("../content/loader");

const router = express.Router();
const SLUG_RE = /^[a-z0-9-]{1,40}$/;

router.get("/config", (_req, res) => {
  try {
    const config = getAppConfig();
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.json(config);
  } catch (err) {
    console.error("[content] Failed to load app config:", err.message);
    return res.status(500).json({ error: "Failed to load app config" });
  }
});

router.get("/pages/:slug", (req, res) => {
  const slug = req.params.slug;
  if (!SLUG_RE.test(slug)) {
    return res.status(404).json({ error: "Content page not found" });
  }
  try {
    const page = getContentPage(slug);
    if (!page) {
      return res.status(404).json({ error: "Content page not found" });
    }
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.json(page);
  } catch (err) {
    console.error(`[content] Failed to load page "${slug}":`, err.message);
    return res.status(500).json({ error: "Failed to load content page" });
  }
});

module.exports = router;
