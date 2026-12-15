/**
 * API cho học sinh: xem thông tin đề, bắt đầu / tiếp tục, lưu nháp, nộp bài
 */
const crypto = require('crypto');
const { rest, DbError } = require('./_lib/db');
const { ApiError, route } = require('./_lib/http');
const X = require('./_lib/exam');

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const cleanName = (v, max) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const toKey = (v) => v.toLowerCase();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const getExam = async (code, select) => {
  if (!/^\d{4,6}$/.test(String(code || ''))) throw new ApiError(404, 'not_found', `Không tìm thấy đề thi "${String(code || '').slice(0, 10)}". Kiểm tra lại mã.`);
  const [row] = await rest('GET', 'exams', { code: `eq.${code}`, select });
  if (!row) throw new ApiError(404, 'not_found', `Không tìm thấy đề thi "${code}". Kiểm tra lại mã.`);
  return row;
};

const getAttempt = async ({ attemptId, token }) => {
  if (!UUID.test(String(attemptId || '')) || typeof token !== 'string') return null;
  const [row] = await rest('GET', 'attempts', { id: `eq.${attemptId}`, token_hash: `eq.${hash(token)}` });
  return row || null;
};

const cleanCount = (v) => Math.max(0, Math.min(9999, Math.trunc(Number(v)) || 0));

const remainingOf = (attempt) => attempt.deadline
  ? Math.max(0, Math.round((Date.parse(attempt.deadline) - Date.now()) / 1000))
  : attempt.remaining_seconds;

/** Kết quả trả về sau khi nộp, theo đúng thiết lập hiện điểm / hiện đáp án của giáo viên */
const resultView = (attempt, exam, images) => {
  const cfg = exam.config || {};
  const canScore = cfg.showScore !== false, canAnswers = cfg.showAnswers !== false;
  const r = attempt.result || {};
  const view = {
    submitted: true, config: X.publicConfig(exam), examMode: attempt.mode,
    isTimeOut: attempt.is_timeout, submittedAt: attempt.submitted_at,
    studentName: attempt.student_name, studentClass: attempt.student_class
  };
  if (canScore) Object.assign(view, {
    score: Number(attempt.score), rawScore: r.rawScore, maxScore: r.maxScore, essayPending: r.essayPending,
    correctCount: r.correctCount, totalCount: r.totalCount, wrongCount: r.wrongCount
  });
  if (canAnswers) {
    const questions = X.orderQuestions(exam.questions, attempt.question_order);
    view.details = r.details;
    view.exam = { sections: exam.sections || [], questions, images: X.Exams.pickImages({ questions }, images) };
    Object.assign(view, { correctCount: r.correctCount, totalCount: r.totalCount, wrongCount: r.wrongCount });
  }
  return view;
};

const closedView = async (attempt) => {
  const row = await getExam(attempt.exam_code, 'data,images');
  return resultView(attempt, row.data, row.images);
};

const reload = async (id) => (await rest('GET', 'attempts', { id: `eq.${id}` }))[0];

