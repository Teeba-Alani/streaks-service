const router = require('express').Router();
const { requireUser } = require('../middleware/auth');

// User routes (gateway forwards these): need a logged-in USER, admins get 403.
router.use('/api', requireUser);
router.use('/api/checklists', require('./checklists.routes'));
router.use('/api/checkins', require('./checkins.routes'));
router.use('/api/streaks', require('./streaks.routes'));
router.use('/api/challenges', require('./challenges.routes'));
router.use('/api/missed-notes', require('./missedNotes.routes'));

// Service-to-service routes.
router.use('/internal', require('./internal.routes'));

module.exports = router;
