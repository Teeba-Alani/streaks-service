const checkins = require('../services/checkinService');
exports.create = async (req, res) => res.status(201).json(await checkins.create(req.ctx, req.valid.body));
exports.remove = async (req, res) => res.json(await checkins.remove(req.ctx, req.valid.params.id));
exports.list = async (req, res) => res.json(await checkins.list(req.ctx, req.valid.query));
