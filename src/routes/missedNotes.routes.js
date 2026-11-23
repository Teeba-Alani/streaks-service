const router = require('express').Router();
const validate = require('../middleware/validate');
const s = require('./schemas');
const c = require('../controllers/missedNotes.controller');

// Static paths first so "reasons" / "pending" are never read as an :id.
router.get('/reasons', c.reasons);                                           // proposed: dropdown options
router.get('/pending', c.pending);                                           // proposed: breaks still to explain
router.post('/', validate({ body: s.createNoteBody }), c.create);            // POST   /api/missed-notes
router.get('/', validate({ query: s.noteListQuery }), c.list);               // GET    /api/missed-notes
router.patch('/:id', validate({ params: s.idParam, body: s.updateNoteBody }), c.update);
router.delete('/:id', validate({ params: s.idParam }), c.remove);

module.exports = router;
