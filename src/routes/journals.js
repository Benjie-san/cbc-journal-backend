const express = require("express");
const router = express.Router();
const JournalEntry = require("../models/JournalEntry");
const JournalVersion = require("../models/JournalVersion");
const User = require("../models/User");
const jwtAuth = require("../middleware/jwtAuth");
const { activityDayInManila } = require("../activityDay");
const { getStreakSummary, summarizeEntries, recordLongestStreak } = require("../streakSummary");
const {
   isObjectId,
   validateJournalBody,
   invalid,
} = require("../validation");

router.use(jwtAuth);

async function preserveBestBeforeMutation(userId) {
   const user = await User.findById(userId);
   if (!user) return false;
   const entries = await JournalEntry.find({ userId });
   const streak = summarizeEntries(entries, { historicalBest: user.longestStreak ?? 0 });
   if (streak.longestStreak > 0) await recordLongestStreak(userId, streak.longestStreak);
   return true;
}

async function refreshBestAfterMutation(userId) {
   try {
      const user = await User.findById(userId);
      if (user) await getStreakSummary(userId, user);
   } catch (_error) {
      // The next derived read retries persistence. Keep operational logs fixed and redacted.
      console.error("Streak best refresh failed after journal mutation");
   }
}

/**
 * CREATE
 */
router.post("/", async (req, res) => {
   const validationError = validateJournalBody(req.body);
   if (validationError) return invalid(res, validationError);
   const clientId = req.body.clientId || null;
   try {
      if (clientId) {
         const existing = await JournalEntry.findOne({
            userId: req.user.userId,
            clientId,
         });
         if (existing) return res.json(existing);
      }

      const createdAt = new Date();

      const entry = await JournalEntry.create({
         userId: req.user.userId,
         createdAt,
         activityDay: req.body.activityDay || activityDayInManila(createdAt),
         ...(req.body.planDayKey !== undefined ? { planDayKey: req.body.planDayKey } : {}),
         title: req.body.title,
         scriptureRef: req.body.scriptureRef,
         ...(req.body.passageRef !== undefined ? { passageRef: req.body.passageRef } : {}),
         content: req.body.content,
         tags: req.body.tags || [],
         clientId,
      });

      await refreshBestAfterMutation(req.user.userId);

      return res.json(entry);
   } catch (err) {
      if (clientId && isExpectedClientIdDuplicate(err, req.user.userId, clientId)) {
         try {
            const winner = await JournalEntry.findOne({
               userId: req.user.userId,
               clientId,
            });
            if (winner) return res.json(winner);
         } catch (_lookupError) {
            // A failed retry lookup must not turn into a false success.
         }
      }
      return res.status(500).json({ error: "Failed to create journal" });
   }
});

function isExpectedClientIdDuplicate(err, userId, clientId) {
   const pattern = err?.keyPattern;
   const value = err?.keyValue;
   if (err?.code !== 11000 || !pattern || !value) return false;

   const fields = Object.keys(pattern).sort();
   return fields.length === 2 &&
      fields[0] === "clientId" && fields[1] === "userId" &&
      pattern.clientId === 1 && pattern.userId === 1 &&
      typeof value.clientId === "string" && value.clientId === clientId &&
      String(value.userId) === String(userId);
}

/**
 * GET ALL (ACTIVE)
 */
router.get("/sync", async (req, res) => {
   try {
      const entries = await JournalEntry.find({ userId: req.user.userId });
      const user = await User.findById(req.user.userId);
      if (!user) return res.status(404).json({ error: "User not found" });
      const streak = await getStreakSummary(req.user.userId, user, entries);
      return res.json({ entries, streak });
   } catch (_error) {
      return res.status(500).json({ error: "Failed to sync journals" });
   }
});

router.get("/", async (req, res) => {
   const entries = await JournalEntry.find({
      userId: req.user.userId,
      deleted: false,
   }).sort({ createdAt: -1 });

   res.json(entries);
});

/**
 * GET RECYCLE BIN
 */
router.get("/trash", async (req, res) => {
   const entries = await JournalEntry.find({
      userId: req.user.userId,
      deleted: true,
   }).sort({ deletedAt: -1 });

   res.json(entries);
});

/**
 * GET ONE
 */
router.get("/:id", async (req, res) => {
   if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
   const entry = await JournalEntry.findOne({
      _id: req.params.id,
      userId: req.user.userId,
   });

   if (!entry) return res.status(404).json({ error: "Not found" });
   res.json(entry);
});

/**
 * GET VERSION HISTORY
 */
