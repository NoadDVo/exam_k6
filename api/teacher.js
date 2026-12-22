/**
 * API cho giáo viên: đăng nhập, quản lý đề, xem bài nộp, chấm tự luận
 */
const crypto = require('crypto');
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
  duration: exam.config.duration, practiceMinutes: exam.config.practiceMinutes, examMode: exam.config.examMode, questionCount: exam.questions.length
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
  cfg.practiceMinutes = Math.max(0, Math.min(600, Math.trunc(Number(cfg.practiceMinutes)) || 0));
  cfg.examMode = cfg.examMode === 'practice' ? 'practice' : 'exam';
  const { images, ...rest_ } = input;
  const data = { ...rest_, examCode: code, config: cfg, examMode: cfg.examMode, createdBy: me.email };
  return { code, data, images: X.Exams.pickImages(data, images || {}) };
};

// ---------- Lớp học ----------
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const ownClass = async (id, me) => {
  // Lớp dùng chung cho mọi giáo viên trong danh sách; cột owner chỉ ghi người tạo
  const [row] = UUID.test(String(id || '')) ? await rest('GET', 'classes', { id: `eq.${id}` }) : [];
  if (!row) throw new ApiError(404, 'not_found', 'Không tìm thấy lớp này.');
  return row;
};

/** Chỉ giữ những lớp có thật (lớp dùng chung cho mọi giáo viên) */
const cleanClassIds = async (ids, me) => {
  const list = [...new Set(Array.isArray(ids) ? ids.map(String).filter(id => UUID.test(id)) : [])].slice(0, 50);
  if (!list.length) return [];
  return (await rest('GET', 'classes', { id: `in.(${list.join(',')})`, select: 'id' })).map(c => c.id);
};

const cleanText = (v, max) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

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
  id: a.id, studentId: a.student_id, examCode: a.exam_code, examMode: a.mode, studentName: a.student_name, studentClass: a.student_class,
  score: Number(a.score), rawScore: a.result?.rawScore, maxScore: a.result?.maxScore, essayPending: a.result?.essayPending,
  correctCount: a.result?.correctCount, totalCount: a.result?.totalCount, wrongCount: a.result?.wrongCount,
  details: a.result?.details || [], violations: a.violations, isTimeOut: a.is_timeout, submittedAt: a.submitted_at
});

// ---------- Mật khẩu ----------
const newPassword = (value) => {
  const p = String(value || '');
  if (p.length < 8) throw new ApiError(400, 'weak_password', 'Mật khẩu mới cần ít nhất 8 ký tự.');
  if (p.length > 72) throw new ApiError(400, 'weak_password', 'Mật khẩu mới dài quá 72 ký tự.');
  return p;
};

/** Đổi mật khẩu trên Supabase bằng phiên của chính người đó */
const setPassword = async (token, password) => {
  const r = await auth('PUT', 'user', { token, body: { password } });
  if (r.ok) return;
  const code = r.data?.error_code || r.data?.code;
  if (code === 'same_password') throw new ApiError(400, 'same_password', 'Mật khẩu mới phải khác mật khẩu cũ.');
  if (code === 'weak_password') throw new ApiError(400, 'weak_password', 'Mật khẩu mới quá yếu. Hãy dùng mật khẩu dài hơn, có cả chữ và số.');
  if (r.status === 429) throw new ApiError(429, 'rate', 'Thử quá nhiều lần. Vui lòng đợi ít phút.');
  throw new ApiError(502, 'auth', 'Không đổi được mật khẩu. Vui lòng thử lại.');
};

const siteUrl = (req) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return `${proto}://${host}`;
};

