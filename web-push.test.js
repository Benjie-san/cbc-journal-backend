const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPushService,
  getLocalDateAndTime,
  isValidHttpsEndpoint,
  isValidTimeZone,
  isWithinDeliveryWindow,
  shouldClearLastSentForNewTime,
} = require("./src/services/pushService");
const { deleteAccount } = require("./src/services/accountDeletion");

test("pushService pure helpers validate timezones, endpoints, and windows", () => {
  assert.equal(isValidTimeZone("Asia/Manila"), true);
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("Not/A_Zone"), false);
  assert.equal(isValidTimeZone(""), false);

  assert.equal(isValidHttpsEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isValidHttpsEndpoint("http://insecure.example/push"), false);
  assert.equal(isValidHttpsEndpoint("not-a-url"), false);

  const local = getLocalDateAndTime(new Date("2026-12-29T23:02:00Z"), "Asia/Manila");
  assert.deepEqual(local, { localDate: "2026-12-30", hour: 7, minute: 2 });

  assert.equal(isWithinDeliveryWindow(local, 7, 0), true);
  assert.equal(isWithinDeliveryWindow(local, 7, 3), false);
  assert.equal(isWithinDeliveryWindow(local, 6, 50), false);

  assert.equal(shouldClearLastSentForNewTime(local, 8, 0, "2026-12-30"), true);
  assert.equal(shouldClearLastSentForNewTime(local, 6, 0, "2026-12-30"), false);
  assert.equal(shouldClearLastSentForNewTime(local, 8, 0, "2026-12-29"), false);
});

test("pushService degrades gracefully when VAPID keys are missing", async () => {
  const service = createPushService({
    vapidPublicKey: "",
    vapidPrivateKey: "",
    PushSubscriptionModel: { find: async () => [] },
  });
  assert.equal(service.isConfigured(), false);
  assert.equal(service.getPublicKey(), null);
  const res = await service.dispatchDueReminders();
  assert.deepEqual(res, { checked: 0, sent: 0, expired: 0, failed: 0 });
  await assert.rejects(
    () => service.sendReminderToSubscription({ _id: "1", endpoint: "https://example.com", keys: { p256dh: "a", auth: "b" } }),
    (err) => err.status === 503 && err.code === "PUSH_UNAVAILABLE"
  );
});

test("pushService dispatches due reminders once per local day and deletes 410 expired subscriptions", async () => {
  const sentPayloads = [];
  const deletedIds = [];
  const records = [
    {
      _id: "sub-due",
      endpoint: "https://push.example/due",
      keys: { p256dh: "p1", auth: "a1" },
      enabled: true,
      hour: 7,
      minute: 0,
      timeZone: "Asia/Manila",
      lastSentLocalDate: null,
      failureCount: 0,
    },
    {
      _id: "sub-already-sent",
      endpoint: "https://push.example/sent",
      keys: { p256dh: "p2", auth: "a2" },
      enabled: true,
      hour: 7,
      minute: 0,
      timeZone: "Asia/Manila",
      lastSentLocalDate: "2026-12-30",
      failureCount: 0,
    },
    {
      _id: "sub-expired",
      endpoint: "https://push.example/expired",
      keys: { p256dh: "p3", auth: "a3" },
      enabled: true,
      hour: 7,
      minute: 0,
      timeZone: "Asia/Manila",
      lastSentLocalDate: null,
      failureCount: 0,
    },
    {
      _id: "sub-later",
      endpoint: "https://push.example/later",
      keys: { p256dh: "p4", auth: "a4" },
      enabled: true,
      hour: 21,
      minute: 0,
      timeZone: "Asia/Manila",
      lastSentLocalDate: null,
      failureCount: 0,
    },
  ];

  const mockModel = {
    find: async () => records.filter((r) => r.enabled),
    findOneAndUpdate: async (filter, update) => {
      const rec = records.find(
        (r) =>
          r._id === filter._id &&
          r.enabled === true &&
          r.lastSentLocalDate !== filter.lastSentLocalDate.$ne
      );
      if (!rec) return null;
      rec.lastSentLocalDate = update.$set.lastSentLocalDate;
      return rec;
    },
    updateOne: async () => ({ modifiedCount: 1 }),
    deleteOne: async (filter) => {
      deletedIds.push(filter._id);
      return { deletedCount: 1 };
    },
  };

  const mockWebPush = {
    setVapidDetails: () => {},
    sendNotification: async (sub, payload) => {
      if (sub.endpoint.endsWith("/expired")) {
        const err = new Error("Gone");
        err.statusCode = 410;
        throw err;
      }
      sentPayloads.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    },
  };

  const service = createPushService({
    vapidPublicKey: "pub-test",
    vapidPrivateKey: "priv-test",
    webPushClient: mockWebPush,
    PushSubscriptionModel: mockModel,
    now: () => new Date("2026-12-29T23:01:00Z"), // 2026-12-30 07:01 Asia/Manila
  });

  const firstRun = await service.dispatchDueReminders();
  assert.deepEqual(firstRun, { checked: 4, sent: 1, expired: 1, failed: 0 });
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].endpoint, "https://push.example/due");
  assert.equal(sentPayloads[0].payload.title, "Daily Devotion Reminder");
  assert.deepEqual(deletedIds, ["sub-expired"]);

  const secondRun = await service.dispatchDueReminders();
  assert.deepEqual(secondRun, { checked: 4, sent: 0, expired: 0, failed: 0 });
});

test("deleteAccount deletes owned PushSubscription documents", async () => {
  const calls = [];
  await deleteAccount({
    userId: "user-123",
    firebaseAuth: { deleteUser: async (uid) => calls.push(["firebase", uid]) },
    models: {
      User: {
        findById: async () => ({ _id: "user-123", firebaseUid: "fb-123" }),
        deleteOne: async (q) => calls.push(["user", q]),
      },
      JournalEntry: {
        find: async () => [],
        deleteMany: async (q) => calls.push(["journals", q]),
      },
      JournalVersion: {
        deleteMany: async (q) => calls.push(["versions", q]),
      },
      ReadingCompletion: {
        deleteMany: async (q) => calls.push(["completions", q]),
      },
      PushSubscription: {
        deleteMany: async (q) => calls.push(["pushSubscriptions", q]),
      },
    },
  });

  assert.deepEqual(calls, [
    ["completions", { userId: "user-123" }],
    ["pushSubscriptions", { userId: "user-123" }],
    ["journals", { userId: "user-123" }],
    ["firebase", "fb-123"],
    ["user", { _id: "user-123" }],
  ]);
});
