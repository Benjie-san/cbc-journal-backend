const fs = require("node:fs");
const path = require("node:path");

const CONTENT_DIR = __dirname;
const PAGE_FILES = Object.freeze({
  about: "about.json",
  tutorial: "tutorial.json",
});

const ALLOWED_ABOUT_ICONS = new Set([
  "document-text-outline",
  "shield-checkmark-outline",
  "link-outline",
  "information-circle-outline",
]);

function isSafeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateAppConfig(data) {
  if (!data || typeof data !== "object") {
    throw new Error("appConfig must be an object");
  }
  if (!isNonEmptyString(data.version)) {
    throw new Error("appConfig.version must be a non-empty string");
  }

  const rp = data.readingPlan;
  if (!rp || typeof rp !== "object") {
    throw new Error("appConfig.readingPlan must be an object");
  }
  if (
    !Array.isArray(rp.years) ||
    rp.years.length === 0 ||
    !rp.years.every((y) => Number.isInteger(y) && y >= 2000 && y <= 2100)
  ) {
    throw new Error("appConfig.readingPlan.years must be a non-empty array of valid years");
  }
  if (!rp.yearTitles || typeof rp.yearTitles !== "object") {
    throw new Error("appConfig.readingPlan.yearTitles must be an object");
  }
  if (!rp.monthlyMarkers || typeof rp.monthlyMarkers !== "object") {
    throw new Error("appConfig.readingPlan.monthlyMarkers must be an object");
  }

  const legal = data.legal;
  if (!legal || typeof legal !== "object") {
    throw new Error("appConfig.legal must be an object");
  }
  if (!isSafeHttpsUrl(legal.termsUrl)) {
    throw new Error("appConfig.legal.termsUrl must be a valid https URL");
  }
  if (!isSafeHttpsUrl(legal.privacyUrl)) {
    throw new Error("appConfig.legal.privacyUrl must be a valid https URL");
  }

  const support = data.support;
  if (!support || typeof support !== "object") {
    throw new Error("appConfig.support must be an object");
  }
  if (!isNonEmptyString(support.feedbackEmail) || !support.feedbackEmail.includes("@")) {
    throw new Error("appConfig.support.feedbackEmail must be a valid email address");
  }
  if (!isNonEmptyString(support.feedbackSubject)) {
    throw new Error("appConfig.support.feedbackSubject must be a non-empty string");
  }

  return data;
}

function validateAboutPage(data) {
  if (!data || typeof data !== "object") {
    throw new Error("about page must be an object");
  }
  if (!isNonEmptyString(data.version)) {
    throw new Error("about.version must be a non-empty string");
  }
  if (!Array.isArray(data.sections) || data.sections.length === 0) {
    throw new Error("about.sections must be a non-empty array");
  }

  for (const section of data.sections) {
    if (!section || typeof section !== "object") {
      throw new Error("about section must be an object");
    }
    if (!isNonEmptyString(section.id) || !isNonEmptyString(section.title)) {
      throw new Error("about section requires non-empty id and title");
    }
    if (section.type === "links") {
      if (!Array.isArray(section.links) || section.links.length === 0) {
        throw new Error(`about section ${section.id} requires non-empty links`);
      }
      for (const link of section.links) {
        if (
          !link ||
          !isNonEmptyString(link.id) ||
          !isNonEmptyString(link.title) ||
          !isSafeHttpsUrl(link.url) ||
          !ALLOWED_ABOUT_ICONS.has(link.icon)
        ) {
          throw new Error(`about section ${section.id} contains an invalid link`);
        }
      }
    } else if (section.type === "text") {
      if (!isNonEmptyString(section.body)) {
        throw new Error(`about section ${section.id} requires non-empty body`);
      }
    } else if (section.type === "table") {
      if (
        !Array.isArray(section.rows) ||
        section.rows.length === 0 ||
        !section.rows.every(
          (row) => Array.isArray(row) && row.every((cell) => typeof cell === "string")
        )
      ) {
        throw new Error(`about section ${section.id} requires valid table rows`);
      }
    } else {
      throw new Error(`about section ${section.id} has unknown type`);
    }
  }

  return data;
}

function validateTutorialPage(data) {
  if (!data || typeof data !== "object") {
    throw new Error("tutorial page must be an object");
  }
  if (!isNonEmptyString(data.version)) {
    throw new Error("tutorial.version must be a non-empty string");
  }
  if (!Array.isArray(data.sections) || data.sections.length === 0) {
    throw new Error("tutorial.sections must be a non-empty array");
  }

  for (const section of data.sections) {
    if (
      !section ||
      typeof section !== "object" ||
      !isNonEmptyString(section.id) ||
      !isNonEmptyString(section.title) ||
      !isNonEmptyString(section.body)
    ) {
      throw new Error("tutorial section requires non-empty id, title, and body");
    }
  }

  return data;
}

function readJsonFile(fileName) {
  const fullPath = path.join(CONTENT_DIR, fileName);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function getAppConfig() {
  return validateAppConfig(readJsonFile("appConfig.json"));
}

function getContentPage(slug) {
  if (typeof slug !== "string" || !Object.prototype.hasOwnProperty.call(PAGE_FILES, slug)) {
    return null;
  }
  const data = readJsonFile(PAGE_FILES[slug]);
  if (slug === "about") return validateAboutPage(data);
  if (slug === "tutorial") return validateTutorialPage(data);
  return null;
}

module.exports = {
  isSafeHttpsUrl,
  validateAppConfig,
  validateAboutPage,
  validateTutorialPage,
  getAppConfig,
  getContentPage,
};
