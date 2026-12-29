const User = require("../models/User");
const JournalEntry = require("../models/JournalEntry");
const JournalVersion = require("../models/JournalVersion");
const ReadingCompletion = require("../models/ReadingCompletion");
const PushSubscription = require("../models/PushSubscription");

const FIREBASE_USER_NOT_FOUND = "auth/user-not-found";

function defaultDependencies() {
  return {
    User,
    JournalEntry,
    JournalVersion,
    ReadingCompletion,
    PushSubscription,
  };
}

/**
 * Remove all data owned by one backend user, then remove the identity.
 *
 * Firebase deletion is deliberately after Mongo-owned content and before the
 * Mongo User record. This leaves the User record available for a retry if an
 * earlier operation fails, and a missing Firebase user is safe to retry.
 */
async function deleteAccount({ userId, firebaseAuth, models = defaultDependencies() }) {
  const {
    User: UserModel,
    JournalEntry: JournalEntryModel,
    JournalVersion: JournalVersionModel,
    ReadingCompletion: ReadingCompletionModel,
    PushSubscription: PushSubscriptionModel,
  } = models;

  const user = await UserModel.findById(userId);
  if (!user) {
    const error = new Error("Account user not found");
    error.code = "account/user-not-found";
    throw error;
  }

  // Restrict version deletion to IDs belonging to this authenticated user.
  const journals = await JournalEntryModel.find({ userId }, { _id: 1 });
  const journalIds = journals.map((journal) => journal._id).filter(Boolean);
  if (journalIds.length > 0) {
    await JournalVersionModel.deleteMany({ journalId: { $in: journalIds } });
  }

  await ReadingCompletionModel.deleteMany({ userId });
  await PushSubscriptionModel?.deleteMany?.({ userId });
  await JournalEntryModel.deleteMany({ userId });

  try {
    const auth = firebaseAuth || require("../firebaseAdmin").auth();
    await auth.deleteUser(user.firebaseUid);
  } catch (error) {
    if (error?.code !== FIREBASE_USER_NOT_FOUND) throw error;
  }

  // Keep this last so a failed deletion above leaves a Mongo user for retry.
  await UserModel.deleteOne({ _id: userId });
  return { success: true };
}

module.exports = { deleteAccount, FIREBASE_USER_NOT_FOUND };
