const webPush = require("web-push");
const PushSubscription = require("../models/PushSubscription");

const REMINDER_TITLE = "Daily Devotion Reminder";
const REMINDER_BODY = "Time for your daily devotion and Bible reading.";
const DEFAULT_TIME_ZONE = "Asia/Manila";
const DELIVERY_WINDOW_MINUTES = 5;
const MAX_ENDPOINT_LENGTH = 2048;

function isValidTimeZone(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 100) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

function isValidHttpsEndpoint(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > MAX_ENDPOINT_LENGTH
  ) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function getLocalDateAndTime(now, timeZone = DEFAULT_TIME_ZONE) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hour = Number(part("hour"));
  const minute = Number(part("minute"));
  return {
    localDate: `${year}-${month}-${day}`,
    hour: Number.isFinite(hour) ? hour % 24 : 0,
    minute: Number.isFinite(minute) ? minute : 0,
  };
}

function isWithinDeliveryWindow(
  nowLocal,
  scheduledHour,
  scheduledMinute,
  windowMinutes = DELIVERY_WINDOW_MINUTES
) {
  const nowMinutes = nowLocal.hour * 60 + nowLocal.minute;
  const targetMinutes = scheduledHour * 60 + scheduledMinute;
  const diff = nowMinutes - targetMinutes;
  return diff >= 0 && diff <= windowMinutes;
}

function shouldClearLastSentForNewTime(
  nowLocal,
  newHour,
  newMinute,
  lastSentLocalDate
) {
  if (lastSentLocalDate !== nowLocal.localDate) return false;
  const nowMinutes = nowLocal.hour * 60 + nowLocal.minute;
  const newMinutes = newHour * 60 + newMinute;
  return newMinutes > nowMinutes;
}

function createPushService({
  vapidPublicKey = "",
  vapidPrivateKey = "",
  vapidSubject = "mailto:dev.benjamin.perez@gmail.com",
  webPushClient = webPush,
  PushSubscriptionModel = PushSubscription,
  now = () => new Date(),
} = {}) {
  const publicKey = String(vapidPublicKey || "").trim();
  const privateKey = String(vapidPrivateKey || "").trim();
  const subject =
    String(vapidSubject || "").trim() || "mailto:dev.benjamin.perez@gmail.com";
  const configured = Boolean(publicKey && privateKey);

  if (configured) {
    webPushClient.setVapidDetails(subject, publicKey, privateKey);
  }

  function isConfigured() {
    return configured;
  }

  function getPublicKey() {
    return configured ? publicKey : null;
  }

  async function sendReminderToSubscription(sub, { isTest = false } = {}) {
    if (!configured) {
      const error = new Error("Web push is not configured");
      error.status = 503;
      error.code = "PUSH_UNAVAILABLE";
      throw error;
    }

    const payload = JSON.stringify({
      title: REMINDER_TITLE,
      body: isTest
        ? "Test notification — your daily devotion reminders are working."
        : REMINDER_BODY,
      url: "/",
      tag: isTest ? "cbc-journal-test" : "daily-devotion-reminder",
    });

    try {
      await webPushClient.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.keys.p256dh,
            auth: sub.keys.auth,
          },
        },
        payload,
        { TTL: 3600 }
      );
      if (sub.failureCount > 0 || sub.lastFailureAt) {
        await PushSubscriptionModel.updateOne(
          { _id: sub._id },
          { $set: { failureCount: 0, lastFailureAt: null } }
        );
      }
      return { sent: true };
    } catch (err) {
      const statusCode = err?.statusCode ?? err?.status;
      if (statusCode === 404 || statusCode === 410) {
        await PushSubscriptionModel.deleteOne({ _id: sub._id });
        const expiredErr = new Error("Push subscription expired");
        expiredErr.status = 410;
        expiredErr.code = "PUSH_SUBSCRIPTION_EXPIRED";
        throw expiredErr;
      }

      await PushSubscriptionModel.updateOne(
        { _id: sub._id },
        {
          $inc: { failureCount: 1 },
          $set: { lastFailureAt: now() },
        }
      );
      const sendErr = new Error("Failed to send push notification");
      sendErr.status = 503;
      sendErr.code = "PUSH_SEND_FAILED";
      throw sendErr;
    }
  }

  async function dispatchDueReminders() {
    if (!configured) {
      return { checked: 0, sent: 0, expired: 0, failed: 0 };
    }

    const currentInstant = now();
    const subscriptions = await PushSubscriptionModel.find({ enabled: true });
    let sent = 0;
    let expired = 0;
    let failed = 0;

    for (const sub of subscriptions) {
      const local = getLocalDateAndTime(currentInstant, sub.timeZone);
      if (sub.lastSentLocalDate === local.localDate) continue;
      if (!isWithinDeliveryWindow(local, sub.hour, sub.minute)) continue;

      const claimed = await PushSubscriptionModel.findOneAndUpdate(
        {
          _id: sub._id,
          enabled: true,
          lastSentLocalDate: { $ne: local.localDate },
        },
        { $set: { lastSentLocalDate: local.localDate } },
        { new: true }
      );
      if (!claimed) continue;

      try {
        await sendReminderToSubscription(claimed, { isTest: false });
        sent += 1;
      } catch (err) {
        if (err?.code === "PUSH_SUBSCRIPTION_EXPIRED") {
          expired += 1;
        } else {
          failed += 1;
        }
      }
    }

    return {
      checked: subscriptions.length,
      sent,
      expired,
      failed,
    };
  }

  function startScheduler(intervalMs = 30_000) {
    if (!configured) return () => {};
    let running = false;

    const tick = () => {
      if (running) return;
      running = true;
      dispatchDueReminders()
        .catch(() => {
          console.error("[push] Scheduled reminder dispatch failed");
        })
        .finally(() => {
          running = false;
        });
    };

    const timer = setInterval(tick, intervalMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }

    return () => {
      clearInterval(timer);
    };
  }

  return {
    isConfigured,
    getPublicKey,
    sendReminderToSubscription,
    dispatchDueReminders,
    startScheduler,
  };
}

module.exports = {
  DEFAULT_TIME_ZONE,
  DELIVERY_WINDOW_MINUTES,
  REMINDER_BODY,
  REMINDER_TITLE,
  createPushService,
  getLocalDateAndTime,
  isValidHttpsEndpoint,
  isValidTimeZone,
  isWithinDeliveryWindow,
  shouldClearLastSentForNewTime,
};
