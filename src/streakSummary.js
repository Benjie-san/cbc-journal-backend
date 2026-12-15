const User = require("./models/User");
const JournalEntry = require("./models/JournalEntry");
const { activityDayInManila } = require("./activityDay");
const { isDateKey } = require("./validation");

const STREAK_SOURCE = "journals-v1";
const DAY_MS = 24 * 60 * 60 * 1000;

function entryActivityDay(entry) {
  if (isDateKey(entry?.activityDay)) return entry.activityDay;
  const createdAt = entry?.createdAt instanceof Date
    ? entry.createdAt
    : typeof entry?.createdAt === "string" && entry.createdAt.trim()
      ? new Date(entry.createdAt)
      : null;
  if (!createdAt || !Number.isFinite(createdAt.getTime())) return null;
  return activityDayInManila(createdAt);
}

function isMeaningfulEntry(entry) {
  if (typeof entry?.title === "string" && entry.title.trim()) return true;
  const content = entry?.content;
  return Boolean(content && ["question", "observation", "application", "prayer"]
    .some((field) => typeof content[field] === "string" && content[field].trim()));
}

function summarizeEntries(entries, { now = new Date(), historicalBest = 0 } = {}) {
  const today = activityDayInManila(now);
  const todayEpoch = Date.parse(`${today}T00:00:00.000Z`);
  const days = new Set();
  for (const entry of entries) {
    if (entry?.deleted || !isMeaningfulEntry(entry)) continue;
    const day = entryActivityDay(entry);
    if (!day || !isDateKey(day)) continue;
    const epoch = Date.parse(`${day}T00:00:00.000Z`);
    if (!Number.isFinite(epoch) || epoch > todayEpoch) continue;
    days.add(day);
  }

  const sorted = [...days].sort();
  let longestFromJournals = 0;
  let run = 0;
  let previousEpoch = null;
  for (const day of sorted) {
    const epoch = Date.parse(`${day}T00:00:00.000Z`);
    run = previousEpoch !== null && epoch - previousEpoch === DAY_MS ? run + 1 : 1;
    longestFromJournals = Math.max(longestFromJournals, run);
    previousEpoch = epoch;
  }

  const lastJournalDate = sorted.at(-1) ?? null;
  let currentStreak = 0;
  if (lastJournalDate) {
    const lastEpoch = Date.parse(`${lastJournalDate}T00:00:00.000Z`);
    const gap = Math.round((todayEpoch - lastEpoch) / DAY_MS);
    if (gap <= 1) {
      currentStreak = 1;
      for (let dayOffset = 1; days.has(new Date(todayEpoch - (gap + dayOffset) * DAY_MS).toISOString().slice(0, 10)); dayOffset += 1) {
        currentStreak += 1;
      }
    }
  }

  return {
    currentStreak,
    longestStreak: Math.max(Number(historicalBest) || 0, longestFromJournals),
    lastJournalDate,
    streakSource: STREAK_SOURCE,
  };
}

async function getStreakSummary(userId, user, entries) {
  const snapshot = entries ?? await JournalEntry.find({ userId });
  const summary = summarizeEntries(snapshot, { historicalBest: user?.longestStreak ?? 0 });
  if (summary.longestStreak > Number(user?.longestStreak ?? 0)) {
    await recordLongestStreak(userId, summary.longestStreak);
  }
  return summary;
}

async function recordLongestStreak(userId, longestStreak) {
  if (!Number.isSafeInteger(longestStreak) || longestStreak < 1) return;
  await User.updateOne(
    { _id: userId },
    { $max: { longestStreak } }
  );
}

module.exports = {
  STREAK_SOURCE,
  entryActivityDay,
  isMeaningfulEntry,
  summarizeEntries,
  getStreakSummary,
  recordLongestStreak,
};
