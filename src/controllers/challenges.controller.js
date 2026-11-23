const streaks = require('../services/streakService');
exports.list = async (req, res) => res.json(await streaks.getChallenges(req.ctx, req.valid.query.state));
exports.get = async (req, res) => res.json(await streaks.getChallenge(req.ctx, req.valid.params.habitId));
