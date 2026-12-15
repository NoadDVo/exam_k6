/**
 * Gọi Supabase bằng khóa bí mật. Chỉ chạy trên máy chủ.
 */
const URL_ = () => (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = () => process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const isConfigured = () => Boolean(URL_() && KEY());

const baseHeaders = () => {
  const key = KEY();
  // Khóa kiểu cũ (service_role) là JWT nên gửi thêm ở Authorization; khóa mới sb_secret_ chỉ dùng apikey
  return { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
};

class DbError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.pgCode = code; }
}

/**
 * @param {string} method
 * @param {string} table
 * @param {Object} query - tham số PostgREST, ví dụ { code: 'eq.123456' }
 */
const rest = async (method, table, query = {}, body) => {
  const res = await fetch(`${URL_()}/rest/v1/${table}?${new URLSearchParams(query)}`, {
    method,
    headers: { ...baseHeaders(), 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { /* để json = null */ }
  if (!res.ok) throw new DbError(res.status, json?.code, json?.message || `Supabase ${res.status}`);
  return json || [];
};

const auth = async (method, path, { body, token } = {}) => {
  const res = await fetch(`${URL_()}/auth/v1/${path}`, {
    method,
    headers: { ...baseHeaders(), 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
};

module.exports = { isConfigured, rest, auth, DbError };
