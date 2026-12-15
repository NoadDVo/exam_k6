/**
 * Xử lý đề thi và chấm điểm trên máy chủ, dùng chung bộ chấm với trình duyệt (storage.js)
 */
const { rest } = require('./db');
const { Submissions, Exams } = require('../../assets/js/core/storage.js');
const { TexRenderer } = require('../../assets/js/tex/tex-renderer.js');

// Thời gian du di cho mạng chậm khi nộp bài lúc hết giờ
const GRACE_MS = 60 * 1000;

const publicConfig = (exam) => {
  const { teacher, examCode, images, ...cfg } = exam.config || {};
  return cfg;
};

/** Sắp câu theo thứ tự riêng của học sinh và đánh số 1..N */
const orderQuestions = (questions, order) => {
  const byId = new Map(questions.map(q => [String(q.id), q]));
  const list = (Array.isArray(order) && order.length === questions.length && order.every(id => byId.has(String(id))))
    ? order.map(id => byId.get(String(id))) : questions;
  return list.map((q, i) => ({ ...q, displayNumber: i + 1 }));
};

const makeOrder = (exam) => {
  const cfg = exam.config || {};
  const allowed = Array.isArray(cfg.shuffleSections) && cfg.shuffleSections.length ? cfg.shuffleSections : null;
  const sections = (exam.sections || []).map(s => s.id);
  const groups = new Map(sections.map(id => [id, []]));
  for (const q of exam.questions) {
    const id = q.sectionId || 'default';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(String(q.id));
  }
  for (const [id, list] of groups) {
    if (!cfg.shuffleQuestions || (allowed && !allowed.includes(id) && !allowed.includes('all'))) continue;
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  return [...groups.values()].flat();
};

/** Đề gửi cho học sinh đang làm bài: KHÔNG có đáp án và lời giải */
const toPublicExam = (exam, images, order) => {
  const renderer = new TexRenderer();
  const questions = orderQuestions(exam.questions, order).map(q => ({
    id: q.id, sectionId: q.sectionId, type: q.type, content: q.content, image: q.image || null,
    points: q.points, displayNumber: q.displayNumber,
    options: q.options ? q.options.map(o => ({ letter: o.letter, text: o.text })) : null,
    tfItems: q.tfItems ? q.tfItems.map(o => ({ letter: o.letter, text: o.text })) : null,
    essayParts: q.essayParts || null,
    ...(q.type === 'shortanswer' ? { answerType: renderer._getShortAnswerType(q) } : {})
  }));
  const pub = { examCode: exam.examCode, examMode: exam.config?.examMode || 'exam', config: publicConfig(exam), sections: exam.sections || [], questions };
  pub.images = Exams.pickImages(pub, images);
  return pub;
};

const grade = (exam, answers) => Submissions.calculateScore(exam, answers || {});

/** Chỉ nhận câu trả lời đúng dạng, tránh dữ liệu quá lớn hoặc lạ */
const cleanAnswers = (input) => {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  const KEY = /^[\w-]{1,40}$/;
  const text = (v) => v.slice(0, 10000);
  let size = 0;
  for (const [qId, value] of Object.entries(input).slice(0, 300)) {
    if (!KEY.test(qId) || qId === '__proto__') continue;
    if (typeof value === 'string') out[qId] = text(value);
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const parts = {};
      for (const [k, v] of Object.entries(value).slice(0, 20)) {
        if (!KEY.test(k) || k === '__proto__') continue;
        if (typeof v === 'boolean') parts[k] = v;
        else if (typeof v === 'string') parts[k] = text(v);
      }
      out[qId] = parts;
    } else continue;
    size += JSON.stringify(out[qId]).length;
    if (size > 300000) { delete out[qId]; break; }
  }
  return out;
};

const isExpired = (attempt) => Boolean(attempt.deadline) && Date.now() > Date.parse(attempt.deadline) + GRACE_MS;

/**
 * Chấm và khóa bài. Nếu bài đã được khóa bởi yêu cầu khác thì trả về null.
 */
const closeAttempt = async (attempt, exam, answers, { timeout, violations } = {}) => {
  const result = grade(exam, answers);
  const rows = await rest('PATCH', 'attempts', { id: `eq.${attempt.id}`, submitted_at: 'is.null' }, {
    answers, result, score: result.totalScore,
    is_timeout: Boolean(timeout),
    violations: violations ?? attempt.violations,
    submitted_at: timeout && attempt.deadline ? new Date(Math.min(Date.now(), Date.parse(attempt.deadline))).toISOString() : new Date().toISOString()
  });
  return rows[0] || null;
};

module.exports = { GRACE_MS, orderQuestions, makeOrder, toPublicExam, publicConfig, cleanAnswers, isExpired, closeAttempt, Submissions, Exams };
