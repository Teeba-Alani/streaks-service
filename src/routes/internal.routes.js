/** Contract section 6. Never reachable through the gateway (it answers 404 for /internal/*). */
const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/internal.controller');

router.get('/checkins', validate({ query: s.internalCheckinsQuery }), c.checkins);        // time-service
router.get('/missed-notes', validate({ query: s.internalCheckinsQuery }), c.missedNotes); // time-service (calendar)
router.get('/streaks', validate({ query: s.internalUserQuery }), c.streaks);              // time-service
router.get('/challenges', validate({ query: s.internalUserQuery }), c.challenges);        // time-service
router.get('/stats', validate({ query: s.internalStatsQuery }), c.stats);                 // time-service (admin analytics)
router.delete('/habits/:habitId', validate({ params: s.habitIdParam, query: s.userIdQuery }), c.deleteHabit); // habits-service

// Scheduled job (AWS Lambda -> here): saves the result of ended challenges. See services/jobService.js.
router.post('/jobs/finalize-challenges', validate({ query: s.jobQuery }), c.finalizeChallenges);

module.exports = router;
