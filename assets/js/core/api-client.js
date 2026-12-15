/**
 * api-client.js — Kết nối trang web với máy chủ phòng thi (/api)
 *
 * Chế độ 'server': đề, bài làm, chấm điểm và tính giờ nằm trên máy chủ.
 * Chế độ 'local' : trang chưa cài máy chủ, mọi thứ chỉ nằm trong trình duyệt này.
 */
const Api = (() => {
    let modePromise = null;

    class ApiError extends Error {
        constructor(code, message, status) { super(message); this.code = code; this.status = status; }
    }

    const wait = (ms) => new Promise(r => setTimeout(r, ms));

    const detect = async () => {
        if (location.protocol === 'file:') return 'local';
        for (let i = 0; ; i++) {
            try {
                const res = await fetch('/api/status', { cache: 'no-store' });
                if (res.status === 404 || res.status === 405) return 'local';
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    return data && data.configured === true ? 'server' : 'local';
                }
            } catch (_) { /* mất mạng: thử lại, KHÔNG tự chuyển sang chế độ một máy */ }
            if (i >= 2) throw new ApiError('network', 'Không kết nối được máy chủ. Kiểm tra mạng rồi tải lại trang.', 0);
            await wait(800 * (i + 1));
        }
    };

    /** @returns {Promise<'server'|'local'>} */
    const mode = () => {
        if (!modePromise) modePromise = detect().catch(err => { modePromise = null; throw err; });
        return modePromise;
    };

    const post = async (path, body, options = {}) => {
        const payload = JSON.stringify(body);
        if (new Blob([payload]).size > 4.2 * 1024 * 1024) {
            throw new ApiError('too_large', 'Đề quá nặng (trên 4 MB) do nhiều hình. Hãy giảm kích thước ảnh.', 413);
        }
        let res;
        try {
            res = await fetch(path, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, credentials: 'same-origin', ...options
            });
        } catch (_) {
            throw new ApiError('network', 'Mất kết nối với máy chủ. Vui lòng kiểm tra mạng.', 0);
        }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new ApiError(data?.error || 'server', data?.message || 'Máy chủ đang gặp lỗi. Vui lòng thử lại.', res.status);
        return data;
    };

    return {
        mode,
        ApiError,
        student: (action, body = {}, options) => post('/api/student', { ...body, action }, options),
        teacher: (action, body = {}, options) => post('/api/teacher', { ...body, action }, options),
    };
})();

window.Api = Api;