module.exports = route({
  /** Quên mật khẩu: Supabase gửi email có đường dẫn đặt mật khẩu mới về trang đăng nhập */
  forgotPassword: async ({ email }, req) => {
    const account = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)) throw new ApiError(400, 'email', 'Vui lòng nhập đúng email đăng nhập.');
    // Chỉ gửi cho email có trong danh sách giáo viên; trả lời giống nhau để người lạ không dò được email
    if (await findTeacher(account)) {
      const r = await auth('POST', `recover?redirect_to=${encodeURIComponent(`${siteUrl(req)}/index.html`)}`, { body: { email: account } });
      if (r.status === 429) throw new ApiError(429, 'rate', 'Vừa gửi email rồi. Vui lòng đợi ít phút rồi thử lại.');
      if (!r.ok) {
        console.error('[recover]', r.status, r.data);
        throw new ApiError(502, 'mail', 'Hệ thống chưa gửi được email. Nhờ người quản trị kiểm tra phần gửi thư (SMTP) của Supabase.');
      }
    }
    return { ok: true };
  },

  /** Mở đường dẫn trong email rồi đặt mật khẩu mới */
  resetPassword: async ({ accessToken, password }) => {
    const p = newPassword(password);
    const token = String(accessToken || '');
    const expired = new ApiError(400, 'link', 'Đường dẫn đã hết hạn hoặc đã dùng rồi. Hãy bấm "Quên mật khẩu" để nhận email mới.');
    if (!token || token.length > 4000) throw expired;
    const u = await auth('GET', 'user', { token });
    if (!u.ok || !u.data?.email) throw expired;
    if (!await findTeacher(u.data.email)) throw new ApiError(403, 'not_teacher', 'Tài khoản này chưa được thêm vào danh sách giáo viên.');
    await setPassword(token, p);
    await auth('POST', 'logout?scope=local', { token }).catch(() => {});
    return { ok: true, email: u.data.email };
  },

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

  /** Giáo viên tự đổi tên hiển thị */
  updateName: withTeacher(async ({ name }, me) => {
    const title = cleanText(name, 60);
    if (!title) throw new ApiError(400, 'name', 'Vui lòng nhập tên hiển thị.');
    await rest('PATCH', 'teachers', { email: `eq.${me.email}` }, { name: title });
    return { user: { email: me.email, name: title, role: 'teacher' } };
  }),

  /** Đang đăng nhập: nhập mật khẩu cũ để đổi sang mật khẩu mới */
  changePassword: withTeacher(async ({ oldPassword, password }, me) => {
    const p = newPassword(password);
    const r = await auth('POST', 'token?grant_type=password', { body: { email: me.email, password: String(oldPassword || '') } });
    if (r.status === 429) throw new ApiError(429, 'rate', 'Thử quá nhiều lần. Vui lòng đợi ít phút.');
    if (!r.ok || !r.data?.access_token) throw new ApiError(400, 'wrong_password', 'Mật khẩu hiện tại không đúng.');
    await setPassword(r.data.access_token, p);
    return { ok: true };
  }),

  listExams: withTeacher(async (_, me) => {
    const rows = await rest('GET', 'exams', {
      owner: `eq.${me.email}`, select: 'code,info,is_active,created_at,class_ids,config:data->config', order: 'created_at.desc'
    });
    return { exams: rows.map(r => ({
      examCode: r.code, config: r.config, examMode: r.info.examMode, isActive: r.is_active, classIds: r.class_ids,
      createdAt: r.created_at, createdBy: me.email, questionCount: r.info.questionCount
    })) };
  }),

  getExam: withTeacher(async ({ code }, me) => {
    const row = await ownExam(code, me, 'code,data,images,is_active,created_at');
    return { exam: { ...row.data, images: row.images, isActive: row.is_active, createdAt: row.created_at } };
  }),

  saveExam: withTeacher(async ({ exam, overwrite, classIds }, me) => {
    const { code, data, images } = cleanExam(exam, me);
    const [old] = await rest('GET', 'exams', { code: `eq.${code}`, select: 'owner' });
    const fields = { info: toInfo(data), data, images, is_active: true, class_ids: await cleanClassIds(classIds, me) };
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

  updateExam: withTeacher(async ({ code, examMode, isActive, classIds, settings }, me) => {
    const row = await ownExam(code, me, 'code,info,data');
    const patch = {};
    if (settings && typeof settings === 'object') {
      // Cài đặt đề: chỉ nhận các mục được phép sửa. Bài đang làm giữ giờ cũ; lượt làm mới theo cài đặt mới.
      const s = settings, cfg = { ...row.data.config };
      const num = (v, min, max, def) => Math.max(min, Math.min(max, Math.trunc(Number(v)) || def));
      if (s.title !== undefined) cfg.title = cleanText(s.title, 200) || 'Đề thi';
      if (s.subject !== undefined) cfg.subject = cleanText(s.subject, 60);
      if (s.grade !== undefined) cfg.grade = cleanText(s.grade, 40);
      if (s.teacher !== undefined) cfg.teacher = cleanText(s.teacher, 80);
      if (s.duration !== undefined) cfg.duration = num(s.duration, 1, 600, 45);
      if (s.practiceMinutes !== undefined) cfg.practiceMinutes = num(s.practiceMinutes, 0, 600, 0);
      if (s.maxAttempts !== undefined) cfg.maxAttempts = num(s.maxAttempts, 0, 99, 0);
      for (const k of ['showScore', 'showAnswers', 'shuffleQuestions']) if (typeof s[k] === 'boolean') cfg[k] = s[k];
      if (s.examMode === 'exam' || s.examMode === 'practice') cfg.examMode = s.examMode;
      const data = { ...row.data, config: cfg, examMode: cfg.examMode };
      patch.data = data;
      patch.info = toInfo(data);
    }
    if (typeof isActive === 'boolean') patch.is_active = isActive;
    if (Array.isArray(classIds)) patch.class_ids = await cleanClassIds(classIds, me);
    if (!settings && (examMode === 'exam' || examMode === 'practice')) {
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

  listClasses: withTeacher(async (_, me) => ({
    classes: await rest('GET', 'classes', { select: 'id,name,students,max_attempts', order: 'name.asc' })
  })),

  saveClass: withTeacher(async ({ id, name, students, maxAttempts }, me) => {
    const max_attempts = Math.max(0, Math.min(99, Math.trunc(Number(maxAttempts)) || 0));
    const title = cleanText(name, 20);
    if (!title) throw new ApiError(400, 'name', 'Vui lòng nhập tên lớp.');
    const old = id ? await ownClass(id, me) : null;
    const same = (await rest('GET', 'classes', { select: 'id,name' }))
      .find(c => c.id !== old?.id && c.name.toLowerCase() === title.toLowerCase());
    if (same) throw new ApiError(409, 'class_exists', `Đã có lớp ${same.name}. Hãy mở lớp đó để sửa.`);
    const known = new Set((old?.students || []).map(s => s.id));
    const list = [];
    for (const s of Array.isArray(students) ? students.slice(0, 200) : []) {
      const studentName = cleanText(s?.name, 80);
      if (!studentName) continue;
      const keep = known.delete(s.id); // mỗi mã chỉ dùng cho một em
      list.push({ id: keep ? s.id : crypto.randomBytes(6).toString('hex'), name: studentName });
    }
    const [saved] = old
      ? await rest('PATCH', 'classes', { id: `eq.${old.id}` }, { name: title, students: list, max_attempts })
      : await rest('POST', 'classes', {}, { owner: me.email, name: title, students: list, max_attempts });
    return { id: saved.id };
  }),

  deleteClass: withTeacher(async ({ id }, me) => {
    const cls = await ownClass(id, me);
    const used = (await rest('GET', 'exams', { select: 'code,owner,class_ids' })).filter(e => e.class_ids.includes(cls.id));
    if (used.length) {
      const others = used.some(e => e.owner !== me.email) ? ' Đề của giáo viên khác thì nhờ người đó bỏ gắn.' : '';
      throw new ApiError(409, 'in_use', `Lớp ${cls.name} đang gắn với đề ${used.map(e => e.code).join(', ')}. Hãy bỏ gắn lớp ở tab Đề Thi trước.${others}`);
    }
    await rest('DELETE', 'classes', { id: `eq.${cls.id}`, select: 'id' });
    return { ok: true };
  }),

  submissions: withTeacher(async ({ code }, me) => {
    const row = await ownExam(code, me, 'code,data,class_ids');
    // Thu các bài đã quá giờ mà học sinh không nộp (tắt máy, mất mạng...)
    const limit = new Date(Date.now() - X.GRACE_MS).toISOString();
    const expired = await rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'is.null', deadline: `lt.${limit}` });
    for (const a of expired) await X.closeAttempt(a, row.data, a.answers, { timeout: true });

    const [done, open, classes] = await Promise.all([
      rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'not.is.null', order: 'submitted_at.asc',
        select: 'id,exam_code,mode,student_id,student_name,student_class,score,result,violations,is_timeout,submitted_at' }),
      rest('GET', 'attempts', { exam_code: `eq.${row.code}`, submitted_at: 'is.null', order: 'started_at.asc',
        select: 'id,mode,student_id,student_name,student_class,started_at,deadline,saved_at,violations,token_hash,answers' }),
      row.class_ids.length ? rest('GET', 'classes', { id: `in.(${row.class_ids.join(',')})`, select: 'id,name,students', order: 'name.asc' }) : []
    ]);
    return {
      classes,
      submissions: done.map(toSubmission),
      open: open.map(a => ({
        id: a.id, studentId: a.student_id, examMode: a.mode, studentName: a.student_name, studentClass: a.student_class, startedAt: a.started_at,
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
