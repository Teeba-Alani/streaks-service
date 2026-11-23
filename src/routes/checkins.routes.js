const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/checkins.controller');

router.post('/', validate({ body: s.createCheckinBody }), c.create);        // POST   /api/checkins
router.get('/', validate({ query: s.checkinListQuery }), c.list);           // GET    /api/checkins
router.delete('/:id', validate({ params: s.idParam }), c.remove);           // DELETE /api/checkins/:id

module.exports = router;
