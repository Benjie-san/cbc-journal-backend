const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Mongoose accepts a few non-ObjectId values in some versions. API identifiers
// are deliberately stricter so malformed input never reaches a query cast.
function isObjectId(value) {
  return typeof value === "string" && OBJECT_ID_RE.test(value);
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && Number.isSafeInteger(value) && value >= 0;
}

function isDateKey(value) {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function validateAuthBody(body) {
  if (!isPlainObject(body)) return "Request body must be an object";
  if (body.idToken === undefined) return "Missing idToken";
  if (typeof body.idToken !== "string" || !body.idToken.trim()) {
    return "idToken must be a non-empty string";
  }
  return null;
}

function validateStreakBody(body) {
  if (!isPlainObject(body)) return "Request body must be an object";
  for (const field of ["currentStreak", "longestStreak"]) {
    if (body[field] !== undefined && !isNonNegativeInteger(body[field])) {
      return `${field} must be a non-negative integer`;
    }
  }
  if (body.lastJournalDate !== undefined &&
      body.lastJournalDate !== null &&
      !isDateKey(body.lastJournalDate)) {
    return "lastJournalDate must be a YYYY-MM-DD date or null";
  }
  return null;
}

function validateJournalBody(body, { requireBaseVersion = false } = {}) {
  if (!isPlainObject(body)) return "Request body must be an object";

  for (const field of ["title", "scriptureRef", "passageRef", "clientId"]) {
    if (body[field] !== undefined && typeof body[field] !== "string") {
      return `${field} must be a string`;
    }
  }

  if (body.activityDay !== undefined && !isDateKey(body.activityDay)) {
    return "activityDay must be a YYYY-MM-DD date";
  }

  if (body.planDayKey !== undefined && !isDateKey(body.planDayKey)) {
    return "planDayKey must be a YYYY-MM-DD date";
  }

  if (body.tags !== undefined &&
      (!Array.isArray(body.tags) || body.tags.some((tag) => typeof tag !== "string"))) {
    return "tags must be an array of strings";
  }

  if (body.content !== undefined) {
    if (!isPlainObject(body.content)) return "content must be an object";
    for (const field of ["question", "observation", "application", "prayer"]) {
      if (body.content[field] !== undefined && typeof body.content[field] !== "string") {
        return `content.${field} must be a string`;
      }
    }
  }

  if (requireBaseVersion && !isNonNegativeInteger(body.baseVersion)) {
    return "baseVersion must be a non-negative integer";
  }
  if (!requireBaseVersion && body.baseVersion !== undefined &&
      !isNonNegativeInteger(body.baseVersion)) {
    return "baseVersion must be a non-negative integer";
  }
  return null;
}

function validateCompletionBody(body) {
  if (!isPlainObject(body)) return "Request body must be an object";
  if (!isObjectId(body.journalEntryId)) {
    return "journalEntryId must be a valid MongoDB identifier";
  }
  return null;
}

function invalid(res, message) {
  return res.status(400).json({ error: message });
}

module.exports = {
  isPlainObject,
  isObjectId,
  isNonNegativeInteger,
  isDateKey,
  validateAuthBody,
  validateStreakBody,
  validateJournalBody,
  validateCompletionBody,
  invalid,
};
