const { isConfigured } = require('./_lib/db');
const { send } = require('./_lib/http');

module.exports = (req, res) => send(res, 200, { configured: isConfigured() });
