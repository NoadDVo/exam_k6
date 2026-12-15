const { isConfigured } = require('./db');

class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

const send = (res, status, data) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
};

/**
 * Nhận POST { action, ... } và gọi hàm tương ứng
 */
const route = (actions) => async (req, res) => {
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'Chỉ hỗ trợ POST.');
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin && new URL(origin).host !== host) throw new ApiError(403, 'origin', 'Yêu cầu từ trang khác bị từ chối.');
    if (!isConfigured()) throw new ApiError(503, 'not_configured', 'Máy chủ chưa được cài đặt.');

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== 'object') throw new ApiError(400, 'body', 'Dữ liệu gửi lên không hợp lệ.');
    const action = Object.prototype.hasOwnProperty.call(actions, body.action) ? actions[body.action] : null;
    if (!action) throw new ApiError(400, 'action', 'Không có chức năng này.');
    send(res, 200, await action(body, req, res));
  } catch (err) {
    if (err instanceof ApiError) return send(res, err.status, { error: err.code, message: err.message, ...(err.extra || {}) });
    console.error('[api]', err);
    send(res, 500, { error: 'server', message: 'Máy chủ đang gặp lỗi. Vui lòng thử lại.' });
  }
};

module.exports = { ApiError, route, send };
