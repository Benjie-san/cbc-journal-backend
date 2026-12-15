const express = require("express");
const jwtAuth = require("../middleware/jwtAuth");
const User = require("../models/User");
const { validateStreakBody, invalid } = require("../validation");
const { getStreakSummary } = require("../streakSummary");

const router = express.Router();

router.use(jwtAuth);

router.get("/", async (req, res) => {
    try {
        const user = await User.findById(req.user.userId);
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        const streak = await getStreakSummary(req.user.userId, user);
        return res.json({
            id: user._id,
            email: user.email,
            role: user.role,
            firebaseUid: user.firebaseUid,
            ...streak,
        });

    } catch (_err) {
        console.error("Profile streak read failed");
        return res.status(500).json({ error: "Failed to load profile" });
    }
});

router.post("/streak", async (req, res) => {
    try {
        const validationError = validateStreakBody(req.body);
        if (validationError) return invalid(res, validationError);
        const user = await User.findById(req.user.userId);

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        const streak = await getStreakSummary(req.user.userId, user);
        return res.json(streak);
    } catch (_err) {
        console.error("Compatibility streak read failed");
        return res.status(500).json({ error: "Failed to load streak" });
    }
});

module.exports = router;
