/**
 * tex-parser.js
 * ============================================================
 * Parser thông minh cho file .tex đề thi Toán THCS Việt Nam
 * Phân tích cấu trúc LaTeX và trả về JSON có cấu trúc rõ ràng
 *
 * Tác giả: NoadD.Vo LMS System 3.0
 * Phiên bản: 1.0.0
 * ============================================================
 */

class TexParser {
  constructor() {
    // ----------------------------------------------------------------
    // Bản đồ sections mặc định theo cấu trúc đề thi chuẩn THCS
    // ----------------------------------------------------------------
    this._sectionMap = {
      'PHẦN I':  { id: 'part1', type: 'choice' },
      'PHẦN II': { id: 'part2', type: 'truefalse' },
      'PHẦN III':{ id: 'part3', type: 'shortanswer' },
      'PHẦN IV': { id: 'part4', type: 'essay' },
    };

    // Chữ cái đáp án cho câu trắc nghiệm
    this._choiceLetters  = ['A', 'B', 'C', 'D'];
    // Chữ cái đáp án cho câu Đúng/Sai và tự luận
    this._tfLetters      = ['a', 'b', 'c', 'd'];
  }

  // ==============================================================
  // PUBLIC: Điểm vào chính của parser
  // ==============================================================
  /**
   * Phân tích nội dung file .tex và trả về object JSON có cấu trúc
   * @param {string} texContent - Nội dung toàn bộ file .tex
   * @returns {Object} examData - JSON đề thi hoàn chỉnh
   */
  parse(texContent) {
    this.tikz = {};         // { 'tikz/<mã>.png': mã TikZ }
    this.tikzPreamble = '';

    // Bước 1: Tiền xử lý — chuẩn hóa nội dung
    const cleaned = this._preprocess(texContent);

    // Bước 2: Extract meta từ header (minipage đầu tiên)
    const meta = this._extractMeta(cleaned);

    // Bước 3: Extract danh sách sections (phần I, II, III, IV)
    const sections = this._extractSections(cleaned);

    // Bước 4: Extract tất cả câu hỏi
    const questions = this._extractAllQuestions(cleaned, sections);

    // Bước 4.1: Đảm bảo toàn bộ câu hỏi đều có section tương ứng (kể cả khi tạo nhanh từ template mẫu)
    if (questions.length > 0) {
      const defaultSectionDefs = {
        'part1': {
          id: 'part1',
          title: 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn',
          instruction: 'Mỗi câu hỏi thí sinh chỉ chọn một phương án.',
          type: 'choice',
          totalPoints: null
        },
        'part2': {
          id: 'part2',
          title: 'PHẦN II. Câu trắc nghiệm đúng sai',
          instruction: 'Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.',
          type: 'truefalse',
          totalPoints: null
        },
        'part3': {
          id: 'part3',
          title: 'PHẦN III. Câu trắc nghiệm trả lời ngắn',
          instruction: 'Thí sinh điền câu trả lời ngắn vào ô tương ứng.',
          type: 'shortanswer',
          totalPoints: null
        },
        'part4': {
          id: 'part4',
          title: 'PHẦN IV. Tự luận',
          instruction: 'Thí sinh trình bày lời giải chi tiết.',
          type: 'essay',
          totalPoints: null
        }
      };

      const existingSectionIds = new Set(sections.map(s => s.id));
      for (const q of questions) {
        const sId = q.sectionId || 'part1';
        if (!existingSectionIds.has(sId)) {
          existingSectionIds.add(sId);
          sections.push(defaultSectionDefs[sId] || {
            id: sId,
            title: `Phần ${sections.length + 1}`,
            instruction: '',
            type: q.type || 'choice',
            totalPoints: null
          });
        }
      }
      const order = { 'part1': 1, 'part2': 2, 'part3': 3, 'part4': 4 };
      sections.sort((a, b) => (order[a.id] || 99) - (order[b.id] || 99));
    }

    // Bước 4.2: Mỗi câu một id riêng (số câu có thể đánh lại từ 1 ở mỗi phần)
    this._ensureUniqueIds(questions);

    // Bước 5: Tổng hợp answer key
    const answerKey = this._buildAnswerKey(questions);

    // Bước 6: Cảnh báo cho giáo viên về nội dung chưa hiển thị được
    const warnings = [];
    warnings.push(...this._checkQuestions(questions, cleaned));

    return { meta, sections, questions, answerKey, warnings, tikz: this.tikz, tikzPreamble: this.tikzPreamble };
  }

  /**
   * Tìm các lỗi soạn đề khiến học sinh bị chấm sai
   */
  _checkQuestions(questions, tex) {
    const out = [];
    const name = (list) => list.map(q => q.displayNumber || q.id).join(', ');
    const report = (list, message) => { if (list.length) out.push(`Câu ${name(list)}: ${message}`); };

    const choices = questions.filter(q => q.type === 'choice');
    const correct = (q) => (q.options || []).filter(o => o.isCorrect).length;
    report(choices.filter(q => correct(q) === 0), 'chưa đánh dấu đáp án đúng (\\True).');
    report(choices.filter(q => correct(q) > 1), 'có nhiều hơn một đáp án đúng, máy chỉ nhận một.');
    report(choices.filter(q => (q.options || []).length !== 4), 'không đủ 4 phương án.');
    report(questions.filter(q => q.type === 'truefalse' && (q.tfItems || []).length !== 4), 'không đủ 4 ý đúng/sai.');
    report(questions.filter(q => q.type === 'shortanswer' && !String(q.shortAnswer || '').trim()), 'chưa có đáp án trong \\shortans{}.');

    for (const env of ['ex', 'bt']) {
      const begins = tex.split(`\\begin{${env}}`).length - 1;
      const ends = tex.split(`\\end{${env}}`).length - 1;
      if (begins !== ends) out.push(`Có ${begins} \\begin{${env}} nhưng ${ends} \\end{${env}}: có câu bị mất hoặc dính vào nhau.`);
    }
    return out;
  }

  /**
   * Giữ số câu gốc để hiển thị (displayNumber), cấp id mới cho câu bị trùng số
   */
  _ensureUniqueIds(questions) {
    const seen = new Set();
    let next = Math.max(0, ...questions.map(q => q.id)) + 1;
    for (const q of questions) {
      if (seen.has(q.id)) {
        q.displayNumber = q.id;
        q.id = next++;
      }
      seen.add(q.id);
    }
  }