module.exports = route({
  info: async ({ code }) => {
    const row = await getExam(code, 'code,info,is_active');
    if (!row.is_active) throw new ApiError(403, 'closed', 'Đề thi này hiện đang đóng.');
    return { examCode: row.code, ...row.info };
  },

  start: async (body) => {
    const name = cleanName(body.studentName, 80), cls = cleanName(body.studentClass, 20);
    if (!name || !cls) throw new ApiError(400, 'name', 'Vui lòng nhập họ tên và lớp.');
    const row = await getExam(body.code, 'code,data,images,is_active');
    const exam = row.data;
    const who = { exam_code: `eq.${row.code}`, name_key: `eq.${toKey(name)}`, class_key: `eq.${toKey(cls)}` };

    const open = (attempt, extra = {}) => ({
      attempt: {
        id: attempt.id, mode: attempt.mode, startedAt: attempt.started_at, remainingSeconds: remainingOf(attempt),
        questionOrder: attempt.question_order, answers: attempt.answers, violations: attempt.violations, ...extra
      },
      exam: X.toPublicExam(exam, row.images, attempt.question_order)
    });
    const expire = async (attempt) =>
      await X.closeAttempt(attempt, exam, attempt.answers, { timeout: true }) || await reload(attempt.id);

    // 1. Đúng máy đang làm dở: tiếp tục (hoặc xem kết quả nếu đã nộp)
    const mine = await getAttempt(body);
    if (mine && mine.exam_code === row.code && mine.name_key === toKey(name) && mine.class_key === toKey(cls)) {
      if (mine.submitted_at) return resultView(mine, exam, row.images);
      if (X.isExpired(mine)) return resultView(await expire(mine), exam, row.images);
      return open(mine, { resumed: 'own' });
    }

    // 2. Bài dở của học sinh này ở máy khác
    const [other] = await rest('GET', 'attempts', { ...who, submitted_at: 'is.null' });
    const token = crypto.randomBytes(24).toString('hex');
    if (other) {
      if (X.isExpired(other)) await expire(other);
      else {
        const [claimed] = other.token_hash === null
          ? await rest('PATCH', 'attempts', { id: `eq.${other.id}`, token_hash: 'is.null', submitted_at: 'is.null' }, { token_hash: hash(token) })
          : [];
        if (claimed) return open(claimed, { token, resumed: 'released' });
        throw new ApiError(409, 'in_progress', `${name} (${cls}) đang có bài làm dở trên máy khác. Nhờ giáo viên bấm "Cho vào lại" để tiếp tục trên máy này.`);
      }
    }

    // 3. Bắt đầu bài mới
    if (!row.is_active) throw new ApiError(403, 'closed', 'Đề thi này hiện đang đóng.');
    const mode = exam.config?.examMode === 'practice' ? 'practice' : 'exam';
    const max = Number(exam.config?.maxAttempts) || 0;
    if (mode === 'exam' && max > 0) {
      const done = await rest('GET', 'attempts', { ...who, submitted_at: 'not.is.null', select: 'id' });
      if (done.length >= max) throw new ApiError(403, 'max_attempts', `Bạn đã dùng hết ${max} lần làm bài cho đề này. Vui lòng liên hệ giáo viên!`);
    }
    const seconds = Math.max(1, Math.round((Number(exam.config?.duration) || 45) * 60));
    const now = Date.now();
    try {
      const [created] = await rest('POST', 'attempts', {}, {
        exam_code: row.code, token_hash: hash(token), student_name: name, student_class: cls,
        name_key: toKey(name), class_key: toKey(cls), mode,
        started_at: new Date(now).toISOString(),
        deadline: mode === 'exam' ? new Date(now + seconds * 1000).toISOString() : null,
        remaining_seconds: seconds, question_order: X.makeOrder(exam)
      });
      return open(created, { token });
    } catch (err) {
      if (err instanceof DbError && err.pgCode === '23505') throw new ApiError(409, 'in_progress', 'Bài thi đang được mở, vui lòng đợi vài giây rồi thử lại.');
      throw err;
    }
  },

  save: async (body) => {
    if (!UUID.test(String(body.attemptId || '')) || typeof body.token !== 'string') throw new ApiError(403, 'taken_over', 'Phiên làm bài không hợp lệ.');
    const limit = new Date(Date.now() - X.GRACE_MS).toISOString();
    const [row] = await rest('PATCH', 'attempts', {
      id: `eq.${body.attemptId}`, token_hash: `eq.${hash(body.token)}`, submitted_at: 'is.null',
      or: `(deadline.is.null,deadline.gt.${limit})`, select: 'deadline,remaining_seconds'
    }, {
      answers: X.cleanAnswers(body.answers), violations: cleanCount(body.violations), saved_at: new Date().toISOString(),
      ...(Number.isFinite(body.remainingSeconds) ? { remaining_seconds: Math.max(0, Math.min(86400, Math.round(body.remainingSeconds))) } : {})
    });
    if (row) return { ok: true, remainingSeconds: remainingOf(row) };
    const attempt = await getAttempt(body);
    if (!attempt) throw new ApiError(403, 'taken_over', 'Bài này đã được mở ở máy khác hoặc đã bị giáo viên xóa.');
    throw new ApiError(409, 'closed_attempt', 'Bài thi đã được thu.');
  },

  submit: async (body) => {
    const attempt = await getAttempt(body);
    if (!attempt) throw new ApiError(403, 'taken_over', 'Bài này đã được mở ở máy khác hoặc đã bị giáo viên xóa.');
    if (attempt.submitted_at) return closedView(attempt);
    const row = await getExam(attempt.exam_code, 'data,images');
    const late = X.isExpired(attempt);
    const closed = await X.closeAttempt(attempt, row.data, late ? attempt.answers : X.cleanAnswers(body.answers), {
      timeout: late || body.isTimeOut === true, violations: cleanCount(body.violations)
    });
    return resultView(closed || await reload(attempt.id), row.data, row.images);
  }
});
