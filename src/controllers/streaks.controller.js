const streaks = require('../services/streakService');
exports.list = async (req, res) => res.json(await streaks.getStreaks(req.ctx, req.valid.query.sort));
exports.get = async (req, res) => res.json(await streaks.getStreak(req.ctx, req.valid.params.habitId));