  /**
   * Bỏ comment LaTeX (% đến hết dòng, trừ \\%). Giữ lại số câu ở dạng \\begin{ex}%Câu N
   */
  _stripComments(tex) {
    const out = [];
    for (const line of tex.split('\n')) {
      const m = line.match(/^((?:[^%\\]|\\.)*)%(.*)$/);
      if (!m) { out.push(line); continue; }
      const num = /\\begin\{(?:ex|bt)\}\s*(?:\[[^\]]*\])?\s*$/.test(m[1]) && m[2].match(/câu\s*(\d+)/i);
      if (num) out.push(`${m[1].trimEnd()}%Câu ${num[1]}`);
      else if (m[1].trim()) out.push(m[1]);
      // Dòng chỉ có comment: bỏ hẳn
    }
    return out.join('\n');
  }

  _hash(text) {
    let a = 0x811c9dc5, b = 5381;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
      b = (Math.imul(b, 33) + text.charCodeAt(i)) >>> 0;
    }
    return a.toString(36) + b.toString(36);
  }

  /** Các khai báo mà hình TikZ cần: thư viện, kiểu nét, màu tự đặt */
  _extractTikzSetup(tex) {
    const out = [];
    for (const m of tex.matchAll(/\\usetikzlibrary\s*\{[^}]*\}|\\definecolor\s*\{[^}]*\}\s*\{[^}]*\}\s*\{[^}]*\}|\\tikzstyle\s*\{[^}]*\}\s*=\s*\[[^\]]*\]/g)) out.push(m[0]);
    for (const m of tex.matchAll(/\\tikzset\s*(?=\{)/g)) {
      const body = this._extractBalancedBrace(tex, m.index + m[0].length);
      if (body) out.push(`\\tikzset{${body}}`);
    }
    return out.join('\n');
  }

  /**
   * Tìm \lệnh[..]{a}{b}... và thay bằng replace([a, b])
   */
  _replaceCommand(tex, name, count, replace) {
    const re = new RegExp(`\\\\(?:${name})(?![A-Za-z])\\s*(?:\\[[^\\]]*\\]\\s*)*(?=\\{)`);
    let done = '', rest = tex, m;
    while ((m = rest.match(re))) {
      let pos = m.index + m[0].length;
      const args = [];
      while (args.length < count) {
        const gap = rest.slice(pos).match(/^\s*/)[0].length;
        if (rest[pos + gap] !== '{') break;
        let depth = 0, end = pos + gap;
        for (; end < rest.length; end++) {
          if (rest[end] === '\\') { end++; continue; }
          if (rest[end] === '{') depth++;
          else if (rest[end] === '}' && --depth === 0) break;
        }
        if (end >= rest.length) break;
        args.push(rest.slice(pos + gap + 1, end));
        pos = end + 1;
      }
      if (args.length < count) { // thiếu tham số: để nguyên, đi tiếp
        done += rest.slice(0, m.index + m[0].length);
        rest = rest.slice(m.index + m[0].length);
        continue;
      }
      done += rest.slice(0, m.index);
      rest = replace(args) + rest.slice(pos); // có thể còn lệnh lồng bên trong
    }
    return done + rest;
  }

  _unwrapCommand(tex, name, count) {
    return this._replaceCommand(tex, name, count, args => args[count - 1]);
  }

  /**
   * \\immini[..]{nội dung}{hình} → nội dung rồi tới hình
   */
  _expandImmini(tex) {
    const re = /\\immini(?:L|R)?\*?\s*(?:\[[^\]]*\]\s*)*(?=\{)/;
    let s = tex, m;
    while ((m = s.match(re))) {
      const start = m.index + m[0].length;
      const args = this._extractConsecutiveBracedArgs(s.substring(start), 2);
      if (args.length < 2) { s = s.substring(0, m.index) + s.substring(start); continue; }
      let end = start;
      for (let k = 0; k < 2; k++) {
        while (s[end] !== '{') end++;
        let depth = 0;
        do { if (s[end] === '{') depth++; else if (s[end] === '}') depth--; end++; } while (depth > 0 && end < s.length);
      }
      s = `${s.substring(0, m.index)}${args[0]}\n${args[1]}\n${s.substring(end)}`;
    }
    return s;
  }

  // ==============================================================
  // BƯỚC 1: TIỀN XỬ LÝ
  // ==============================================================
  /**
   * Chuẩn hóa nội dung .tex trước khi parse:
   * - Bỏ comment LaTeX, chỉ giữ số câu (%Câu N) ngay sau \begin{ex} / \begin{bt}
   * - Xóa các lệnh layout không cần thiết
   * - Chuẩn hóa xuống dòng
   */
  _preprocess(tex) {
    let s = tex.replace(/\r\n?/g, '\n');

    // Bỏ comment trước tiên để câu đã comment không bị tính là câu hỏi
    s = this._stripComments(s);

    // Tài liệu đầy đủ: chỉ đọc phần giữa \begin{document} và \end{document}
    const start = s.indexOf('\\begin{document}');
    this.tikzPreamble = this._extractTikzSetup(s);
    if (start >= 0) {
      s = s.slice(start + '\\begin{document}'.length);
      const stop = s.lastIndexOf('\\end{document}');
      if (stop >= 0) s = s.slice(0, stop);
    }

    // Hình TikZ: thay bằng ảnh tikz/<mã>.png, Studio sẽ vẽ (TikzRenderer)
    s = this._unwrapCommand(s, 'resizebox\\*?', 3);
    s = this._unwrapCommand(s, 'scalebox', 2);
    s = s.replace(/\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g, (code) => {
      const path = `tikz/${this._hash(this.tikzPreamble + code)}.png`;
      this.tikz[path] = code;
      return `\\includegraphics{${path}}`;
    });

    s = this._expandImmini(s);

    // Xóa \setcounter{ex}{N} — không cần thiết cho parse
    s = s.replace(/\\setcounter\{ex\}\{\d+\}/g, '');

    // Convert \begin{align*}...\end{align*} → $$\begin{aligned}...\end{aligned}$$
    s = s.replace(/\\begin\{align\*?\}([\s\S]*?)\\end\{align\*?\}/g,
      (_, body) => `$$\\begin{aligned}${body.trim()}\\end{aligned}$$`);

    // Convert \begin{equation*}...\end{equation*} → $$...$$
    s = s.replace(/\\begin\{equation\*?\}([\s\S]*?)\\end\{equation\*?\}/g,
      (_, body) => `$$${body.trim()}$$`);

    // Xóa các lệnh layout (không ảnh hưởng đến nội dung)
    s = s.replace(/\\vspace\*?\{[^}]*\}/g, '');
    s = s.replace(/\\hspace\*?\{[^}]*\}/g, ' ');
    s = s.replace(/\\noindent\b/g, '');
    s = s.replace(/\\hfill\b/g, '');
    s = s.replace(/\\newpage\b/g, '');
    s = s.replace(/\\clearpage\b/g, '');
    s = s.replace(/\\pagestyle\{[^}]*\}/g, '');
    s = s.replace(/\\thispagestyle\{[^}]*\}/g, '');
    s = s.replace(/\\maketitle\b/g, '');

    // Xóa \dotfill
    s = s.replace(/\\dotfill\{?\}?/g, '……………………………………');

    return s;
  }

  // ==============================================================
  // BƯỚC 2: EXTRACT META
  // ==============================================================
  /**
   * Trích xuất thông tin header đề thi từ cấu trúc minipage đầu tiên
   */
  _extractMeta(tex) {
    const meta = {
      examCode:   this._generateExamCode(),
      title:      '',
      subject:    '',
      grade:      '',
      year:       '',
      duration:   90,
      school:     '',
      examNumber: '1',
      totalPages: 2,
    };

    // ----- Tên trường: từ \textbf{} đầu tiên trong minipage đầu -----
    const schoolMatch = tex.match(
      /\\begin\{minipage\}[^}]*\}[^{]*\\textbf\{([^}]+)\}/
    );
    if (schoolMatch) {
      meta.school = this._cleanText(schoolMatch[1]);
    }

    // ----- Số đề: (ĐỀ N) -----
    const deMatch = tex.match(/\(ĐỀ\s*(\d+)\)/i);
    if (deMatch) meta.examNumber = deMatch[1];

    // ----- Tiêu đề đề thi (dòng \textbf lớn nhất trong minipage thứ 2 hoặc chứa ĐỀ KIỂM TRA / ÔN TẬP) -----
    const titleMatch = tex.match(/\\textbf\{(ĐỀ\s+KIỂM\s+TRA[^}]+)\}/i) ||
                       tex.match(/\{\\Large\\bfseries\s+([^}]+)\}/i) ||
                       tex.match(/\\textbf\{(ÔN\s+TẬP[^}]+)\}/i) ||
                       tex.match(/\\begin\{minipage\}[^}]*\}[\s\S]*?\\textbf\{(ĐỀ[^}]+)\}/i) ||
                       tex.match(/\\textbf\{(ĐỀ[^}]+)\}/i) ||
                       tex.match(/(ÔN\s+TẬP\s+TOÁN[^\n\\]+)/i);
    if (titleMatch) {
      meta.title = this._cleanText(titleMatch[1]);
    }

    // ----- Năm học -----
    const yearMatch = tex.match(/NĂM HỌC\s+([\d\s\-–—]+)/i);
    if (yearMatch) meta.year = yearMatch[1].trim();

    // ----- Môn và lớp -----
    const monMatch = tex.match(/Môn:\s*([^-–—\\]+)[-–—]+\s*Lớp\s*([^\\}\s]+)/i);
    if (monMatch) {
      meta.subject = monMatch[1].trim();
      meta.grade   = `Lớp ${monMatch[2].trim()}`;
    } else if (meta.title && /TOÁN\s*(\d+)/i.test(meta.title)) {
      const gMatch = meta.title.match(/TOÁN\s*(\d+)/i);
      meta.subject = 'Toán';
      meta.grade   = `Lớp ${gMatch[1]}`;
    }

    // ----- Thời gian: số phút -----
    const tgMatch = tex.match(/Thời gian[^:]*:\s*(\d+)\s*phút/i);
    if (tgMatch) meta.duration = parseInt(tgMatch[1], 10);

    return meta;
  }

  // ==============================================================
  // BƯỚC 3: EXTRACT SECTIONS
  // ==============================================================
  /**
   * Trích xuất danh sách các phần trong đề thi
   * Tìm pattern: \textbf{PHẦN I. ...}
   */
  _extractSections(tex) {
    const sections = [];
    // Pattern tìm \textbf{PHẦN ...} hoặc \textbf{\textit{...}} v.v.
    const sectionPattern = /\\textbf\{(PHẦN\s+[IVX]+[^}]+)\}/gi;

    let match;
    while ((match = sectionPattern.exec(tex)) !== null) {
      const rawTitle = match[1].trim();

      // Xác định id và type từ chữ số La Mã chính xác (I, II, III, IV)
      const romanMatch = rawTitle.match(/^PHẦN\s+([IVX]+)\b/i);
      let sectionInfo = { id: `part${sections.length + 1}`, type: 'choice' };
      
      if (romanMatch) {
        const roman = romanMatch[1].toUpperCase();
        const romanMap = {
          'I':   { id: 'part1', type: 'choice' },
          'II':  { id: 'part2', type: 'truefalse' },
          'III': { id: 'part3', type: 'shortanswer' },
          'IV':  { id: 'part4', type: 'essay' }
        };
        if (romanMap[roman]) {
          sectionInfo = romanMap[roman];
        }
      }

      // Tránh trùng lặp (ví dụ gặp lại tiêu đề phần ở bảng đáp án cuối bài)
      if (sections.find(s => s.id === sectionInfo.id)) continue;

      // Trích xuất điểm từ tiêu đề: (X,0 điểm)
      const pointsMatch = rawTitle.match(/\((\d+[,\.]\d*)\s*điểm\)/i);
      const totalPoints = pointsMatch
        ? parseFloat(pointsMatch[1].replace(',', '.'))
        : null;

      // Trích xuất hướng dẫn (câu hỏi từ ... đến ...)
      const instrMatch = rawTitle.match(/Thí sinh trả lời[^.]+\./i)
        || rawTitle.match(/Mỗi câu[^.]+\./i);

      sections.push({
        id:          sectionInfo.id,
        title:       this._cleanText(rawTitle),
        instruction: instrMatch ? instrMatch[0].trim() : '',
        type:        sectionInfo.type,
        totalPoints: totalPoints,
      });
    }

    return sections;
  }

  // ==============================================================
  // BƯỚC 4: EXTRACT CÂU HỎI
  // ==============================================================
  /**
   * Trích xuất tất cả câu hỏi từ nội dung .tex
   */
  _extractAllQuestions(tex, sections) {
    const questions = [];
    let questionNumber = 0;

    // ----- Parse câu \begin{ex}...\end{ex} -----
    const exBlocks = this._extractBlocks(tex, 'ex');
    for (const block of exBlocks) {
      questionNumber++;
      const q = this._parseExBlock(block, questionNumber, sections);
      if (q) questions.push(q);
    }

    // ----- Parse câu \begin{bt}...\end{bt} (bài tập / tự luận) -----
    const btBlocks = this._extractBlocks(tex, 'bt');
    for (const block of btBlocks) {
      questionNumber++;
      const q = this._parseBtBlock(block, questionNumber, sections);
      if (q) questions.push(q);
    }

    return questions;
  }

  /**
   * Trích xuất tất cả block \begin{envName}...\end{envName}
   * Hỗ trợ lồng nhau bằng cách đếm mức lồng
   * @param {string} tex
   * @param {string} envName - 'ex' | 'bt'
   * @returns {string[]} Mảng nội dung bên trong mỗi block
   */
  _extractBlocks(tex, envName) {
    const blocks = [];
    const openTag  = `\\begin{${envName}}`;
    const closeTag = `\\end{${envName}}`;

    let pos = 0;
    while (pos < tex.length) {
      const start = tex.indexOf(openTag, pos);
      if (start === -1) break;

      // Đếm mức lồng để tìm \end{envName} tương ứng
      let depth = 1;
      let cur   = start + openTag.length;

      while (cur < tex.length && depth > 0) {
        const nextOpen  = tex.indexOf(openTag,  cur);
        const nextClose = tex.indexOf(closeTag, cur);

        if (nextClose === -1) break; // Không tìm thấy closing tag

        if (nextOpen !== -1 && nextOpen < nextClose) {
          depth++;
          cur = nextOpen + openTag.length;
        } else {
          depth--;
          if (depth === 0) {
            // Lấy nội dung bên trong block (không bao gồm tag)
            blocks.push(tex.substring(start + openTag.length, nextClose));
            cur = nextClose + closeTag.length;
          } else {
            cur = nextClose + closeTag.length;
          }
        }
      }

      pos = cur;
    }

    return blocks;
  }

  /**
   * Parse một block \begin{ex}...\end{ex}
   * Xác định type dựa trên: \choice, \choiceTF, \shortans
   */
  _parseExBlock(blockContent, number, sections) {
    // Comment LaTeX thường chứa số câu: %Câu 1
    const commentMatch = blockContent.match(/^%[Cc]âu\s*(\d+)/);
    const qNumber = commentMatch ? parseInt(commentMatch[1], 10) : number;

    // Xác định type câu hỏi
    let type = 'choice';
    if (/\\choiceTF\b/.test(blockContent)) type = 'truefalse';
    else if (/\\shortans\b/.test(blockContent)) type = 'shortanswer';

    // Xác định section
    const sectionId = this._getSectionId(type, sections);

    // Tách nội dung câu hỏi khỏi phần \choice/\choiceTF/\shortans
    const content = this._extractQuestionContent(blockContent, type);

    // Extract hình ảnh chính của câu hỏi (không lấy hình trong lời giải)
    const image = this._extractQuestionImage(blockContent, content);

    // Extract lời giải
    const solution = this._extractSolution(blockContent);

    // Parse options/tfItems/shortAnswer
    const question = {
      id:       qNumber,
      sectionId,
      type,
      content:  this._cleanTexContent(this._removeImage(content, image)),
      image,
      solution: solution ? this._cleanTexContent(solution) : null,
      points:   this._getDefaultPoints(type, sections, sectionId),
    };

    if (type === 'choice') {
      question.options    = this._parseChoiceOptions(blockContent);
      question.tfItems    = null;
      question.shortAnswer= null;
      question.essayParts = null;
      question.solutionParts = null;
    } else if (type === 'truefalse') {
      question.options    = null;
      question.tfItems    = this._parseTFItems(blockContent);
      question.shortAnswer= null;
      question.essayParts = null;
      question.solutionParts = null;
    } else if (type === 'shortanswer') {
      question.options    = null;
      question.tfItems    = null;
      question.shortAnswer= this._parseShortAnswer(blockContent);
      question.essayParts = null;
      question.solutionParts = null;
    }

    return question;
  }

  /**
   * Parse một block \begin{bt}...\end{bt} (tự luận)
   */
  _parseBtBlock(blockContent, number, sections) {
    const commentMatch = blockContent.match(/^%[Cc]âu\s*(\d+)/);
    const qNumber = commentMatch ? parseInt(commentMatch[1], 10) : number;

    const sectionId = this._getSectionId('essay', sections);

    // 1. Tách rõ ràng phần Đề bài và phần Lời giải
    let questionText = blockContent;
    let solutionText = '';

    const loiGiaiBeginMatch = blockContent.match(/\\begin\{loigiai\}/);
    const loiGiaiCmdMatch   = blockContent.match(/\\loigiai\{/);

    if (loiGiaiBeginMatch) {
      const idx = loiGiaiBeginMatch.index;
      questionText = blockContent.substring(0, idx);
      const afterBegin = blockContent.substring(idx + '\\begin{loigiai}'.length);
      const endIdx = afterBegin.lastIndexOf('\\end{loigiai}');
      solutionText = endIdx !== -1 ? afterBegin.substring(0, endIdx) : afterBegin;
    } else if (loiGiaiCmdMatch) {
      const idx = loiGiaiCmdMatch.index;
      questionText = blockContent.substring(0, idx);
      solutionText = this._extractBalancedBrace(blockContent, idx + '\\loigiai'.length) || '';
    }

    // 2. Điểm từ tiêu đề: (N,0 điểm)
    const pMatch = questionText.match(/\((\d+[,\.]?\d*)\s*điểm\)/i);
    const points = pMatch ? parseFloat(pMatch[1].replace(',', '.')) : 1.0;

    // Xóa điểm số khỏi questionText để không bị lặp lại trong nội dung
    questionText = questionText.replace(/\(\d+[,\.]?\d*\s*điểm\)\.?/i, '').trim();

    // 3. Phân tách câu hỏi: phần dẫn và các phần a), b) trong \begin{enumerate}
    let content = '';
    let essayParts = [];

    const enumMatch = questionText.match(/\\begin\{enumerate\}(?:\s*\[[^\]]*\])?([\s\S]*?)\\end\{enumerate\}/);
    if (enumMatch) {
      content = questionText.substring(0, enumMatch.index).trim();
      essayParts = this._parseEnumerateItems(enumMatch[1]);
    } else {
      content = questionText.trim();
    }

    // 4. Phân tách lời giải của các phần a), b)
    let solutionParts = [];
    if (solutionText.trim()) {
      const solEnumMatch = solutionText.match(/\\begin\{enumerate\}(?:\s*\[[^\]]*\])?([\s\S]*?)\\end\{enumerate\}/);
      if (solEnumMatch) {
        solutionParts = this._parseEnumerateItems(solEnumMatch[1]);
      } else {
        solutionParts = [{ letter: '', text: this._cleanTexContent(solutionText.trim()) }];
      }
    }

    // 5. Extract hình ảnh
    const image = this._extractImage(content) || (essayParts.length ? this._extractImage(questionText.replace(/\\begin\{enumerate\}[\s\S]*\\end\{enumerate\}/, '')) : null);

    return {
      id:            qNumber,
      sectionId,
      type:          'essay',
      content:       this._cleanTexContent(this._removeImage(content, image)),
      options:       null,
      tfItems:       null,
      shortAnswer:   null,
      essayParts:    essayParts.length ? essayParts : null,
      solution:      this._cleanTexContent(solutionText),
      solutionParts: solutionParts.length ? solutionParts : null,
      image,
      points,
    };
  }

  // ==============================================================
  // PARSE CÁC LOẠI ĐÁP ÁN
  // ==============================================================

  /**
   * Parse các lựa chọn từ \choice
   * Format: \choice {A} {B} {\True C} {D}
   */
  _parseChoiceOptions(blockContent) {
    const choiceMatch = blockContent.match(/\\choice(?!TF)\b(?:\[[^\]]*\])?([\s\S]*?)(?=\\loigiai|$)/);
    if (!choiceMatch) return [];

    const choiceBlock = choiceMatch[1];
    const items = this._extractConsecutiveBracedArgs(choiceBlock, 4);
    const options = [];

    items.forEach((text, index) => {
      const isCorrect = text.includes('\\True');
      const cleanText = text.replace(/\\True\s*/g, '').trim();
      options.push({
        letter:    this._choiceLetters[index] || String.fromCharCode(65 + index),
        text:      this._cleanTexContent(cleanText),
        isCorrect,
      });
    });

    return options;
  }

  /**
   * Parse các items từ \choiceTF
   * Format: \choiceTF {\True a} {b} {\True c} {d}
   */
  _parseTFItems(blockContent) {
    const tfMatch = blockContent.match(/\\choiceTF\b(?:\[[^\]]*\])?([\s\S]*?)(?=\\loigiai|$)/);
    if (!tfMatch) return [];

    const tfBlock = tfMatch[1];
    const items = this._extractConsecutiveBracedArgs(tfBlock, 4);
    const result  = [];

    items.forEach((text, index) => {
      const isCorrect = text.includes('\\True');
      const cleanText = text.replace(/\\True\s*/g, '').trim();
      result.push({
        letter:    this._tfLetters[index] || String.fromCharCode(97 + index),
        text:      this._cleanTexContent(cleanText),
        isCorrect,
      });
    });

    return result;
  }

  /**
   * Parse đáp án ngắn từ \shortans{answer}
   */
  _parseShortAnswer(blockContent) {
    const m = blockContent.match(/\\shortans\s*(?:\[[^\]]*\])?\s*(?=\{)/);
    return m ? (this._extractBalancedBrace(blockContent, m.index + m[0].length) || '').trim() : '';
  }

  /**
   * Parse các \item bên trong \begin{enumerate}
   * Chỉ tách ở độ sâu 0 để không bị tách nhầm \item trong \begin{itemize}
   */
  _parseEnumerateItems(enumContent) {
    const parts = [];
    const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const itemPositions = [];
    let envDepth = 0;

    const tokenRegex = /(\\begin\{(?:itemize|enumerate|itemchoice)\}|\\end\{(?:itemize|enumerate|itemchoice)\}|\\item\b)/g;
    let match;
    while ((match = tokenRegex.exec(enumContent)) !== null) {
      const token = match[1];
      if (token.startsWith('\\begin{')) {
        envDepth++;
      } else if (token.startsWith('\\end{')) {
        if (envDepth > 0) envDepth--;
      } else if (token === '\\item' && envDepth === 0) {
        itemPositions.push({ start: match.index, end: match.index + match[0].length });
      }
    }

    if (itemPositions.length === 0) {
      const plain = enumContent.split(/\\item\b/);
      plain.forEach((item, idx) => {
        if (idx === 0) return;
        const text = item.trim();
        if (!text) return;
        parts.push({
          letter: letters[idx - 1] || String.fromCharCode(96 + idx),
          text:   this._cleanTexContent(text),
          points: null,
        });
      });
      return parts;
    }

    for (let i = 0; i < itemPositions.length; i++) {
      const textStart = itemPositions[i].end;
      const textEnd = (i + 1 < itemPositions.length) ? itemPositions[i + 1].start : enumContent.length;
      let rawText = enumContent.substring(textStart, textEnd).trim();
      if (!rawText) continue;

      const pMatch = rawText.match(/\((\d+[,\.]?\d*)\s*điểm\)/i);
      const points = pMatch ? parseFloat(pMatch[1].replace(',', '.')) : null;
      rawText = rawText.replace(/\(\d+[,\.]?\d*\s*điểm\)\.?/i, '').trim();

      parts.push({
        letter: letters[i] || String.fromCharCode(97 + i),
        text:   this._cleanTexContent(rawText),
        points,
      });
    }

    return parts;
  }

  // ==============================================================
  // EXTRACT HELPERS
  // ==============================================================

  /**
   * Tách nội dung câu hỏi (bỏ phần sau \choice/\choiceTF/\shortans/\loigiai)
   */
  _extractQuestionContent(blockContent, type) {
    let stopPattern;
    if (type === 'choice')      stopPattern = /\\choice(?!TF)\b/;
    else if (type === 'truefalse')   stopPattern = /\\choiceTF\b/;
    else if (type === 'shortanswer') stopPattern = /\\shortans\b/;
    else                             stopPattern = /\\begin\{loigiai\}|\\begin\{enumerate\}/;

    const idx = blockContent.search(stopPattern);
    const raw = idx !== -1 ? blockContent.substring(0, idx) : blockContent;

    // Bỏ phần comment LaTeX đầu dòng: %Câu N
    return raw.replace(/^%[^\n]*\n?/, '').trim();
  }

  /**
   * Extract đường dẫn hình ảnh từ \includegraphics[...]{path}
   */
  _extractImage(blockContent) {
    const m = blockContent.match(/\\includegraphics[^{]*\{([^}]+)\}/);
    return m ? m[1].trim() : null;
  }

  /**
   * Hình chính của câu: ưu tiên hình trong đề dẫn, sau đó tới hình đặt sau các phương án
   */
  _extractQuestionImage(blockContent, content) {
    const inStem = this._extractImage(content);
    if (inStem) return inStem;

    const body = blockContent.split(/\\loigiai\b|\\begin\{loigiai\}/)[0];
    const cmd = body.match(/\\(?:choiceTF|choice|shortans)\b\s*(?:\[[^\]]*\])?/);
    if (!cmd) return null;
    let tail = body.substring(cmd.index + cmd[0].length);
    for (const arg of this._extractConsecutiveBracedArgs(tail, 4)) tail = tail.replace(arg, () => '');
    return this._extractImage(tail);
  }

  /**
   * Gỡ hình chính khỏi nội dung (đã hiển thị riêng), các hình còn lại giữ nguyên vị trí
   */
  _removeImage(content, image) {
    if (!image) return content;
    let done = false;
    return content.replace(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g, (all, path) => {
      if (done || path.trim() !== image) return all;
      done = true;
      return '';
    });
  }

  /**
   * Extract lời giải từ \loigiai{...} hoặc \begin{loigiai}...\end{loigiai}
   */
  _extractSolution(blockContent) {
    // Dạng \loigiai{...} với ngoặc có thể lồng nhau
    const cmdMatch = blockContent.match(/\\loigiai\{/);
    if (cmdMatch) {
      const startIdx = blockContent.indexOf('\\loigiai{') + '\\loigiai{'.length;
      return this._extractBalancedBrace(blockContent, startIdx - 1);
    }

    // Dạng \begin{loigiai}...\end{loigiai}
    const envMatch = blockContent.match(
      /\\begin\{loigiai\}([\s\S]*?)\\end\{loigiai\}/
    );
    return envMatch ? envMatch[1].trim() : null;
  }

  /**
   * Trích xuất nội dung trong dấu ngoặc nhọn cân bằng bắt đầu tại vị trí pos
   * @param {string} s - Chuỗi nguồn
   * @param {number} openPos - Vị trí của dấu '{' mở
   */
  _extractBalancedBrace(s, openPos) {
    // Tìm dấu '{' tại hoặc sau openPos
    let start = s.indexOf('{', openPos);
    if (start === -1) return null;

    let depth = 1;
    let i     = start + 1;

    while (i < s.length && depth > 0) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
      i++;
    }

    return s.substring(start + 1, i - 1).trim();
  }

  /**
   * Trích xuất các đối số trong ngoặc nhọn {} liên tiếp
   * Hỗ trợ ngoặc lồng nhau
   * @param {string} s - Chuỗi cần phân tích
   * @returns {string[]} Mảng nội dung trong từng cặp {}
   */
  _extractBracedArgs(s) {
    const results = [];
    let i = 0;

    while (i < s.length) {
      // Tìm dấu '{' tiếp theo
      const openIdx = s.indexOf('{', i);
      if (openIdx === -1) break;

      // Tìm dấu '}' tương ứng (cân bằng)
      let depth = 1;
      let j     = openIdx + 1;

      while (j < s.length && depth > 0) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}') depth--;
        j++;
      }

      results.push(s.substring(openIdx + 1, j - 1));
      i = j;
    }

    return results;
  }

  /**
   * Trích xuất các đối số trong ngoặc nhọn {} liên tiếp trực tiếp sau lệnh
   * Chỉ trích xuất tối đa maxArgs (mặc định 4) và dừng ngay khi gặp ký tự khác
   */
  _extractConsecutiveBracedArgs(s, maxArgs = 4) {
    const results = [];
    let i = 0;
    while (i < s.length && /\s/.test(s[i])) i++;

    while (i < s.length && results.length < maxArgs) {
      if (s[i] !== '{') break;
      const openIdx = i;
      let depth = 1;
      let j = openIdx + 1;
      while (j < s.length && depth > 0) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}') depth--;
        j++;
      }
      results.push(s.substring(openIdx + 1, j - 1).trim());
      i = j;
      while (i < s.length && /\s/.test(s[i])) i++;
    }

    return results;
  }

  /**
   * Lấy nội dung enumerate đầu tiên trong block
   */
  _getFirstEnumerate(blockContent) {
    const m = blockContent.match(
      /\\begin\{enumerate\}[^\{]*([\s\S]*?)\\end\{enumerate\}/
    );
    return m ? m[1] : null;
  }

  // ==============================================================
  // BƯỚC 5: BUILD ANSWER KEY
  // ==============================================================
  /**
   * Tổng hợp đáp án từ danh sách câu hỏi
   */
  _buildAnswerKey(questions) {
    const answerKey = {};

    // Nhóm câu hỏi theo section
    const bySection = {};
    for (const q of questions) {
      if (!bySection[q.sectionId]) bySection[q.sectionId] = [];
      bySection[q.sectionId].push(q);
    }

    // Phần I: TN nhiều phương án → mảng chữ cái đáp án đúng
    if (bySection.part1) {
      answerKey.part1 = bySection.part1.map(q => {
        if (!q.options) return null;
        const correct = q.options.find(o => o.isCorrect);
        return correct ? correct.letter : null;
      });
    }

    // Phần II: Đúng/Sai → mảng mảng boolean
    if (bySection.part2) {
      answerKey.part2 = bySection.part2.map(q => {
        if (!q.tfItems) return [];
        return q.tfItems.map(item => item.isCorrect);
      });
    }

    // Phần III: Trả lời ngắn → mảng string
    if (bySection.part3) {
      answerKey.part3 = bySection.part3.map(q => q.shortAnswer || '');
    }

    // Phần IV: Tự luận → không có đáp án tự động
    if (bySection.part4) {
      answerKey.part4 = null;
    }

    return answerKey;
  }

  // ==============================================================
  // UTILITY METHODS
  // ==============================================================

  /**
   * Xác định sectionId dựa trên type câu hỏi và danh sách sections
   */
  _getSectionId(type, sections) {
    const typeMap = {
      'choice':      'part1',
      'truefalse':   'part2',
      'shortanswer': 'part3',
      'essay':       'part4',
    };
    const defaultId = typeMap[type] || 'part1';

    // Kiểm tra xem section có tồn tại không
    const exists = sections.find(s => s.id === defaultId);
    return exists ? defaultId : defaultId; // fallback
  }

  /**
   * Lấy điểm mặc định cho mỗi câu hỏi dựa trên loại
   */
  _getDefaultPoints(type, sections, sectionId) {
    // Điểm chuẩn theo cấu trúc đề thi chuẩn BGD (Tổng 10 điểm):
    // - Phần I (Trắc nghiệm): 12 câu x 0.25 = 3.0 điểm
    // - Phần II (Đúng/Sai): 2 câu x 1.0 = 2.0 điểm
    // - Phần III (Trả lời ngắn): 4 câu x 0.5 = 2.0 điểm
    // - Phần IV (Tự luận): 3 câu x 1.0 = 3.0 điểm
    const defaults = { choice: 0.25, truefalse: 1.0, shortanswer: 0.5, essay: 1.0 };
    return defaults[type] || 0.25;
  }

  /**
   * Tạo mã đề thi ngẫu nhiên (chỉ gồm các chữ số)
   */
  _generateExamCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  /**
   * Làm sạch text đơn giản (bỏ các lệnh LaTeX không cần thiết)
   * Giữ nguyên math ($...$, $$...$$) để KaTeX render
   */
  _cleanText(text) {
    return text
      .replace(/\\textbf\{([^}]+)\}/g,  '$1')
      .replace(/\\textit\{([^}]+)\}/g,  '$1')
      .replace(/\\emph\{([^}]+)\}/g,    '$1')
      .replace(/\\text\{([^}]+)\}/g,    '$1')
      .replace(/\\underline\{([^}]+)\}/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Vị trí này có nằm trong công thức $...$ hay không */
  _insideMath(text, offset) {
    const before = text.slice(0, offset).replace(/\\[\\$]/g, '');
    return before.split('$$').length % 2 === 0 ||
      before.split('$$').join('').split('$').length % 2 === 0 ||
      before.lastIndexOf('\\[') > before.lastIndexOf('\\]');
  }

  _renderTable(body) {
    // Giữ nguyên công thức khi tách ô, vì & và \\ có thể nằm trong công thức
    const math = [];
    const text = body.replace(/\$\$[\s\S]*?\$\$|\$(?:\\[\s\S]|[^$\\])*\$/g, m => `\u0001${math.push(m) - 1}\u0001`)
      .replace(/\\(?:hline|toprule|midrule|bottomrule)\b|\\cline\{[^}]*\}/g, '');
    const rows = text.split(/\\\\(?:\[[^\]]*\])?/).filter(r => r.trim());
    const cell = (c) => {
      const multi = c.match(/^\s*\\multicolumn\{(\d+)\}\{[^}]*\}\{([\s\S]*)\}\s*$/);
      return multi ? `<td colspan="${multi[1]}">${multi[2].trim()}</td>` : `<td>${c.trim()}</td>`;
    };
    const html = rows.map(r => `<tr>${r.split(/(?<!\\)&/).map(cell).join('')}</tr>`).join('');
    return `<table class="exam-table">${html}</table>`.replace(/\u0001(\d+)\u0001/g, (_, i) => math[i]);
  }

  /**
   * Đổi các lệnh định dạng chữ của LaTeX sang HTML, không đụng tới công thức toán
   */
  _formatText(input) {
    const keep = [];
    const hold = (m) => `\u0002${keep.push(m) - 1}\u0002`;
    let s = input.replace(/\\\$/g, () => hold('&#36;'))
      .replace(/\$\$[\s\S]*?\$\$|\$(?:\\[\s\S]|[^$\\])*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\](?!\])|<exam-img [^>]*><\/exam-img>/g, hold);

    const wrap = (name, open, close) => { s = this._replaceCommand(s, name, 1, ([a]) => `${open}${a}${close}`); };
    wrap('textbf', '<strong>', '</strong>');
    wrap('textit|emph|textsl', '<em>', '</em>');
    wrap('underline|uline', '<u>', '</u>');
    wrap('textsuperscript', '<sup>', '</sup>');
    wrap('textsubscript', '<sub>', '</sub>');
    wrap('fbox|framebox', '<span class="exam-box">', '</span>');
    wrap('centerline', '<div style="text-align:center">', '</div>');
    wrap('text|textrm|textnormal|textsf|texttt|textsc|mbox|hbox', '', '');
    s = this._replaceCommand(s, 'textcolor', 2, ([c, a]) => /^[a-z]+$/i.test(c) ? `<span style="color:${c}">${a}</span>` : a);
    s = this._replaceCommand(s, 'colorbox|parbox', 2, ([, a]) => a);

    // {\bf ...}, {\itshape ...}
    const group = (names, tag) => {
      s = s.replace(new RegExp(`\\{\\s*\\\\(?:${names})(?![A-Za-z])\\s*([^{}]*)\\}`, 'g'), `<${tag}>$1</${tag}>`);
    };
    group('bf|bfseries', 'strong');
    group('it|itshape|sl|em', 'em');

    const symbols = { '%': '%', '&': '&amp;', '#': '#', _: '_', '{': '&#123;', '}': '&#125;' };
    return s
      .replace(/\\\\\*?(?:[ \t]*\[[\d.]+\s*[a-z]+\])?|\\(?:newline|linebreak|par)(?![A-Za-z])/g, '<br>')
      .replace(/\\([%&#_{}])/g, (_, c) => symbols[c])
      .replace(/\\(?:dots|ldots|textellipsis)(?![A-Za-z])\s*/g, '…')
      .replace(/\\(?:textdegree|degree)(?![A-Za-z])/g, '°')
      .replace(/\\q?quad(?![A-Za-z])/g, ' ')
      .replace(/\\[,;:! ]/g, ' ').replace(/~/g, ' ')
      .replace(/---/g, '—').replace(/--/g, '–').replace(/``/g, '“').replace(/''/g, '”')
      .replace(/\\(?:bfseries|itshape|bf|it|rm|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|indent|smallskip|medskip|bigskip|allowdisplaybreaks|raggedright|boldmath|columnbreak|pagebreak|strut|ignorespaces|displaystyle|selectfont|color\{[^}]*\})(?![A-Za-z])/g, '')
      .replace(/\{([^{}]*)\}/g, '$1')
      .replace(/\n[ \t]*\n\s*/g, '<br>')
      .replace(/\u0002(\d+)\u0002/g, (_, i) => keep[i]);
  }

  /**
   * Làm sạch nội dung LaTeX đầy đủ:
   * - Giữ nguyên math, \textbf, \textit
   * - Xóa các lệnh layout thừa
   * - Xóa comment %Câu N
   */
  _cleanTexContent(tex) {
    if (!tex) return '';

    let s = tex;

    // 1. Bỏ dấu số câu (%Câu N) còn sót; các comment khác đã bỏ ở bước tiền xử lý
    s = s.replace(/^%[^\n]*\n?/gm, '');

    // 1.1 Escape < > để trình duyệt không hiểu nhầm $a<b$ là thẻ HTML (các thẻ HTML được tạo ở bước sau)
    s = s.replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // 2. Xóa môi trường chỉ dùng để dàn trang (giữ nội dung)
    s = s.replace(/\\begin\{minipage\}(?:\[[^\]]*\])*\{[^}]*\}/g, '');
    s = s.replace(/\\begin\{multicols\*?\}\{[^}]*\}/g, '');
    s = s.replace(/\\(?:begin|end)\{(?:minipage|multicols\*?|figure|table|flushleft|flushright)\}(?:\[[^\]]*\])?/g, '');

    // 2.1 Bảng
    s = s.replace(/\\begin\{tabular\}(?:\[[^\]]*\])?\{(?:[^{}]|\{[^{}]*\})*\}([\s\S]*?)\\end\{tabular\}/g,
      (all, body, offset, whole) => this._insideMath(whole, offset) ? all : this._renderTable(body));

    // 3. Hình nằm trong nội dung: đánh dấu vị trí, TexRenderer sẽ thay bằng ảnh thật
    s = s.replace(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g,
      (_, path) => `<exam-img data-path="${path.trim().replace(/"/g, '&quot;')}"></exam-img>`);

    // 4. Chuyển đổi môi trường itemchoice (lời giải câu đúng sai)
    s = s.replace(/\\begin\{itemchoice\}([\s\S]*?)\\end\{itemchoice\}/g, (_, inner) => {
      const items = inner.split(/\\item\b/).map(x => x.trim()).filter(Boolean);
      return `<div class="loigiai-itemchoice">${items.map(it => `<div class="loigiai-row">• ${it}</div>`).join('\n')}</div>`;
    });

    // 4.1 Danh sách đánh số a), 1)...
    s = s.replace(/\\begin\{enumerate\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{enumerate\}/g, (_, label, inner) => {
      const pattern = (label || '1.').split(',')[0].replace(/label\s*=\s*/, '').replace(/\\(alph|Alph|arabic|roman|Roman)\*?/g,
        (m, k) => ({ alph: 'a', Alph: 'A', arabic: '1', roman: 'i', Roman: 'I' })[k]).replace(/\\[a-z]+|[{}]/g, '');
      const key = pattern.match(/[aA1iI]/)?.[0] || '1';
      const roman = (i) => ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][i] || String(i + 1);
      const num = (i) => ({
        a: String.fromCharCode(97 + i), A: String.fromCharCode(65 + i), 1: String(i + 1), i: roman(i), I: roman(i).toUpperCase()
      })[key];
      return inner.split(/\\item\b/).slice(1)
        .map((it, i) => `<div class="exam-enum-item">${pattern.replace(key, num(i))} ${it.trim()}</div>`).join('');
    });

    // 5. Chuyển đổi môi trường itemize thành danh sách HTML
    s = s.replace(/\\begin\{itemize\}([\s\S]*?)\\end\{itemize\}/g, (_, inner) => {
      const items = inner.split(/\\item\b/).map(x => x.trim()).filter(Boolean);
      return `<ul class="exam-bullet-list">${items.map(it => `<li>${it}</li>`).join('')}</ul>`;
    });

    // 6. Xóa các thẻ môi trường sót lại nếu có
    s = s.replace(/\\(?:begin|end)\{itemchoice\}/g, '');
    s = s.replace(/\\(?:begin|end)\{itemize\}/g, '');
    s = s.replace(/\\(?:begin|end)\{enumerate\}(?:\[[^\]]*\])?/g, '');
    s = s.replace(/\\(?:begin|end)\{loigiai\}/g, '');
    s = s.replace(/\\(?:begin|end)\{center\}/g, '');

    // 7. Thay thế bất kỳ \item nào còn lại thành dấu bullet •
    s = s.replace(/\\item\s*/g, '• ');

    // 8. Định dạng chữ ngoài công thức toán
    s = this._formatText(s);

    // 9. Xóa các lệnh layout
    s = s.replace(/\\vspace\*?\{[^}]*\}/g, '');
    s = s.replace(/\\hspace\*?\{[^}]*\}/g, ' ');
    s = s.replace(/\\noindent\b/g, '');
    s = s.replace(/\\centering\b/g, '');
    s = s.replace(/\\hfill\b/g, '');
    s = s.replace(/\\dotfill\{?\}?/g, '……………………………………');

    // 10. Chuẩn hóa khoảng trắng
    s = s.replace(/[ \t]+/g, ' ');
    s = s.replace(/\n{3,}/g, '\n\n');
    s = s.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, '');

    return s;
  }
}

// ================================================================
// Export cho trình duyệt (window) và Node.js (module)
// ================================================================
if (typeof window !== 'undefined') {
  window.TexParser = TexParser;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TexParser };
}