router.get("/:id/versions", async (req, res) => {
   if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
   const entry = await JournalEntry.findOne({
      _id: req.params.id,
      userId: req.user.userId,
   });

   if (!entry) return res.status(404).json({ error: "Not found" });

   const versions = await JournalVersion.find({
      journalId: entry._id,
   }).sort({ version: -1, createdAt: -1 });

   res.json(versions);
});

/**
 * RESTORE A HISTORICAL VERSION AS A NEW REVISION
 */
router.post("/:id/versions/:version/restore", async (req, res) => {
   try {
      if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
      if (!/^\d+$/.test(req.params.version) || Number(req.params.version) < 1 ||
          !Number.isSafeInteger(Number(req.params.version))) {
         return invalid(res, "version must be a positive integer");
      }
      const entry = await JournalEntry.findOne({
         _id: req.params.id,
         userId: req.user.userId,
      });
      if (!entry) return res.status(404).json({ error: "Not found" });

      if (!await preserveBestBeforeMutation(req.user.userId)) {
         return res.status(404).json({ error: "User not found" });
      }

      const versionNumber = Number(req.params.version);
      const snapshot = await JournalVersion.findOne({
         journalId: entry._id,
         version: versionNumber,
      });
      if (!snapshot) return res.status(404).json({ error: "Version not found" });

      const latestVersion = await JournalVersion.findOne({
         journalId: entry._id,
      })
         .sort({ version: -1 })
         .select({ version: 1 })
         .lean();
      const nextVersion = nextJournalVersion(entry.version, latestVersion?.version);
      await saveJournalSnapshot(entry);

      const restoredEntry = await JournalEntry.findOneAndUpdate(
         {
            _id: entry._id,
            userId: req.user.userId,
            version: entry.version,
            deleted: Boolean(entry.deleted),
         },
         {
            $set: {
               title: snapshot.snapshot?.title ?? "",
               scriptureRef: snapshot.snapshot?.scriptureRef ?? "",
               passageRef: snapshot.snapshot?.passageRef ?? entry.passageRef ?? "",
               content: snapshot.snapshot?.content ?? {
                  question: "",
                  observation: "",
                  application: "",
                  prayer: "",
               },
               tags: snapshot.snapshot?.tags ?? [],
               version: nextVersion,
            },
         },
         { new: true, runValidators: true }
      );
      if (!restoredEntry) {
         return await sendLatestConflictOrNotFound(res, {
            _id: entry._id,
            userId: req.user.userId,
         });
      }
      await refreshBestAfterMutation(req.user.userId);
      return res.json(restoredEntry);
   } catch (_err) {
      return res.status(500).json({ error: "Failed to restore journal version" });
   }
});

function snapshotData(entry) {
   return {
      title: entry.title,
      scriptureRef: entry.scriptureRef,
      passageRef: entry.passageRef ?? "",
      content: entry.content,
      tags: entry.tags,
   };
}

function isExpectedSnapshotDuplicate(err, journalId, version) {
   return err?.code === 11000 &&
      err.keyPattern?.journalId === 1 &&
      err.keyPattern?.version === 1 &&
      err.keyValue?.version === version &&
      String(err.keyValue?.journalId) === String(journalId);
}

async function saveJournalSnapshot(entry) {
   try {
      await JournalVersion.updateOne(
         { journalId: entry._id, version: entry.version },
         {
            $setOnInsert: {
               journalId: entry._id,
               version: entry.version,
               snapshot: snapshotData(entry),
            },
         },
         { upsert: true }
      );
   } catch (err) {
      if (!isExpectedSnapshotDuplicate(err, entry._id, entry.version)) throw err;
   }
}

function nextJournalVersion(currentVersion, historyVersion) {
   const current = Number(currentVersion ?? 1);
   const latest = Number(historyVersion ?? current);
   const next = Math.max(current, latest) + 1;
   if (!Number.isSafeInteger(next)) throw new Error("Journal version exhausted");
   return next;
}

function conflictBody(entry) {
   return {
      error: "VERSION_CONFLICT",
      serverVersion: entry.version,
      serverEntry: {
         title: entry.title,
         scriptureRef: entry.scriptureRef,
         passageRef: entry.passageRef ?? "",
         content: entry.content,
         tags: entry.tags,
         updatedAt: entry.updatedAt,
         createdAt: entry.createdAt,
      },
   };
}

async function sendLatestConflictOrNotFound(res, filter) {
   const latest = await JournalEntry.findOne(filter);
   if (!latest) return res.status(404).json({ error: "Journal not found" });
   return res.status(409).json(conflictBody(latest));
}


