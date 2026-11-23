const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/streaks.controller');

router.get('/', validate({ query: s.streaksQuery }), c.list);               // GET /api/streaks
router.get('/:habitId', validate({ params: s.habitIdParam }), c.get);       // GET /api/streaks/:habitId

module.exports = router;
