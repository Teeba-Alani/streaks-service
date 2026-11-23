const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/challenges.controller');

router.get('/', validate({ query: s.challengesQuery }), c.list);            // GET /api/challenges
router.get('/:habitId', validate({ params: s.habitIdParam }), c.get);       // GET /api/challenges/:habitId

module.exports = router;