// UPDATE WITH VERSIONING AND CONFLICT DETECTION
router.put("/:id", async (req, res) => {
   try {
      if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
      const validationError = validateJournalBody(req.body, { requireBaseVersion: true });
      if (validationError) return invalid(res, validationError);
      if (Object.prototype.hasOwnProperty.call(req.body, "activityDay")) {
         return invalid(res, "activityDay is immutable");
      }
      if (Object.prototype.hasOwnProperty.call(req.body, "planDayKey")) {
         return invalid(res, "planDayKey is immutable");
      }
      const { content, title, scriptureRef, passageRef, tags, baseVersion } = req.body;

      const journal = await JournalEntry.findOne({
         _id: req.params.id,
         userId: req.user.userId,
         deleted: false,
      });
      if (!journal) return res.status(404).json({ error: "Journal not found" });

      // Reject stale clients before creating a snapshot.
      if (journal.version !== baseVersion) {
         return res.status(409).json(conflictBody(journal));
      }

      if (!await preserveBestBeforeMutation(req.user.userId)) {
         return res.status(404).json({ error: "User not found" });
      }

      await saveJournalSnapshot(journal);
      const latestVersion = await JournalVersion.findOne({
         journalId: journal._id,
      })
         .sort({ version: -1 })
         .select({ version: 1 })
         .lean();
      const nextVersion = nextJournalVersion(
         journal.version,
         latestVersion?.version ?? journal.version
      );
      const updated = await JournalEntry.findOneAndUpdate(
         {
            _id: journal._id,
            userId: req.user.userId,
            version: journal.version,
            deleted: false,
         },
         {
            $set: {
               title: title ?? journal.title,
               scriptureRef: scriptureRef ?? journal.scriptureRef,
               passageRef: passageRef !== undefined ? passageRef : journal.passageRef,
               content: content ?? journal.content,
               tags: tags !== undefined ? tags : journal.tags,
               version: nextVersion,
            },
         },
         { new: true, runValidators: true }
      );
      if (!updated) {
         return await sendLatestConflictOrNotFound(res, {
            _id: journal._id,
            userId: req.user.userId,
            deleted: false,
         });
      }
      await refreshBestAfterMutation(req.user.userId);
      return res.json(updated);
   } catch (_err) {
      return res.status(500).json({ error: "Failed to update journal" });
   }
});

/**
 * SOFT DELETE → Move to recycle bin
 */
router.delete("/:id", async (req, res) => {
   if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
   try {
      if (!await preserveBestBeforeMutation(req.user.userId)) {
         return res.status(404).json({ error: "User not found" });
      }
      const entry = await JournalEntry.findOneAndUpdate(
         { _id: req.params.id, userId: req.user.userId },
         { deleted: true, deletedAt: new Date() },
         { new: true }
      );

      if (!entry) return res.status(404).json({ error: "Not found" });
      return res.json({ success: true });
   } catch (_error) {
      return res.status(500).json({ error: "Failed to delete journal" });
   }
});

/**
 * RESTORE FROM RECYCLE BIN
 */
router.post("/:id/restore", async (req, res) => {
   if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
   try {
      const entry = await JournalEntry.findOneAndUpdate(
         { _id: req.params.id, userId: req.user.userId },
         { deleted: false, deletedAt: null },
         { new: true }
      );

      if (!entry) return res.status(404).json({ error: "Not found" });
      await refreshBestAfterMutation(req.user.userId);
      return res.json(entry);
   } catch (_error) {
      return res.status(500).json({ error: "Failed to restore journal" });
   }
});

/**
 * PERMANENT DELETE
 */
router.delete("/:id/permanent", async (req, res) => {
   if (!isObjectId(req.params.id)) return invalid(res, "id must be a valid MongoDB identifier");
   try {
      const entry = await JournalEntry.findOne({
         _id: req.params.id,
         userId: req.user.userId,
      });

      if (!entry) return res.status(404).json({ error: "Not found" });
      if (!await preserveBestBeforeMutation(req.user.userId)) {
         return res.status(404).json({ error: "User not found" });
      }

      // Delete owned snapshots first. If the journal delete fails, retrying is
      // safe because the ownership record still exists.
      await JournalVersion.deleteMany({ journalId: entry._id });
      await JournalEntry.deleteOne({
         _id: entry._id,
         userId: req.user.userId,
      });
      return res.json({ success: true });
   } catch (_error) {
      return res.status(500).json({ error: "Failed to permanently delete journal" });
   }
});

module.exports = router;
