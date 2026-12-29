const ESV_API_URL = "https://api.esv.org/v3/passage/text/";
const ESV_COPYRIGHT_TEXT =
  "Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.";

const MAX_QUERY_LENGTH = 120;
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_CACHED_VERSES = 250;
const MAX_ALLOWED_CACHED_VERSES = 500;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;

function createServiceError(status, code, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function normalizeEsvQuery(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw
    .trim()
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\s+/g, " ");

  if (!normalized) return null;
  if (normalized.length > MAX_QUERY_LENGTH) return null;
  if (normalized.toLowerCase().startsWith("sermon notes")) return null;
  if (!/[A-Za-z]/.test(normalized)) return null;

  return normalized;
}

function formatEsvPassagesToLines(passages) {
  if (!Array.isArray(passages)) return [];
  const lines = [];

  for (const passage of passages) {
    if (typeof passage !== "string") continue;
    const cleaned = passage
      .replace(/\s*\(ESV\)\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleaned) continue;

    const segments = cleaned.split(/(?=\[\d+\]\s*)/);
    for (const rawSegment of segments) {
      const segment = rawSegment.trim();
      if (!segment) continue;
      const match = segment.match(/^\[(\d+)\]\s*(.*)$/);
      if (match) {
        const line = `${match[1]} ${match[2].trim()}`.trim();
        if (line) lines.push(line);
      } else {
        lines.push(segment);
      }
    }
  }

  return lines;
}

function countVersesFromParsed(parsed, fallbackLineCount) {
  let total = 0;

  if (Array.isArray(parsed)) {
    for (const range of parsed) {
      if (
        Array.isArray(range) &&
        range.length === 2 &&
        Number.isInteger(range[0]) &&
        Number.isInteger(range[1]) &&
        Math.floor(range[0] / 1000) === Math.floor(range[1] / 1000) &&
        range[1] >= range[0]
      ) {
        total += range[1] - range[0] + 1;
      } else {
        total += Math.max(fallbackLineCount, 1);
      }
    }
  }

  return Math.max(total, fallbackLineCount);
}

function createEsvService({
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxCachedVerses = DEFAULT_MAX_CACHED_VERSES,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now = () => Date.now(),
} = {}) {
  const cleanApiKey = String(apiKey || "").trim();
  const verseCap = Math.min(maxCachedVerses, MAX_ALLOWED_CACHED_VERSES);
  const cache = new Map();
  const inFlight = new Map();
  let totalCachedVerses = 0;

  function deleteCacheEntry(key) {
    const existing = cache.get(key);
    if (!existing) return;
    totalCachedVerses = Math.max(0, totalCachedVerses - existing.verseCount);
    cache.delete(key);
  }

  function evictExpired(currentTime) {
    for (const [key, entry] of cache.entries()) {
      if (entry.expiresAt <= currentTime) {
        deleteCacheEntry(key);
      }
    }
  }

  function setCacheEntry(key, value, verseCount) {
    if (verseCap <= 0 || verseCount <= 0 || verseCount > verseCap) return;
    const currentTime = now();
    evictExpired(currentTime);
    deleteCacheEntry(key);

    while (totalCachedVerses + verseCount > verseCap && cache.size > 0) {
      const oldestKey = cache.keys().next().value;
      deleteCacheEntry(oldestKey);
    }

    cache.set(key, {
      value,
      verseCount,
      expiresAt: currentTime + cacheTtlMs,
    });
    totalCachedVerses += verseCount;
  }

  async function fetchFromUpstream(normalized) {
    const params = new URLSearchParams({
      q: normalized,
      "include-passage-references": "false",
      "include-verse-numbers": "true",
      "include-first-verse-numbers": "true",
      "include-footnotes": "false",
      "include-headings": "false",
      "include-short-copyright": "true",
      "indent-poetry": "false",
      "indent-paragraphs": "0",
      "indent-declares": "0",
      "indent-psalm-doxology": "0",
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;

    try {
      response = await fetchImpl(`${ESV_API_URL}?${params.toString()}`, {
        headers: {
          Authorization: `Token ${cleanApiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
    } catch {
      throw createServiceError(
        503,
        "ESV_UNAVAILABLE",
        "ESV translation is currently unavailable"
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 429) {
      const retryAfter = response.headers?.get?.("retry-after") || null;
      throw createServiceError(
        429,
        "ESV_RATE_LIMITED",
        "ESV API rate limit reached",
        { retryAfter }
      );
    }

    if (!response.ok) {
      throw createServiceError(
        503,
        "ESV_UNAVAILABLE",
        "ESV translation is currently unavailable"
      );
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw createServiceError(
        503,
        "ESV_UNAVAILABLE",
        "ESV translation is currently unavailable"
      );
    }

    const passages = Array.isArray(data?.passages) ? data.passages : [];
    const lines = formatEsvPassagesToLines(passages);
    const result = {
      query: normalized,
      canonical: typeof data?.canonical === "string" ? data.canonical : "",
      lines,
      translation: "ESV",
      shortCopyright: "(ESV)",
      copyright: ESV_COPYRIGHT_TEXT,
    };

    if (lines.length > 0) {
      const verseCount = countVersesFromParsed(data?.parsed, lines.length);
      setCacheEntry(normalized.toLowerCase(), result, verseCount);
    }

    return result;
  }

  async function getPassage(rawQuery) {
    const normalized = normalizeEsvQuery(rawQuery);
    if (!normalized) {
      throw createServiceError(400, "INVALID_QUERY", "Invalid scripture query");
    }

    const cacheKey = normalized.toLowerCase();
    const cached = cache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > now()) {
        // Refresh LRU order.
        cache.delete(cacheKey);
        cache.set(cacheKey, cached);
        return cached.value;
      }
      deleteCacheEntry(cacheKey);
    }

    if (!cleanApiKey) {
      throw createServiceError(
        503,
        "ESV_UNAVAILABLE",
        "ESV translation is currently unavailable"
      );
    }

    if (inFlight.has(cacheKey)) {
      return inFlight.get(cacheKey);
    }

    const promise = fetchFromUpstream(normalized).finally(() => {
      inFlight.delete(cacheKey);
    });
    inFlight.set(cacheKey, promise);
    return promise;
  }

  return {
    getPassage,
  };
}

module.exports = {
  ESV_COPYRIGHT_TEXT,
  countVersesFromParsed,
  createEsvService,
  formatEsvPassagesToLines,
  normalizeEsvQuery,
};
