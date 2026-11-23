const notes = require('../services/missedNoteService');
exports.reasons = (req, res) => res.json(notes.reasons());
exports.pending = async (req, res) => res.json(await notes.getPending(req.ctx));
exports.create = async (req, res) => res.status(201).json(await notes.create(req.ctx, req.valid.body));
exports.list = async (req, res) => res.json(await notes.list(req.ctx, req.valid.query));
exports.update = async (req, res) => res.json(await notes.update(req.ctx, req.valid.params.id, req.valid.body));
exports.remove = async (req, res) => { await notes.remove(req.ctx, req.valid.params.id); res.status(204).end(); };
