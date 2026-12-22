/**
 * storage.js — Quản lý lưu trữ cục bộ (LocalStorage)
 * NoadD.Vo LMS & Exam System 3.0
 * 
 * Thay thế Firebase bằng LocalStorage + JSON tĩnh
 * Phù hợp với deploy GitHub Pages
 */

const Storage = (() => {
    // ============================================================
    // KEYS
    // ============================================================
    const KEYS = {
        AUTH_USER: 'noadd_auth_user',
        EXAMS: 'noadd_exams',
        SUBMISSIONS: 'noadd_submissions',
        SETTINGS: 'noadd_settings',
        CURRENT_SESSION: 'noadd_session',
        IMAGES: 'noadd_images',
    };

    // ============================================================
    // HELPERS
    // ============================================================

    /**
     * Lấy dữ liệu từ LocalStorage, parse JSON
     * @param {string} key - Tên key
     * @param {*} defaultValue - Giá trị mặc định nếu không có
     */
    // Chế độ máy chủ: đề và bài nộp chỉ giữ trong bộ nhớ trang, nguồn chính là máy chủ
    let serverData = null;

    const get = (key, defaultValue = null) => {
        if (serverData && key in serverData) return serverData[key];
        try {
            const item = localStorage.getItem(key);
            return item ? JSON.parse(item) : defaultValue;
        } catch (e) {
            console.error(`[Storage] Lỗi đọc key "${key}":`, e);
            return defaultValue;
        }
    };

    /**
     * Lưu dữ liệu vào LocalStorage dưới dạng JSON
     * @param {string} key - Tên key
     * @param {*} value - Giá trị cần lưu
     */
    const set = (key, value) => {
        if (serverData && key in serverData) {
            serverData[key] = value;
            return true;
        }
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            console.error(`[Storage] Lỗi ghi key "${key}":`, e);
            return false;
        }
    };

    /**
     * Xóa một key
     */
    const remove = (key) => {
        localStorage.removeItem(key);
    };

    /**
     * Tạo mã đề thi gồm 6 chữ số ngẫu nhiên (chỉ gồm các số)
     */
    const generateExamCode = () => {
        return String(Math.floor(100000 + Math.random() * 900000));
    };

    /**
     * Tạo UUID đơn giản
     */
    const generateId = () => {
        return Date.now().toString(36) + Math.random().toString(36).substr(2);
    };

    // ============================================================
    // AUTH & BẢO MẬT BĂM SHA-256 (CHỐNG LỘ QUA F12)
    // ============================================================

    /**
     * Băm chuỗi bằng thuật toán SHA-256 chuẩn Web Crypto
     */
    const sha256 = async (message) => {
        const msgBuffer = new TextEncoder().encode(message);
        const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    };

    // Danh sách tài khoản mặc định được băm SHA-256 (khớp với data/teachers.json)
    const DEFAULT_TEACHER_ACCOUNTS = {
        "noaddvo": {
            username: "noaddvo",
            email: "noaddvo",
            name: "Thầy NoadDVo",
            passwordHash: "84b1983ed82ba7faefaa2d558d2d891264e5565f850f3295431d84e08e3478d8",
            role: "teacher"
        },
        "lephuong_123": {
            username: "lephuong_123",
            email: "lephuong_123",
            name: "Cô Phương",
            passwordHash: "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92",
            role: "teacher"
        },
        "giaovien@gmail.com": {
            username: "giaovien@gmail.com",
            email: "giaovien@gmail.com",
            name: "Giáo Viên Bộ Môn",
            passwordHash: "240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9",
            role: "teacher"
        }
    };

    const Auth = {
        /**
         * Lấy danh sách tài khoản giáo viên đã lưu
         */
        getTeachers: () => {
            const stored = get('noadd_teachers', null);
            if (!stored) {
                // Khởi tạo từ danh sách cấu hình tự cấp mặc định
                set('noadd_teachers', DEFAULT_TEACHER_ACCOUNTS);
                return DEFAULT_TEACHER_ACCOUNTS;
            }
            // Đảm bảo các tài khoản hệ thống mới luôn được hợp nhất
            let updated = false;
            for (const [k, v] of Object.entries(DEFAULT_TEACHER_ACCOUNTS)) {
                if (!stored[k] || stored[k].passwordHash !== v.passwordHash) {
                    stored[k] = v;
                    updated = true;
                }
            }
            if (updated) {
                set('noadd_teachers', stored);
            }
            return stored;
        },

        /**
         * Nạp tài khoản từ file json nếu có
         */
        syncWithJson: async () => {
            try {
                const res = await fetch('data/teachers.json?v=' + Date.now());
                if (res.ok) {
                    const list = await res.json();
                    const current = Auth.getTeachers();
                    list.forEach(t => {
                        const key = (t.username || t.email).toLowerCase();
                        current[key] = {
                            username: t.username || t.email,
                            email: t.email || t.username,
                            name: t.name,
                            passwordHash: t.passwordHash,
                            role: t.role || 'teacher'
                        };
                    });
                    set('noadd_teachers', current);
                }
            } catch (e) {
                // Chạy offline/local fallback
            }
        },

        /**
         * Đăng nhập giáo viên có kiểm tra SHA-256 an toàn
         */
        login: async (account, password) => {
            await Auth.syncWithJson();
            const teachers = Auth.getTeachers();
            const normalized = account.trim().toLowerCase();

            // Tìm theo key, username hoặc email
            let teacher = teachers[normalized];
            if (!teacher) {
                for (const t of Object.values(teachers)) {
                    if ((t.username && t.username.toLowerCase() === normalized) ||
                        (t.email && t.email.toLowerCase() === normalized)) {
                        teacher = t;
                        break;
                    }
                }
            }

            if (!teacher) {
                return { success: false, message: 'Tài khoản không tồn tại hoặc chưa được cấp quyền!' };
            }

            const inputHash = await sha256(password);
            if (teacher.passwordHash !== inputHash) {
                return { success: false, message: 'Mật khẩu không chính xác!' };
            }

            const userData = { email: teacher.email || teacher.username, name: teacher.name, role: 'teacher' };
            set(KEYS.AUTH_USER, userData);
            return { success: true, user: userData };
        },

        /**
         * Đăng xuất
         */
        logout: () => {
            remove(KEYS.AUTH_USER);
            remove(KEYS.CURRENT_SESSION);
        },

        /**
         * Lấy user hiện tại
         */
        getCurrentUser: () => get(KEYS.AUTH_USER, null),

        /**
         * Kiểm tra đã đăng nhập chưa
         */
        /** Ghi nhận giáo viên đã được MÁY CHỦ xác thực (chỉ để hiển thị tên) */
        setServerUser: (user) => set(KEYS.AUTH_USER, user),

        isLoggedIn: () => !!get(KEYS.AUTH_USER, null),
    };

    // ============================================================
    // EXAMS (Đề thi)
    // ============================================================

    const DEFAULT_EXAM_CODE = '123456';

    /**
     * Bản sao đề mẫu do phiên bản cũ tự lưu dưới một mã phòng bất kỳ (kể cả mã gõ sai).
     * Đề do giáo viên tạo luôn có createdBy nên không bị nhận nhầm.
     */
    const isAutoCopiedDefault = (exam) =>
        Boolean(exam && !exam.createdBy && exam.meta?.code === DEFAULT_EXAM_CODE);

    const Exams = {
        /**
         * Lấy tất cả đề thi
         */
        getAll: () => get(KEYS.EXAMS, {}),

        /**
         * Lấy đề thi theo mã
         */
        getByCode: (examCode) => {
            const exams = Exams.getAll();
            const codeStr = String(examCode || '').trim();
            if (!codeStr) return null;

            // 1. So khớp trực tiếp
            if (exams[codeStr] && !isAutoCopiedDefault(exams[codeStr])) return exams[codeStr];

            // 2. So khớp không phân biệt hoa thường hoặc khoảng trắng
            for (const [key, ex] of Object.entries(exams)) {
                if (String(key).trim().toLowerCase() === codeStr.toLowerCase() && !isAutoCopiedDefault(ex)) {
                    return ex;
                }
            }

            // 3. Đề mẫu tích hợp sẵn (de_ontap.tex) CHỈ dành cho mã 123456; mã khác coi như không tồn tại
            if (codeStr !== DEFAULT_EXAM_CODE) return null;
            const def = (typeof window !== 'undefined') ? (window.__DEFAULT_EXAM__ || window.DEFAULT_EXAM) : null;
            if (def) {
                const fallbackExam = {
                    ...def,
                    examCode: codeStr || def.meta?.code || def.meta?.examCode || '123456',
                    isActive: true,
                    examMode: def.config?.examMode || def.examMode || 'exam',
                    createdAt: def.createdAt || '2026-10-31T08:00:00.000Z',
                    config: {
                        duration: def.config?.duration || def.meta?.duration || 90,
                        maxAttempts: 0,
                        showScore: true,
                        showAnswers: true,
                        shuffleQuestions: false,
                        title: def.config?.title || def.meta?.title || 'ÔN TẬP TOÁN 6 GIỮA HỌC KÌ I',
                        subject: def.config?.subject || def.meta?.subject || 'Toán',
                        grade: def.config?.grade || def.meta?.grade || 'Lớp 6',
                        paperStyle: def.config?.paperStyle || 'grid-oly',
                        fontClass: def.config?.fontClass || 'font-itim',
                        paperColor: def.config?.paperColor || '#FDFCF7',
                        layoutStyle: def.config?.layoutStyle || 'layout-card',
                        examMode: def.config?.examMode || def.examMode || 'exam',
                        ...(def.config || {})
                    }
                };
                exams[codeStr] = fallbackExam;
                set(KEYS.EXAMS, exams);
                return fallbackExam;
            }

            return null;
        },

        /** Alias cho getByCode */
        get: (examCode) => Exams.getByCode(examCode),

        /**
         * Chỉ giữ những hình thực sự được dùng trong đề
         */
        pickImages: (exam, images = {}) => {
            const text = JSON.stringify(exam.questions || []);
            const paths = new Set((exam.questions || []).map(q => q.image).filter(Boolean));
            for (const m of text.matchAll(/data-path=\\"([^"\\]+)\\"/g)) paths.add(m[1]);
            const out = {};
            for (const path of paths) {
                const clean = String(path).trim().replace(/^(?:images|images_deontap)\//, '');
                const src = [path, clean, `images/${clean}`, `images_deontap/${clean}`].map(k => images[k]).find(Boolean);
                if (src) out[path] = src;
            }
            return out;
        },

        /**
         * Lưu đề thi mới
         * @param {Object} examData - Dữ liệu đề thi từ TexParser
         * @param {Object} config - Cấu hình kỳ thi (thời gian, cho xem đáp án, v.v.)
         */
        save: (examData, config = {}) => {
            const exam = Exams.build(examData, config);
            const exams = Exams.getAll();
            exams[exam.examCode] = exam;
            return { success: set(KEYS.EXAMS, exams), examCode: exam.examCode, exam };
        },

        /**
         * Ghép dữ liệu đề với cấu hình kỳ thi (chưa lưu)
         */
        build: (examData, config = {}) => {
            const cfg = config || examData.config || {};
            // Ưu tiên mã do giáo viên nhập > mã từ examData > mã meta > tự sinh số ngẫu nhiên
            const examCode = String(cfg.examCode || examData.examCode || examData.meta?.examCode || generateExamCode()).trim();
            
            // Tích hợp toàn bộ hình ảnh đi kèm đề thi để lưu đồng bộ
            const attachedImages = {
                ...(typeof Storage !== 'undefined' && Storage.Images ? Storage.Images.getAll() : {}),
                ...(typeof window !== 'undefined' && window.__EXAM_IMAGES__ ? window.__EXAM_IMAGES__ : {}),
                ...(examData.images || {}),
                ...(cfg.images || {})
            };

            return {
                ...examData,
                examCode,
                images: Exams.pickImages(examData, attachedImages),
                config: {
                    duration: cfg.duration || 45,
                    maxAttempts: cfg.maxAttempts || 1,
                    practiceMinutes: Math.max(0, Number(cfg.practiceMinutes) || 0),
                    showScore: cfg.showScore !== false,
                    showAnswers: cfg.showAnswers !== false,
                    shuffleQuestions: cfg.shuffleQuestions || false,
                    shuffleSections: cfg.shuffleSections || examData.config?.shuffleSections || [],
                    title: cfg.title || examData.meta?.title || 'Đề thi',
                    subject: cfg.subject || examData.meta?.subject || 'Toán',
                    grade: cfg.grade || examData.meta?.grade || '',
                    teacher: cfg.teacher || examData.config?.teacher || '',
                    fontClass: cfg.fontClass || examData.config?.fontClass || examData.fontClass || 'font-itim',
                    paperStyle: cfg.paperStyle || examData.config?.paperStyle || examData.paperStyle || 'grid-oly',
                    paperColor: cfg.paperColor || examData.config?.paperColor || examData.paperColor || '#FDFCF7',
                    layoutStyle: cfg.layoutStyle || examData.config?.layoutStyle || examData.layoutStyle || 'layout-card',
                    examMode: cfg.examMode || examData.config?.examMode || examData.examMode || 'exam',
                },
                examMode: cfg.examMode || examData.config?.examMode || examData.examMode || 'exam',
                createdAt: examData.createdAt || cfg.createdAt || new Date().toISOString(),
                createdBy: examData.createdBy || Auth.getCurrentUser()?.email || 'anonymous',
                isActive: true,
            };
        },

        /**
         * Cập nhật trạng thái đề thi
         */
        update: (examCode, updates) => {
            const exams = Exams.getAll();
            if (!exams[examCode]) return false;
            exams[examCode] = { ...exams[examCode], ...updates };
            set(KEYS.EXAMS, exams);
            return true;
        },

        /**
         * Xóa đề thi
         */
        delete: (examCode) => {
            const exams = Exams.getAll();
            delete exams[examCode];
            set(KEYS.EXAMS, exams);
        },

        /**
         * Lấy danh sách đề thi của giáo viên hiện tại
         */
        getMyExams: () => {
            const user = Auth.getCurrentUser();
            const exams = Exams.getAll();
            let list = Object.values(exams).filter(e => e.examCode === DEFAULT_EXAM_CODE || !isAutoCopiedDefault(e));

            // Nếu chưa có đề nào trong LocalStorage, nạp sẵn đề mẫu 123456
            const def = (typeof window !== 'undefined') ? (window.__DEFAULT_EXAM__ || window.DEFAULT_EXAM) : null;
            if (!serverData && list.length === 0 && def) {
                const defaultExam = {
                    ...def,
                    examCode: '123456',
                    createdBy: user?.email || 'giaovien@gmail.com',
                    createdAt: def.createdAt || '2026-10-31T08:00:00.000Z'
                };
                exams['123456'] = defaultExam;
                set(KEYS.EXAMS, exams);
                list = [defaultExam];
            }

            if (!user) return list;
            return list
                .filter(e => !e.createdBy || e.createdBy.toLowerCase() === user.email.toLowerCase() || user.role === 'admin' || user.email === 'admin@school.edu.vn')
                .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        },
    };

    // ============================================================
    // SO KHỚP ĐÁP ÁN TRẢ LỜI NGẮN
    // ============================================================

    // Đơn vị -> [đại lượng, hệ số quy đổi]
    const UNITS = {
        mm: ['dài', 0.001], cm: ['dài', 0.01], dm: ['dài', 0.1], m: ['dài', 1], dam: ['dài', 10], hm: ['dài', 100], km: ['dài', 1000],
        'mm^2': ['diện tích', 1e-6], 'cm^2': ['diện tích', 1e-4], 'dm^2': ['diện tích', 0.01], 'm^2': ['diện tích', 1],
        'km^2': ['diện tích', 1e6], ha: ['diện tích', 1e4],
        'mm^3': ['thể tích', 1e-9], 'cm^3': ['thể tích', 1e-6], 'dm^3': ['thể tích', 0.001], 'm^3': ['thể tích', 1],
        ml: ['thể tích', 1e-6], l: ['thể tích', 0.001], 'lít': ['thể tích', 0.001], lit: ['thể tích', 0.001],
        mg: ['khối lượng', 1e-6], g: ['khối lượng', 0.001], kg: ['khối lượng', 1], 'yến': ['khối lượng', 10],
        'tạ': ['khối lượng', 100], 'tấn': ['khối lượng', 1000],
        'giây': ['thời gian', 1], s: ['thời gian', 1], 'phút': ['thời gian', 60], 'giờ': ['thời gian', 3600], h: ['thời gian', 3600],
        'ngày': ['thời gian', 86400],
        '%': ['phần trăm', 1], 'độ': ['góc', 1], '°': ['góc', 1], 'đồng': ['tiền', 1], 'đ': ['tiền', 1]
    };

    const normalizeAnswer = (value) => {
        let s = String(value ?? '').normalize('NFC').trim().toLowerCase()
            .replace(/\$/g, '')
            .replace(/\{,\}/g, ',')
            .replace(/\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}/g, '$1')
            .replace(/(\d)\s*\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1 $2/$3')
            .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
            .replace(/\\(?:left|right)\b/g, '')
            .replace(/\^\s*\{?\s*\\circ\s*\}?/g, '°')
            .replace(/\\[,;:! ]|~|\u00a0|\u202f/g, ' ')
            .replace(/\\%/g, '%')
            .replace(/\\(?:cdot|times)(?![a-z])|[·•×⋅]/g, '*')
            .replace(/[−–—]/g, '-')
            .replace(/²/g, '^2').replace(/³/g, '^3')
            .replace(/\^\s*\{([^{}]*)\}/g, '^$1')
            .replace(/\\([{}])/g, '$1')
            .replace(/\b(mm|cm|dm|km|m)([23])\b/g, '$1^$2')
            .replace(/\s+/g, ' ').trim();
        const set = s.match(/^\{(.*)\}$/);
        return (set ? set[1] : s).trim();
    };

    /**
     * Các giá trị có thể của một số. "1.000" là một nghìn theo cách viết Việt Nam;
     * riêng bài của học sinh, "1.125" còn có thể là số thập phân gõ bằng dấu chấm.
     */
    const readNumber = (str, isExpected) => {
        if (/^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/.test(str)) return [Number(str.replace(/ /g, '').replace(',', '.'))];
        if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(str)) {
            const values = [Number(str.replace(/\./g, '').replace(',', '.'))];
            if (!isExpected && /^\d+\.\d{3}$/.test(str) && !str.endsWith('.000')) values.push(Number(str));
            return values;
        }
        return /^\d+(?:[.,]\d+)?$/.test(str) ? [Number(str.replace(',', '.'))] : [];
    };

    /**
     * Tính giá trị biểu thức số đơn giản: số, phân số, hỗn số, tích các lũy thừa
     */
    const readValue = (str, isExpected) => {
        let s = str.trim(), sign = 1;
        if (/^[-+]/.test(s)) { if (s[0] === '-') sign = -1; s = s.slice(1).trim(); }
        const mixed = s.match(/^(\d+) (\d+) ?\/ ?(\d+)$/);
        if (mixed) return Number(mixed[3]) ? [sign * (Number(mixed[1]) + mixed[2] / mixed[3])] : [];

        const product = (part) => part.split('*').reduce((acc, raw) => {
            const [base, exp, extra] = raw.split('^').map(x => x.trim());
            if (extra !== undefined || (exp !== undefined && !/^\d{1,3}$/.test(exp))) return [];
            const values = readNumber(base, isExpected).map(v => exp === undefined ? v : Math.pow(v, Number(exp)));
            return acc.flatMap(a => values.map(v => a * v));
        }, [1]);

        const parts = s.split('/');
        if (parts.length > 2) return [];
        const top = product(parts[0]);
        if (parts.length === 1) return top.map(v => sign * v);
        let denominator = parts[1].trim(), denSign = 1;
        if (denominator[0] === '-') { denSign = -1; denominator = denominator.slice(1).trim(); }
        return top.flatMap(a => product(denominator).filter(Boolean).map(b => sign * denSign * a / b));
    };

    const splitUnit = (str) => {
        const m = str.match(/^([-+]?[\d][\d\s.,/^*+-]*?)(\s*)((?:\p{L}|%|°)[\p{L}\s%°]*(?:\^[23])?)$/u);
        if (!m) return { number: str, unit: '' };
        const unit = m[3].trim();
        // Chỉ coi là đơn vị nếu quen thuộc, hoặc là một từ viết tách khỏi số ("12 học sinh"); "3x" thì không
        if (!Object.prototype.hasOwnProperty.call(UNITS, unit) && !(m[2] && unit.length > 1)) return { number: str, unit: '' };
        return { number: m[1].trim(), unit };
    };

    const matchSingleAnswer = (given, expected) => {
        if (!given || !expected) return false;
        if (given.replace(/\s+/g, '') === expected.replace(/\s+/g, '')) {
            // "1 12" khác "112"; chỉ bỏ qua khoảng trắng khi không làm dính hai số
            if (given === expected || !/\d \d/.test(given + '|' + expected)) return true;
        }
        const variable = /^([a-z])\s*=\s*/;
        const gVar = given.match(variable), eVar = expected.match(variable);
        if (gVar && eVar && gVar[1] !== eVar[1]) return false;

        const g = splitUnit(given.replace(variable, ''));
        const e = splitUnit(expected.replace(variable, ''));
        let gFactor = 1, eFactor = 1;
        if (g.unit && e.unit && g.unit !== e.unit) {
            const gu = UNITS[g.unit], eu = UNITS[e.unit];
            if (!gu || !eu || gu[0] !== eu[0]) return false;
            gFactor = gu[1]; eFactor = eu[1];
        }
        const eValues = readValue(e.number, true);
        return readValue(g.number, false).some(a => eValues.some(b => {
            const x = a * gFactor, y = b * eFactor;
            return Math.abs(x - y) <= 1e-9 * Math.max(1e-6, Math.abs(x), Math.abs(y));
        }));
    };

    const isShortAnswerMatch = (given, expected) => {
        const g = normalizeAnswer(given), e = normalizeAnswer(expected);
        if (!g || !e) return false;
        if (matchSingleAnswer(g, e)) return true;

        // Danh sách kết quả: ngăn cách bằng ; hoặc , và phải đúng thứ tự
        const split = (s, sep) => s.split(sep).map(x => x.trim()).filter(Boolean);
        const same = (a, b) => a.length > 1 && a.length === b.length && b.every((x, i) => matchSingleAnswer(a[i], x));
        if (!/[;,]/.test(e)) return false;
        if (e.includes(';') && g.includes(';')) return same(split(g, ';'), split(e, ';'));
        return same(split(g, /[;,]/), split(e, /[;,]/));
    };

    // ============================================================
    // SUBMISSIONS (Bài làm học sinh)
    // ============================================================

    const Submissions = {
        /**
         * Lấy tất cả bài nộp
         */
        getAll: () => get(KEYS.SUBMISSIONS, {}),

        /**
         * Lấy bài nộp theo mã đề thi
         */
        getByExam: (examCode) => {
            const all = Submissions.getAll();
            return Object.values(all).filter(s => s.examCode === examCode);
        },
        getByExamCode: (examCode) => Submissions.getByExam(examCode),

        /**
         * Lưu bài làm học sinh
         */
        save: (submissionData) => {
            const all = Submissions.getAll();
            const id = generateId();
            const submission = {
                id,
                ...submissionData,
                submittedAt: new Date().toISOString(),
            };
            all[id] = submission;
            return { success: set(KEYS.SUBMISSIONS, all), id, submission };
        },

        /**
         * Cập nhật một bài nộp (ví dụ sau khi chấm tự luận)
         */
        update: (id, updates) => {
            const all = Submissions.getAll();
            if (!all[id]) return false;
            all[id] = { ...all[id], ...updates };
            return set(KEYS.SUBMISSIONS, all);
        },

        /**
         * Đếm số lần một học sinh (cùng họ tên + lớp) đã nộp đề này trên thiết bị hiện tại
         */
        countAttempts: (examCode, studentName, studentClass) => {
            const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
            return Submissions.getByExam(examCode).filter(s =>
                norm(s.studentName) === norm(studentName) && norm(s.studentClass) === norm(studentClass)).length;
        },

        /**
         * Cộng điểm chi tiết từng câu rồi quy đổi về thang 10
         */
        summarizeDetails: (details = []) => {
            const sum = (key) => details.reduce((t, d) => t + (Number(d[key]) || 0), 0);
            const round = (x) => Math.round(x * 100) / 100;
            const rawScore = sum('earnedPoints');
            const maxScore = sum('maxPoints');
            return {
                totalScore: maxScore > 0 ? round(rawScore / maxScore * 10) : 0,
                rawScore: round(rawScore),
                maxScore: round(maxScore),
                essayPending: details.some(d => d.type === 'essay' && !d.graded)
            };
        },

        /**
         * Ôn luyện: chấm riêng một câu, kèm đáp án và lời giải nếu giáo viên cho xem
         */
        checkQuestion: (exam, questionId, answer) => {
            const question = (exam.questions || []).find(q => String(q.id) === String(questionId));
            if (!question) throw new Error('Không tìm thấy câu hỏi.');
            const { details } = Submissions.calculateScore({ questions: [question] }, { [question.id]: answer });
            const canSee = exam.config?.showAnswers !== false;
            return { isCorrect: details[0].isCorrect, ...(canSee ? { question } : {}) };
        },

        /**
         * Tính điểm tự động cho câu TN, Đúng/Sai, Trả lời ngắn
         */
        calculateScore: (exam, answers = {}) => {
            let correctCount = 0;
            let totalCount = 0;
            const details = [];

            (exam.questions || []).forEach(q => {
                if (q.type === 'essay') {
                    details.push({
                        questionId: q.id,
                        type: 'essay',
                        studentAnswer: answers[q.id] || null,
                        isCorrect: null,
                        earnedPoints: 0,
                        maxPoints: q.points || 0
                    });
                    return;
                }

                const studentAnswer = answers[q.id];
                let isCorrect = false;
                let earnedPoints = 0;
                const maxPoints = q.points || (q.type === 'truefalse' ? 1.0 : 0.25);

                if (q.type === 'choice') {
                    totalCount++;
                    const correctOpt = q.options?.find(o => o.isCorrect);
                    const correctLetter = correctOpt?.letter;
                    isCorrect = Boolean(studentAnswer && studentAnswer === correctLetter);
                    if (isCorrect) {
                        correctCount++;
                        earnedPoints = maxPoints;
                    }
                    details.push({
                        questionId: q.id,
                        type: 'choice',
                        studentAnswer: studentAnswer || null,
                        correctAnswer: correctLetter,
                        isCorrect,
                        earnedPoints: Math.round(earnedPoints * 100) / 100,
                        maxPoints
                    });
                } else if (q.type === 'truefalse') {
                    totalCount++;
                    const tfItems = q.tfItems || [];
                    let numMatched = 0;
                    const itemResults = {};
                    tfItems.forEach(item => {
                        const studentVal = (studentAnswer && typeof studentAnswer === 'object') ? studentAnswer[item.letter] : undefined;
                        const match = (studentVal !== undefined && Boolean(studentVal) === Boolean(item.isCorrect));
                        if (match) numMatched++;
                        itemResults[item.letter] = {
                            studentValue: studentVal !== undefined ? Boolean(studentVal) : null,
                            correctValue: Boolean(item.isCorrect),
                            isMatch: match
                        };
                    });

                    // Thang điểm câu Đúng/Sai: Mỗi ý đúng được 0.25 điểm (sai 1 ý trừ 0.25 điểm)
                    // 1 ý = 0.25 đ, 2 ý = 0.50 đ, 3 ý = 0.75 đ, 4 ý = 1.0 đ
                    const itemPoints = (q.points && tfItems.length) ? (q.points / tfItems.length) : 0.25;
                    earnedPoints = Math.round(numMatched * itemPoints * 100) / 100;
                    isCorrect = (numMatched === tfItems.length && tfItems.length > 0);
                    if (isCorrect) correctCount++;

                    details.push({
                        questionId: q.id,
                        type: 'truefalse',
                        studentAnswer: studentAnswer || {},
                        itemResults,
                        numMatched,
                        totalItems: tfItems.length,
                        isCorrect,
                        earnedPoints: Math.round(earnedPoints * 100) / 100,
                        maxPoints
                    });
                } else if (q.type === 'shortanswer') {
                    totalCount++;
                    const expected = String(q.shortAnswer || '').trim();
                    const given = String(studentAnswer || '').trim();

                    isCorrect = isShortAnswerMatch(given, expected);
                    if (isCorrect) {
                        correctCount++;
                        earnedPoints = maxPoints;
                    }
                    details.push({
                        questionId: q.id,
                        type: 'shortanswer',
                        studentAnswer: studentAnswer || '',
                        correctAnswer: q.shortAnswer,
                        isCorrect,
                        earnedPoints: Math.round(earnedPoints * 100) / 100,
                        maxPoints
                    });
                }
            });

            return {
                ...Submissions.summarizeDetails(details),
                correctCount,
                totalCount,
                wrongCount: totalCount - correctCount,
                details,
            };
        },
    };

    // ============================================================
    // SESSION & STUDENT SESSION (Phiên thi & Bản nháp của học sinh)
    // ============================================================

    const StudentSession = {
        save: (data) => set(KEYS.CURRENT_SESSION, data),
        get: () => get(KEYS.CURRENT_SESSION, null),
        clear: () => remove(KEYS.CURRENT_SESSION),
        saveDraft: (examCode, studentId, draft) => {
            const key = `draft_${examCode}_${studentId || 'default'}`;
            set(key, draft);
        },
        getDraft: (examCode, studentId) => {
            return studentId ? get(`draft_${examCode}_${studentId}`, null) : null;
        },
        /**
         * Tìm bản nháp của đúng học sinh (cùng đề, họ tên, lớp) khi máy vừa có người khác dùng
         */
        findDraft: (examCode, studentName, studentClass) => {
            const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
            const prefix = `draft_${examCode}_`;
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (!key || !key.startsWith(prefix)) continue;
                const draft = get(key, null);
                if (draft?.studentId && norm(draft.studentName) === norm(studentName) &&
                    norm(draft.studentClass) === norm(studentClass)) return draft;
            }
            return null;
        },
        clearDraft: (examCode, studentId) => {
            remove(`draft_${examCode}_${studentId || 'default'}`);
            remove(`latest_draft_${examCode}`);
        }
    };

    // ============================================================
    // SETTINGS
    // ============================================================

    const Settings = {
        get: () => get(KEYS.SETTINGS, {
            theme: 'light',
            language: 'vi',
            paperStyle: 'grid-oly',
            fontClass: 'font-itim',
        }),
        save: (settings) => set(KEYS.SETTINGS, settings),
    };

    // ============================================================
    // IMAGES (Quản lý hình ảnh đính kèm đề thi qua Base64)
    // ============================================================

    const Images = {
        /**
         * Lấy tất cả ảnh đã lưu
         */
        getAll: () => get(KEYS.IMAGES, {}),

        /**
         * Lấy ảnh theo tên hoặc đường dẫn
         */
        get: (key) => {
            if (!key) return null;
            const images = Images.getAll();
            const clean = String(key).trim().replace(/^(?:images|images_deontap)\//, '');
            return images[key] || images[clean] || images[`images/${clean}`] || images[`images_deontap/${clean}`] || null;
        },

        /**
         * Lưu một ảnh (dạng base64 data URL)
         */
        save: (key, dataUrl) => {
            if (!key || !dataUrl) return false;
            const images = Images.getAll();
            const clean = String(key).trim().replace(/^(?:images|images_deontap)\//, '');
            images[key] = dataUrl;
            images[clean] = dataUrl;
            images[`images/${clean}`] = dataUrl;
            images[`images_deontap/${clean}`] = dataUrl;
            return set(KEYS.IMAGES, images);
        },

        /**
         * Xóa ảnh
         */
        remove: (key) => {
            const images = Images.getAll();
            const clean = String(key).trim().replace(/^(?:images|images_deontap)\//, '');
            delete images[key];
            delete images[clean];
            delete images[`images/${clean}`];
            delete images[`images_deontap/${clean}`];
            return set(KEYS.IMAGES, images);
        },

        /**
         * Xóa toàn bộ kho ảnh
         */
        clear: () => remove(KEYS.IMAGES),
    };

    // ============================================================
    // PUBLIC API
    // ============================================================
    /**
     * Chuyển sang dùng dữ liệu từ máy chủ. Dữ liệu cũ trong trình duyệt được giữ nguyên, không bị xóa.
     */
    const useServer = () => {
        if (!serverData) serverData = { [KEYS.EXAMS]: {}, [KEYS.SUBMISSIONS]: {} };
    };

    /** Nạp lại danh sách đề / bài nộp nhận từ máy chủ */
    const setServerExams = (list) => { serverData[KEYS.EXAMS] = Object.fromEntries(list.map(e => [e.examCode, e])); };
    const setServerSubmissions = (list) => { serverData[KEYS.SUBMISSIONS] = Object.fromEntries(list.map(s => [s.id, s])); };

    /** Đề giáo viên đã tạo trước đây còn nằm trong trình duyệt này */
    const getBrowserExams = () => {
        try {
            return Object.values(JSON.parse(localStorage.getItem(KEYS.EXAMS)) || {})
                .filter(e => e && e.createdBy && Array.isArray(e.questions) && e.questions.length);
        } catch (e) {
            return [];
        }
    };

    return {
        useServer,
        isServer: () => Boolean(serverData),
        setServerExams,
        setServerSubmissions,
        getBrowserExams,
        Auth,
        Exams,
        Submissions,
        Images,
        Session: StudentSession,
        StudentSession,
        Settings,
        generateExamCode,
        generateId,
    };

})();

// Export cho browser và Node.js
if (typeof window !== 'undefined') {
    window.Storage = Storage;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
}
