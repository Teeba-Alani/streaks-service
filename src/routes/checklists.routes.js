const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/checklist.controller');

router.get('/', validate({ query: s.checklistQuery }), c.get);   // GET /api/checklists

module.exports = router;
