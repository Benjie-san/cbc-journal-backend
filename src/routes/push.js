const express = require("express");
const jwtAuth = require("../middleware/jwtAuth");
const PushSubscription = require("../models/PushSubscription");
const { invalid, isPlainObject } = require("../validation");
const {
  DEFAULT_TIME_ZONE,
  createPushService,
  getLocalDateAndTime,
  isValidHttpsEndpoint,
  isValidTimeZone,
  shouldClearLastSentForNewTime,
} = require("../services/pushService");

function isValidHour(value) {
  return Number.isInteger(value) && value >= 0 && value <= 23;
}

function isValidMinute(value) {
  return Number.isInteger(value) && value >= 0 && value <= 59;
}

function createPushRouter({
  pushService,
  PushSubscriptionModel = PushSubscription,
  now = () => new Date(),
} = {}) {
  const router = express.Router();
  const service =
    pushService ||
    createPushService({
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY,
      vapidPrivateKey: process.env.VAPID_PRIVATE_KEY,
      vapidSubject: process.env.VAPID_SUBJECT,
      PushSubscriptionModel,
      now,
    });

  router.use(jwtAuth);

  router.get("/vapid-public-key", (_req, res) => {
    const configured = service.isConfigured();
    return res.json({
      configured,
      publicKey: configured ? service.getPublicKey() : null,
    });
  });

  router.get("/subscription", async (req, res) => {
    try {
      const endpoint =
        typeof req.query?.endpoint === "string"
          ? req.query.endpoint.trim()
          : "";
      const activeDeviceCount = await PushSubscriptionModel.countDocuments({
        userId: req.user.userId,
        enabled: true,
      });

      if (!endpoint) {
        return res.json({
          subscribed: false,
          enabled: false,
          hour: 7,
          minute: 0,
          timeZone: DEFAULT_TIME_ZONE,
          activeDeviceCount,
        });
      }

      const sub = await PushSubscriptionModel.findOne({
        userId: req.user.userId,
        endpoint,
      }).select({ endpoint: 1, enabled: 1, hour: 1, minute: 1, timeZone: 1 });

      if (!sub) {
        return res.json({
          subscribed: false,
          enabled: false,
          hour: 7,
          minute: 0,
          timeZone: DEFAULT_TIME_ZONE,
          activeDeviceCount,
        });
      }

      return res.json({
        subscribed: true,
        enabled: Boolean(sub.enabled),
        hour: sub.hour,
        minute: sub.minute,
        timeZone: sub.timeZone,
        activeDeviceCount,
      });
    } catch {
      return res.status(500).json({ error: "Failed to load push preferences" });
    }
  });

  router.post("/subscribe", async (req, res) => {
    try {
      const body = req.body;
      if (!isPlainObject(body)) return invalid(res, "Request body must be an object");
      const subscription = body.subscription;
      if (!isPlainObject(subscription)) {
        return invalid(res, "subscription must be an object");
      }
      if (!isValidHttpsEndpoint(subscription.endpoint)) {
        return invalid(res, "subscription.endpoint must be a valid https URL");
      }
      const keys = subscription.keys;
      if (
        !isPlainObject(keys) ||
        typeof keys.p256dh !== "string" ||
        !keys.p256dh.trim() ||
        typeof keys.auth !== "string" ||
        !keys.auth.trim()
      ) {
        return invalid(res, "subscription.keys must include p256dh and auth");
      }

      const hour = body.hour ?? 7;
      const minute = body.minute ?? 0;
      const timeZone = body.timeZone ?? DEFAULT_TIME_ZONE;
      const enabled = body.enabled !== undefined ? body.enabled : true;

      if (!isValidHour(hour)) return invalid(res, "hour must be an integer 0-23");
      if (!isValidMinute(minute)) return invalid(res, "minute must be an integer 0-59");
      if (!isValidTimeZone(timeZone)) return invalid(res, "timeZone must be a valid IANA timezone");
      if (typeof enabled !== "boolean") return invalid(res, "enabled must be a boolean");

      const endpoint = subscription.endpoint.trim();
      const existing = await PushSubscriptionModel.findOne({ endpoint });
      const nowLocal = getLocalDateAndTime(now(), timeZone.trim());
      const clearLastSent =
        existing &&
        shouldClearLastSentForNewTime(
          nowLocal,
          hour,
          minute,
          existing.lastSentLocalDate
        );

      const userAgent =
        typeof req.headers["user-agent"] === "string"
          ? req.headers["user-agent"].slice(0, 300)
          : "";

      const updateFields = {
        userId: req.user.userId,
        keys: {
          p256dh: keys.p256dh.trim(),
          auth: keys.auth.trim(),
        },
        enabled,
        hour,
        minute,
        timeZone: timeZone.trim(),
        failureCount: 0,
        lastFailureAt: null,
        userAgent,
      };
      if (clearLastSent || (existing && String(existing.userId) !== String(req.user.userId))) {
        updateFields.lastSentLocalDate = null;
      }

      const saved = await PushSubscriptionModel.findOneAndUpdate(
        { endpoint },
        { $set: updateFields },
        { new: true, upsert: true, runValidators: true }
      );

      const activeDeviceCount = await PushSubscriptionModel.countDocuments({
        userId: req.user.userId,
        enabled: true,
      });

      return res.json({
        subscribed: true,
        enabled: Boolean(saved.enabled),
        hour: saved.hour,
        minute: saved.minute,
        timeZone: saved.timeZone,
        activeDeviceCount,
      });
    } catch {
      return res.status(500).json({ error: "Failed to save push subscription" });
    }
  });

  router.patch("/preferences", async (req, res) => {
    try {
      const body = req.body;
      if (!isPlainObject(body)) return invalid(res, "Request body must be an object");
      if (!isValidHttpsEndpoint(body.endpoint)) {
        return invalid(res, "endpoint must be a valid https URL");
      }

      const endpoint = body.endpoint.trim();
      const existing = await PushSubscriptionModel.findOne({
        userId: req.user.userId,
        endpoint,
      });
      if (!existing) {
        return res.status(404).json({ error: "Push subscription not found" });
      }

      const nextHour = body.hour !== undefined ? body.hour : existing.hour;
      const nextMinute =
        body.minute !== undefined ? body.minute : existing.minute;
      const nextTimeZone =
        body.timeZone !== undefined ? body.timeZone : existing.timeZone;
      const nextEnabled =
        body.enabled !== undefined ? body.enabled : existing.enabled;

      if (!isValidHour(nextHour)) return invalid(res, "hour must be an integer 0-23");
      if (!isValidMinute(nextMinute)) return invalid(res, "minute must be an integer 0-59");
      if (!isValidTimeZone(nextTimeZone)) return invalid(res, "timeZone must be a valid IANA timezone");
      if (typeof nextEnabled !== "boolean") return invalid(res, "enabled must be a boolean");

      existing.hour = nextHour;
      existing.minute = nextMinute;
      existing.timeZone = nextTimeZone.trim();
      existing.enabled = nextEnabled;

      const nowLocal = getLocalDateAndTime(now(), existing.timeZone);
      if (
        shouldClearLastSentForNewTime(
          nowLocal,
          existing.hour,
          existing.minute,
          existing.lastSentLocalDate
        )
      ) {
        existing.lastSentLocalDate = null;
      }

      await existing.save();

      const activeDeviceCount = await PushSubscriptionModel.countDocuments({
        userId: req.user.userId,
        enabled: true,
      });

      return res.json({
        subscribed: true,
        enabled: Boolean(existing.enabled),
        hour: existing.hour,
        minute: existing.minute,
        timeZone: existing.timeZone,
        activeDeviceCount,
      });
    } catch {
      return res.status(500).json({ error: "Failed to update push preferences" });
    }
  });

  router.delete("/subscribe", async (req, res) => {
    try {
      const endpoint =
        typeof req.body?.endpoint === "string"
          ? req.body.endpoint.trim()
          : typeof req.query?.endpoint === "string"
            ? req.query.endpoint.trim()
            : "";
      if (!endpoint) return invalid(res, "endpoint is required");

      await PushSubscriptionModel.deleteOne({
        userId: req.user.userId,
        endpoint,
      });
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ error: "Failed to remove push subscription" });
    }
  });

  router.post("/test", async (req, res) => {
    try {
      if (!service.isConfigured()) {
        return res.status(503).json({
          error: "Web push is not configured on the server",
          code: "PUSH_UNAVAILABLE",
        });
      }
      const endpoint =
        typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
      if (!isValidHttpsEndpoint(endpoint)) {
        return invalid(res, "endpoint must be a valid https URL");
      }

      const sub = await PushSubscriptionModel.findOne({
        userId: req.user.userId,
        endpoint,
      });
      if (!sub) {
        return res.status(404).json({ error: "Push subscription not found" });
      }

      await service.sendReminderToSubscription(sub, { isTest: true });
      return res.json({ sent: true });
    } catch (err) {
      if (err?.status === 410) {
        return res.status(410).json({
          error: "Push subscription has expired. Please re-enable reminders.",
          code: "PUSH_SUBSCRIPTION_EXPIRED",
        });
      }
      return res.status(503).json({
        error: "Failed to send test notification",
        code: "PUSH_SEND_FAILED",
      });
    }
  });

  return router;
}

module.exports = { createPushRouter };
