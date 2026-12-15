/**
 * API cho giáo viên: đăng nhập, quản lý đề, xem bài nộp, chấm tự luận
 */
const { rest, auth, DbError } = require('./_lib/db');
const { ApiError, route } = require('./_lib/http');
const X = require('./_lib/exam');

// ---------- Phiên đăng nhập (cookie HttpOnly, JavaScript trên trang không đọc được) ----------
const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';')
  .map(c => c.trim().split('=')).filter(p => p.length === 2));

const setSession = (req, res, session) => {
  const secure = (req.headers['x-forwarded-proto'] || '').startsWith('https') ? '; Secure' : '';
  const make = (name, value, age) => `${name}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
  res.setHeader('Set-Cookie', session
    ? [make('noadd_at', session.access_token, session.expires_in || 3600), make('noadd_rt', session.refresh_token, 30 * 86400)]
    : [make('noadd_at', '', 0), make('noadd_rt', '', 0)]);
};

const findTeacher = async (email) =>
  (await rest('GET', 'teachers', { email: `eq.${String(email || '').toLowerCase()}` }))[0] || null;

const requireTeacher = async (req, res) => {
  const { noadd_at: access, noadd_rt: refresh } = cookies(req);
  let email = null;
  if (access) {
    const r = await auth('GET', 'user', { token: access });
    if (r.ok) email = r.data?.email;
  }
  if (!email && refresh) {
    const r = await auth('POST', 'token?grant_type=refresh_token', { body: { refresh_token: refresh } });
    if (r.ok && r.data?.access_token) { setSession(req, res, r.data); email = r.data.user?.email; }
  }
  const teacher = email ? await findTeacher(email) : null;
  if (!teacher) throw new ApiError(401, 'login', 'Bạn cần đăng nhập lại.');
  return teacher;
};

const withTeacher = (fn) => async (body, req, res) => fn(body, await requireTeacher(req, res));

// ---------- Đề thi ----------
const ownExam = async (code, me, select = 'code,owner') => {
  const [row] = await rest('GET', 'exams', { code: `eq.${String(code || '')}`, owner: `eq.${me.email}`, select });
  if (!row) throw new ApiError(404, 'not_found', 'Không tìm thấy đề thi này trong tài khoản của bạn.');
  return row;
};

const toInfo = (exam) => ({
  title: exam.config.title || 'Đề thi', subject: exam.config.subject || 'Toán', grade: exam.config.grade || '',
  duration: exam.config.duration, examMode: exam.config.examMode, questionCount: exam.questions.length
});

const cleanExam = (input, me) => {
  const code = String(input?.examCode || '');
  if (!/^\d{4,6}$/.test(code)) throw new ApiError(400, 'code', 'Mã phòng thi phải gồm 4 đến 6 chữ số.');
  if (!Array.isArray(input.questions) || !input.questions.length) throw new ApiError(400, 'questions', 'Đề thi chưa có câu hỏi.');
  const ids = new Set(input.questions.map(q => String(q?.id)));
  if (ids.size !== input.questions.length) throw new ApiError(400, 'questions', 'Có câu hỏi bị trùng mã. Hãy tải lại file .tex rồi tạo đề.');
  const cfg = { ...(input.config || {}) };
  delete cfg.images;
  cfg.duration = Math.max(1, Math.min(600, Number(cfg.duration) || 45));
  cfg.maxAttempts = Math.max(0, Math.min(99, Math.trunc(Number(cfg.maxAttempts)) || 0));
  cfg.examMode = cfg.examMode === 'practice' ? 'practice' : 'exam';
  const { images, ...rest_ } = input;
  const data = { ...rest_, examCode: code, config: cfg, examMode: cfg.examMode, createdBy: me.email };
  return { code, data, images: X.Exams.pickImages(data, images || {}) };
};

const countAttempts = async (code) => (await rest('GET', 'attempts', { exam_code: `eq.${code}`, select: 'id' })).length;

// ---------- Bài nộp ----------
const ownAttempt = async (id, me, select = '*') => {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw new ApiError(404, 'not_found', 'Không tìm thấy bài làm.');
  const [row] = await rest('GET', 'attempts', { id: `eq.${id}`, select });
  if (!row) throw new ApiError(404, 'not_found', 'Không tìm thấy bài làm.');
  await ownExam(row.exam_code, me);
  return row;
};

const toSubmission = (a) => ({
  id: a.id, examCode: a.exam_code, examMode: a.mode, studentName: a.student_name, studentClass: a.student_class,
  score: Number(a.score), rawScore: a.result?.rawScore, maxScore: a.result?.maxScore, essayPending: a.result?.essayPending,
  correctCount: a.result?.correctCount, totalCount: a.result?.totalCount, wrongCount: a.result?.wrongCount,
  details: a.result?.details || [], violations: a.violations, isTimeOut: a.is_timeout, submittedAt: a.submitted_at
});

module.exports = route({
  login: async ({ email, password }, req, res) => {
    const account = String(email || '').trim().toLowerCase();
    if (!account || !password) throw new ApiError(400, 'login', 'Vui lòng nhập email và mật khẩu.');
    const r = await auth('POST', 'token?grant_type=password', { body: { email: account, password: String(password) } });
    if (!r.ok || !r.data?.access_token) {
      if (r.status === 429) throw new ApiError(429, 'rate', 'Thử quá nhiều lần. Vui lòng đợi ít phút.');
      if (r.status >= 500) throw new ApiError(502, 'auth', 'Không kết nối được hệ thống đăng nhập. Vui lòng thử lại.');
      throw new ApiError(401, 'login', 'Email hoặc mật khẩu không đúng.');
    }
    const teacher = await findTeacher(r.data.user?.email);
    if (!teacher) throw new ApiError(403, 'not_teacher', 'Tài khoản này chưa được thêm vào danh sách giáo viên.');
    setSession(req, res, r.data);
    return { user: { email: teacher.email, name: teacher.name, role: 'teacher' } };
  },

  logout: async (_, req, res) => {
    const { noadd_at: token } = cookies(req);
    if (token) await auth('POST', 'logout?scope=local', { token }).catch(() => {});
    setSession(req, res, null);
    return { ok: true };
  },

  me: withTeacher(async (_, me) => ({ user: { email: me.email, name: me.name, role: 'teacher' } })),

  listExams: withTeacher(async (_, me) => {
    const rows = await rest('GET', 'exams', {
      owner: `eq.${me.email}`, select: 'code,info,is_active,created_at,config:data->config', order: 'created_at.desc'
    });
    return { exams: rows.map(r => ({
      examCode: r.code, config: r.config, examMode: r.info.examMode, isActive: r.is_active,
      createdAt: r.created_at, createdBy: me.email, questionCount: r.info.questionCount
    })) };
  }),

  getExam: withTeacher(async ({ code }, me) => {
    const row = await ownExam(code, me, 'code,data,images,is_active,created_at');
    return { exam: { ...row.data, images: row.images, isActive: row.is_active, createdAt: row.created_at } };
  }),

  saveExam: withTeacher(async ({ exam, overwrite }, me) => {
    const { code, data, images } = cleanExam(exam, me);
    const [old] = await rest('GET', 'exams', { code: `eq.${code}`, select: 'owner' });
    const fields = { info: toInfo(data), data, images, is_active: true };
    if (old) {
      if (old.owner !== me.email) throw new ApiError(409, 'code_taken', `Mã ${code} đã có giáo viên khác dùng. Hãy chọn mã khác.`);
      const used = await countAttempts(code);
      if (used) throw new ApiError(409, 'has_attempts', `Đề ${code} đã có ${used} bài làm nên không ghi đè được. Hãy chọn mã khác hoặc xóa đề cũ.`);
      if (!overwrite) throw new ApiError(409, 'exists', `Bạn đã có đề mang mã ${code}.`);
      await rest('PATCH', 'exams', { code: `eq.${code}`, owner: `eq.${me.email}`, select: 'code' }, { ...fields, created_at: new Date().toISOString() });
    } else {
      try {
        await rest('POST', 'exams', { select: 'code' }, { code, owner: me.email, ...fields });
      } catch (err) {
        if (err instanceof DbError && err.pgCode === '23505') throw new ApiError(409, 'code_taken', `Mã ${code} vừa được dùng. Hãy chọn mã khác.`);
        throw err;
      }
    }
    return { examCode: code };
  }),

  updateExam: withTeacher(async ({ code, examMode, isActive }, me) => {
    const row = await ownExam(code, me, 'code,info,data');
    const patch = {};
    if (typeof isActive === 'boolean') patch.is_active = isActive;
    if (examMode === 'exam' || examMode === 'practice') {
      patch.info = { ...row.info, examMode };
      patch.data = { ...row.data, examMode, config: { ...row.data.config, examMode } };
    }
    if (Object.keys(patch).length) await rest('PATCH', 'exams', { code: `eq.${row.code}`, select: 'code' }, patch);
    return { ok: true };
  }),

  deleteExam: withTeacher(async ({ code }, me) => {
    await ownExam(code, me);
    await rest('DELETE', 'exams', { code: `eq.${code}`, owner: `eq.${me.email}`, select: 'code' });
    return { ok: true };
  }),

  submissions: withTeacher(async ({ code }, me) => {
    const row = await ownExam(code, me, 'code,data');
    // Thu các bài đã quá giờ mà học sinh không nộp (tắt máy, mất mạng...)
    const limit = new Date(Date.now() - X.GRACE_MS).toISOString();
    const expired = await rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'is.null', deadline: `lt.${limit}` });
    for (const a of expired) await X.closeAttempt(a, row.data, a.answers, { timeout: true });

    const [done, open] = await Promise.all([
      rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'not.is.null', order: 'submitted_at.asc',
        select: 'id,exam_code,mode,student_name,student_class,score,result,violations,is_timeout,submitted_at' }),
      rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'is.null', order: 'started_at.asc',
        select: 'id,mode,student_name,student_class,started_at,deadline,saved_at,violations,token_hash,answers' })
    ]);
    return {
      submissions: done.map(toSubmission),
      open: open.map(a => ({
        id: a.id, examMode: a.mode, studentName: a.student_name, studentClass: a.student_class, startedAt: a.started_at,
        deadline: a.deadline, savedAt: a.saved_at, violations: a.violations, released: a.token_hash === null,
        answered: Object.values(a.answers || {}).filter(v => typeof v === 'string' ? v : Object.keys(v || {}).length).length
      }))
    };
  }),

  grade: withTeacher(async ({ id, grades }, me) => {
    const a = await ownAttempt(id, me);
    if (!a.submitted_at) throw new ApiError(409, 'open', 'Học sinh chưa nộp bài.');
    const details = a.result.details.map(d => {
      const key = String(d.questionId);
      if (d.type !== 'essay' || !grades || !Object.prototype.hasOwnProperty.call(grades, key)) return d;
      const value = grades[key];
      if (value === null) return { ...d, graded: false, earnedPoints: 0 };
      if (typeof value !== 'number' || !(value >= 0 && value <= d.maxPoints)) throw new ApiError(400, 'grade', `Điểm phải từ 0 đến ${d.maxPoints}.`);
      return { ...d, graded: true, earnedPoints: value };
    });
    const { totalScore, ...sum } = X.Submissions.summarizeDetails(details);
    const [saved] = await rest('PATCH', 'attempts', { id: `eq.${a.id}` }, { score: totalScore, result: { ...a.result, ...sum, totalScore, details } });
    return { submission: toSubmission(saved) };
  }),

  releaseAttempt: withTeacher(async ({ id }, me) => {
    const a = await ownAttempt(id, me, 'id,exam_code');
    const rows = await rest('PATCH', 'attempts', { id: `eq.${a.id}`, submitted_at: 'is.null', select: 'id' }, { token_hash: null });
    if (!rows.length) throw new ApiError(409, 'closed_attempt', 'Bài này đã được nộp.');
    return { ok: true };
  }),

  deleteAttempt: withTeacher(async ({ id }, me) => {
    const a = await ownAttempt(id, me, 'id,exam_code');
    await rest('DELETE', 'attempts', { id: `eq.${a.id}`, select: 'id' });
    return { ok: true };
  })
});
