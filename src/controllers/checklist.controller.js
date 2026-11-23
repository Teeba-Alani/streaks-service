/** Controllers: HTTP in -> ONE service call -> HTTP out. No business rules, no SQL. */
const checklist = require('../services/checklistService');
exports.get = async (req, res) => {
  const { ctx } = req;
  res.json(await checklist.getChecklist(ctx, req.valid.query.date || ctx.today));
};
