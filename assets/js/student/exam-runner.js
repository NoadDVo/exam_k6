/**
 * exam-runner.js — Điều phối phòng thi trực tuyến của học sinh
 * NoadD.Vo LMS & Exam Studio 3.0
 */

const ExamRunner = (() => {
  let examData = null;
  let userAnswers = {}; // { qId: answer }
  let session = null;
  let isMobilePaletteOpen = false;

  const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  // Tối đa 2 chữ số thập phân: 0.75 giữ nguyên 0.75, 10.00 hiện 10
  const formatScore = (n) => String(Math.round((Number(n) || 0) * 100) / 100);

  // ============================================================
  // KHỞI TẠO PHÒNG THI & CHẾ ĐỘ (THI vs ÔN TẬP)
  // ============================================================
  let activeExamCode = '123456';
  let activeExamMode = 'exam'; // 'exam' (thi chính thức - tính giờ thực tế) | 'practice' (ôn tập - tạm dừng giờ khi thoát)

  const formatExamDateTime = (val) => {
    if (!val) return '';
    try {
      const d = new Date(val);
      if (isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      const day = pad(d.getDate());
      const month = pad(d.getMonth() + 1);
      const year = d.getFullYear();
      const hours = pad(d.getHours());
      const minutes = pad(d.getMinutes());
      return `${day}/${month}/${year} ${hours}:${minutes}`;
    } catch (e) {
      return '';
    }
  };

  const setExamMode = (mode) => {
    activeExamMode = mode === 'practice' ? 'practice' : 'exam';
    updateModeUI();
    // Tự động tính toán lại giao diện modal nếu đang có bài làm dở
    showStudentEntryModal(activeExamCode);
  };

  const updateModeUI = () => {
    const navBadge = document.getElementById('examModeBadge');
    const entryBadge = document.getElementById('entryExamModeBadge');

    const isExam = activeExamMode === 'exam';
    const badgeText = isExam ? '🏆 Thi' : '📖 Ôn tập';
    const badgeClass = isExam ? 'neo-badge neo-badge-black' : 'neo-badge neo-badge-mint';

    if (navBadge) {
      navBadge.textContent = badgeText;
      navBadge.className = `${badgeClass} text-[9px] font-black uppercase px-1.5 py-0.5`;
    }
    if (entryBadge) {
      entryBadge.textContent = isExam ? '🏆 Chế độ Thi' : '📖 Chế độ Ôn tập';
      entryBadge.className = `${badgeClass} text-[10px] font-black uppercase px-2 py-0.5`;
    }
    if (typeof lucide !== 'undefined') lucide.createIcons();
  };

  const isServer = () => Storage.isServer();

  const init = async () => {
    isSubmitting = false;
    // 1. Kiểm tra phiên đăng nhập
    session = Storage.StudentSession.get();

    // Hỗ trợ lấy mã phòng thi và chế độ từ URL query param (?code=123456&mode=exam / ?mode=practice)
    const urlParams = new URLSearchParams(window.location.search);
    const codeFromUrl = urlParams.get('code') ? urlParams.get('code').trim() : '';
    const modeFromUrl = urlParams.get('mode') || urlParams.get('type');

    try {
      if (await Api.mode() === 'server') Storage.useServer();
    } catch (err) {
      alert(err.message);
      window.location.href = 'index.html';
      return;
    }

    const activeCode = codeFromUrl || session?.examCode || (isServer() ? '' : '123456');
    activeExamCode = activeCode;

    // 2. Lấy dữ liệu đề thi
    if (isServer()) {
      try {
        if (!activeCode) throw new Error('Vui lòng nhập mã phòng thi.');
        // Trước khi bắt đầu, máy chủ chỉ gửi tên đề, thời gian và số câu
        const info = await Api.student('info', { code: activeCode });
        examData = { examCode: info.examCode, config: { ...info, classes: undefined }, classes: info.classes || [], questions: new Array(info.questionCount) };
      } catch (err) {
        // Phiên dở của đề đã đóng vẫn được vào tiếp từ trang chủ nếu giáo viên mở lại
        alert(err.message);
        window.location.href = 'index.html';
        return;
      }
    } else {
      examData = Storage.Exams.getByCode(activeCode);
    }
    if (!examData) {
      alert(`Không tìm thấy đề thi với mã phòng [${activeCode}]. Vui lòng kiểm tra lại đường link hoặc liên hệ giáo viên!`);
      window.location.href = 'index.html';
      return;
    }

    // Chế độ thi do Giáo viên quyết định trên đề thi (học sinh không tự chọn)
    const teacherMode = examData?.config?.examMode || examData?.examMode;
    if (teacherMode === 'practice' || teacherMode === 'exam') {
      activeExamMode = teacherMode;
    } else if (modeFromUrl === 'practice' || modeFromUrl === 'ontap') {
      activeExamMode = 'practice';
    } else if (modeFromUrl === 'exam' || modeFromUrl === 'thi') {
      activeExamMode = 'exam';
    } else if (session && session.examMode) {
      activeExamMode = session.examMode;
    } else {
      activeExamMode = 'exam';
    }

    // 3. Luôn hiển thị Modal Xác Nhận Vào Phòng Thi để học sinh xác nhận, kiểm tra hoặc đổi thí sinh
    showStudentEntryModal(activeCode);

    // 4. Lắng nghe sự kiện để tự động lưu bài làm khi thoát, đóng tab, hoặc ẩn trình duyệt
    setupAutoSaveListeners();
  };

  /**
   * Thiết lập tự động lưu bài làm và thời gian khi thoát, đóng tab, hoặc ẩn trình duyệt
   */
  const setupAutoSaveListeners = () => {
    const doAutoSave = (event) => {
      if (session && session.examCode && !isSubmitting && (practice || ExamTimer.isRunning())) {
        saveDraft();
        if (event && event.type !== 'beforeunload') pushDraft(true);
      }
    };

    window.addEventListener('beforeunload', doAutoSave);
    window.addEventListener('pagehide', doAutoSave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        doAutoSave({ type: 'hidden' });
      }
    });
  };

  /**
   * Hiển thị bảng đăng ký thông tin thí sinh trước khi bắt đầu
   */
  const showStudentEntryModal = (code, forceClear = false) => {
    activeExamCode = code || activeExamCode || '123456';
    const modal = document.getElementById('studentEntryModal');
    if (!modal) return;

    // Ẩn khu vực làm bài thi và bảng palette trong khi chờ học sinh nhập/xác nhận thông tin
    const viewSection = document.getElementById('examViewSection');
    if (viewSection) viewSection.classList.add('hidden');

    const floatBtn = document.getElementById('mobilePaletteToggleBtn');
    if (floatBtn) floatBtn.classList.add('hidden');

    const resultSection = document.getElementById('resultViewSection');
    if (resultSection) resultSection.classList.add('hidden');

    const codeBadge = document.getElementById('entryExamCodeBadge');
    if (codeBadge) codeBadge.textContent = activeExamCode;

    const titleEl = document.getElementById('entryExamTitle');
    if (titleEl) titleEl.textContent = examData.config?.title || examData.meta?.title || 'BÀI THI TRỰC TUYẾN';

    const subjEl = document.getElementById('entryExamSubjectGrade');
    if (subjEl) subjEl.textContent = `Môn: ${examData.config?.subject || examData.meta?.subject || 'Toán'} • ${examData.config?.grade || examData.meta?.grade || 'Lớp 6'}`;

    const durEl = document.getElementById('entryExamDuration');
    if (durEl) durEl.innerHTML = (examData.config?.examMode || examData.examMode) === 'practice' && !(Number(examData.config?.practiceMinutes) > 0)
      ? 'Không giới hạn giờ'
      : (examData.config?.examMode || examData.examMode) === 'practice'
      ? `<i data-lucide="clock" class="w-3.5 h-3.5 inline mr-1"></i>${examData.config.practiceMinutes} phút`
      : `<i data-lucide="clock" class="w-3.5 h-3.5 inline mr-1"></i>${examData.config?.duration || 45} phút`;

    const qCountEl = document.getElementById('entryExamTotalQuestions');
    if (qCountEl) qCountEl.innerHTML = `<i data-lucide="list" class="w-3.5 h-3.5 inline mr-1"></i>${examData.questions?.length || 0} câu`;

    // Cập nhật tiêu đề navbar
    const titleBadge = document.getElementById('examTitleBadge');
    if (titleBadge) titleBadge.textContent = examData.config?.title || examData.meta?.title || 'BÀI THI TRỰC TUYẾN';

    const nameInput = document.getElementById('entryStudentName');
    const classInput = document.getElementById('entryStudentClass');
    const resumeNotice = document.getElementById('entryResumeNotice');
    const resumeName = document.getElementById('entryResumeStudentName');
    const btnText = document.getElementById('entrySubmitBtnText');

    const prevSession = forceClear ? null : Storage.StudentSession.get();
    const hasExistingSession = prevSession && 
                               prevSession.studentId &&
                               String(prevSession.examCode).trim() === String(activeExamCode).trim() && 
                               prevSession.studentName && 
                               prevSession.studentName.trim() !== '' && 
                               prevSession.studentName.trim().toLowerCase() !== 'học sinh';

    // Chế độ làm bài do Giáo viên thiết lập trên đề thi
    const teacherMode = examData.config?.examMode || examData.examMode;
    if (teacherMode === 'practice' || teacherMode === 'exam') {
      activeExamMode = teacherMode;
    } else if (hasExistingSession && prevSession.examMode) {
      activeExamMode = prevSession.examMode;
    }
    updateModeUI();
    setupRoster(prevSession);

    // Lấy thông tin bản nháp (nếu có) để tính thời gian đã làm / còn lại
    const savedDraft = prevSession ? Storage.StudentSession.getDraft(activeExamCode, prevSession.studentId) : null;

    if (hasExistingSession) {
      if (nameInput) nameInput.value = prevSession.studentName;
      if (classInput) classInput.value = prevSession.studentClass || '';
      if (resumeNotice) resumeNotice.classList.remove('hidden');

      // Tính thời gian đã làm & còn lại
      const totalDurMin = examData.config?.duration || examData.meta?.duration || 90;
      const totalSec = totalDurMin * 60;
      let remSec = null;
      let isExpired = false;

      if (activeExamMode === 'exam') {
        // CHẾ ĐỘ THI: Tính giờ liên tục theo thời gian thực (wall-clock time)
        const now = Date.now();
        let deadline = null;
        if (savedDraft && typeof savedDraft.deadlineTimestamp === 'number') {
          deadline = savedDraft.deadlineTimestamp;
        } else if (prevSession && typeof prevSession.deadlineTimestamp === 'number') {
          deadline = prevSession.deadlineTimestamp;
        } else if (prevSession && prevSession.startTime) {
          deadline = new Date(prevSession.startTime).getTime() + totalSec * 1000;
        }

        if (deadline) {
          remSec = Math.round((deadline - now) / 1000);
          if (remSec <= 0) {
            isExpired = true;
            remSec = 0;
          }
        } else if (savedDraft && typeof savedDraft.remainingSeconds === 'number') {
          remSec = savedDraft.remainingSeconds;
        } else if (typeof prevSession.remainingSeconds === 'number') {
          remSec = prevSession.remainingSeconds;
        }
      } else {
        // CHẾ ĐỘ ÔN TẬP: Tạm dừng đồng hồ khi thoát, vào lại làm tiếp
        if (savedDraft && typeof savedDraft.remainingSeconds === 'number') {
          remSec = savedDraft.remainingSeconds;
        } else if (typeof prevSession.remainingSeconds === 'number') {
          remSec = prevSession.remainingSeconds;
        }
      }

      let timeText = '';
      let btnLabel = 'Tiếp Tục Bài Làm';
      if (isPractice()) {
        btnLabel = 'Tiếp Tục Ôn Tập';
      } else if (isExpired || (typeof remSec === 'number' && remSec <= 0)) {
        timeText = `
          <div class="mt-1 text-[11px] text-rose-800 font-extrabold flex items-center gap-1.5 bg-rose-50 py-1.5 px-2.5 rounded-lg border border-rose-300">
            <span>⏰ ĐÃ QUÁ THỜI GIAN THI (${totalDurMin} phút)!</span>
            <span>•</span>
            <span>Hệ thống tự động nộp bài và khóa làm tiếp</span>
          </div>`;
        btnLabel = 'Xem Kết Quả (Đã Hết Giờ)';
      } else if (typeof remSec === 'number' && remSec > 0 && remSec <= totalSec) {
        const elapsedSec = totalSec - remSec;
        const elapsedMin = Math.max(1, Math.round(elapsedSec / 60));
        const remFormatted = typeof ExamTimer !== 'undefined' ? ExamTimer.format(remSec) : `${Math.ceil(remSec / 60)} phút`;
        
        if (activeExamMode === 'exam') {
          timeText = `
            <div class="mt-1 text-[11px] text-amber-900 font-extrabold flex items-center gap-1.5 bg-amber-50 py-1 px-2.5 rounded-lg border border-amber-300">
              <span>🏆 Chế độ thi</span>
              <span>•</span>
              <span>Còn lại: <b>${remFormatted}</b></span>
            </div>`;
          btnLabel = `Tiếp Tục Bài Thi (${remFormatted})`;
        } else {
          timeText = `
            <div class="mt-1 text-[11px] text-emerald-800 font-extrabold flex items-center gap-1.5 bg-emerald-50 py-1 px-2.5 rounded-lg border border-emerald-300">
              <span>📖 Chế độ ôn tập</span>
              <span>•</span>
              <span>Còn lại: <b>${remFormatted}</b></span>
            </div>`;
          btnLabel = `Tiếp Tục Ôn Tập (${remFormatted})`;
        }
      }

      if (resumeName) {
        resumeName.innerHTML = `<span class="font-bold text-black text-sm">${escapeHtml(prevSession.studentName)} (${escapeHtml(prevSession.studentClass || 'Chưa rõ lớp')})</span>${timeText}`;
      }
      if (btnText) btnText.textContent = btnLabel;
    } else {
      // Tên, lớp vừa nhập ở trang chủ được điền sẵn
      const typed = prevSession && String(prevSession.examCode).trim() === String(activeExamCode).trim() ? prevSession : null;
      if (nameInput) nameInput.value = typed?.studentName || '';
      if (classInput) classInput.value = typed?.studentClass || '';
      if (resumeNotice) resumeNotice.classList.add('hidden');
      if (btnText) btnText.textContent = 'Bắt Đầu Làm Bài';
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    setTimeout(() => {
      if (nameInput && !hasRoster()) {
        if (!nameInput.value) nameInput.focus();
        else nameInput.select();
      }
    }, 150);

    if (typeof lucide !== 'undefined') lucide.createIcons();
  };

  /**
   * Xóa thông tin thí sinh cũ trên form và giải phóng phiên thi để thí sinh mới bắt đầu
   */
  const clearStudentEntryForm = () => {
    const question = isServer()
      ? 'Cho thí sinh khác vào thi trên máy này? Bài đang làm dở vẫn được giữ, nhập lại đúng họ tên và lớp để làm tiếp.'
      : 'Bạn có chắc muốn xóa bài làm dở dang này để bắt đầu lại từ đầu hoặc cho thí sinh khác thi?';
    if (confirm(question)) {
      const nameInput = document.getElementById('entryStudentName');
      const classInput = document.getElementById('entryStudentClass');
      const resumeNotice = document.getElementById('entryResumeNotice');
      const btnText = document.getElementById('entrySubmitBtnText');

      if (nameInput) nameInput.value = '';
      if (classInput) classInput.value = '';
      if (resumeNotice) resumeNotice.classList.add('hidden');
      if (btnText) btnText.textContent = 'Bắt Đầu Làm Bài';

      const prev = Storage.StudentSession.get();
      if (prev && prev.studentId && !isServer()) {
        Storage.StudentSession.clearDraft(activeExamCode, prev.studentId);
      }
      Storage.StudentSession.clear();
      session = null;
      userAnswers = {};
      setupRoster(null);

      if (nameInput && !hasRoster()) nameInput.focus();
    }
  };

  /**
   * Bắt đầu làm bài sau khi học sinh xác nhận thông tin ở Modal
   */
  const startExamFromEntry = () => {
    const nameInput = document.getElementById('entryStudentName');
    const classInput = document.getElementById('entryStudentClass');

    let name = nameInput ? nameInput.value.trim() : '';
    let cls = classInput ? classInput.value.trim() : '';
    let roster = null;

    if (hasRoster()) {
      roster = getRosterChoice();
      if (!roster) {
        const cls = examData.classes.find(c => c.id === document.getElementById('entryClassSelect').value);
        alert(cls && !cls.students.length ? 'Vui lòng nhập họ và tên của bạn!' : 'Vui lòng chọn lớp và chọn tên của bạn trong danh sách!');
        return;
      }
      name = roster.name;
      cls = roster.cls;
    }

    if (!name) {
      alert('Vui lòng nhập Họ và tên thí sinh!');
      if (nameInput) nameInput.focus();
      return;
    }

    if (!cls) {
      alert('Vui lòng nhập Tên Lớp của bạn (ví dụ: 6A1)!');
      if (classInput) classInput.focus();
      return;
    }

    const totalDurMin = isPractice() ? practiceLimit() : examData.config?.duration || examData.meta?.duration || 90;
    const totalSec = totalDurMin * 60;

    // Kiểm tra xem thí sinh có trùng với phiên trước không
    let prev = Storage.StudentSession.get();
    let sId;
    let savedRemaining = null;
    let startTimestamp = Date.now();
    let deadlineTimestamp = startTimestamp + totalSec * 1000;
    let startTimeStr = new Date(startTimestamp).toISOString();

    const isSession = (p) => p && p.studentId &&
                          String(p.examCode).trim() === String(examData.examCode).trim() &&
                          (!roster || (p.rosterId || null) === roster.rosterId) &&
                          p.studentName?.toLowerCase().trim() === name.toLowerCase() &&
                          (!p.studentClass || p.studentClass.toLowerCase().trim() === cls.toLowerCase());
    if (!isSession(prev)) {
      // Máy vừa có thí sinh khác hoặc đề khác: tìm lại đúng bài dở dang của học sinh này (nếu có)
      prev = Storage.StudentSession.findDraft(examData.examCode, name, cls);
    }
    const isSameStudent = isSession(prev);

    if (isServer()) {
      startServerExam(name, cls, isSameStudent ? prev : null, roster);
      return;
    }

    // Giới hạn số lần thi (chỉ ở chế độ Thi; 0 = không giới hạn; bài đang làm dở được làm tiếp)
    const maxAttempts = Number(examData.config?.maxAttempts) || 0;
    if (!isSameStudent && activeExamMode === 'exam' && maxAttempts > 0 &&
        Storage.Submissions.countAttempts(examData.examCode, name, cls) >= maxAttempts) {
      alert(`Bạn đã dùng hết ${maxAttempts} lần làm bài cho đề này. Vui lòng liên hệ giáo viên!`);
      return;
    }

    if (isSameStudent) {
      sId = prev.studentId;
      const draft = Storage.StudentSession.getDraft(examData.examCode, sId);
      startTimeStr = prev.startTime || startTimeStr;
      startTimestamp = prev.startTimestamp || new Date(startTimeStr).getTime();
      deadlineTimestamp = prev.deadlineTimestamp || (startTimestamp + totalSec * 1000);

      if (isTimed()) {
        // Có giờ: Tính số giây còn lại theo thời gian thực (wall-clock time)
        const now = Date.now();
        savedRemaining = Math.round((deadlineTimestamp - now) / 1000);
      } else {
        // Chế độ ôn tập: Tiếp tục từ số giây còn lại lúc tạm dừng
        if (draft && typeof draft.remainingSeconds === 'number') {
          savedRemaining = draft.remainingSeconds;
        } else if (typeof prev.remainingSeconds === 'number') {
          savedRemaining = prev.remainingSeconds;
        } else {
          savedRemaining = totalSec;
        }
      }
    } else {
      sId = `HS_${Storage.generateId()}`;
      userAnswers = {};
      savedRemaining = totalSec;
    }

    // Lưu phiên thi học sinh với thông tin thực tế & chế độ thi
    session = {
      examCode: examData.examCode,
      studentName: name,
      studentClass: cls,
      studentId: sId,
      examMode: activeExamMode,
      startTime: startTimeStr,
      startTimestamp: startTimestamp,
      deadlineTimestamp: deadlineTimestamp,
      totalSeconds: totalSec,
      remainingSeconds: savedRemaining,
      ...(isSameStudent && Array.isArray(prev.questionOrder) ? { questionOrder: prev.questionOrder } : {})
    };
    Storage.StudentSession.save(session);

    // Ẩn modal nhập thông tin
    const modal = document.getElementById('studentEntryModal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    // Bắt đầu làm bài thi chính thức
    startExamRunning();
  };

  /**
   * Bắt đầu hoặc tiếp tục bài trên máy chủ. Giờ làm bài do máy chủ tính.
   */
  let isStarting = false;
  const startServerExam = async (name, cls, prev, roster) => {
    if (isStarting) return;
    isStarting = true;
    const btn = document.getElementById('entrySubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await Api.student('start', {
        code: activeExamCode, studentName: name, studentClass: cls, classId: roster?.classId, studentId: roster?.rosterId,
        attemptId: prev?.attemptId, token: prev?.token
      });
      const modal = document.getElementById('studentEntryModal');

      if (res.submitted) {
        // Bài đã được thu (hết giờ, hoặc đã nộp nhưng trang chưa kịp nhận kết quả)
        if (prev) Storage.StudentSession.clearDraft(activeExamCode, prev.studentId);
        Storage.StudentSession.clear();
        modal?.classList.add('hidden');
        modal?.classList.remove('flex');
        if (prev) practice = { attempt: { attemptId: prev.attemptId, token: prev.token } };
        showServerResult(res);
        return;
      }

      const { attempt } = res;
      examData = { ...res.exam, classes: examData.classes };
      activeExamMode = attempt.mode;
      const now = Date.now();
      const localDraft = attempt.resumed === 'own' ? Storage.StudentSession.getDraft(activeExamCode, attempt.id) : null;
      // Cùng một máy thì bản nháp trên máy mới nhất; vào lại từ máy khác thì lấy bản trên máy chủ
      userAnswers = localDraft?.answers || attempt.answers || {};
      const remaining = attempt.remainingSeconds; // ôn luyện không giới hạn giờ: null

      session = {
        examCode: activeExamCode, studentName: name, studentClass: cls, studentId: attempt.id,
        classId: roster?.classId, rosterId: roster?.rosterId,
        attemptId: attempt.id, token: attempt.token || prev?.token, examMode: attempt.mode,
        startTime: attempt.startedAt, startTimestamp: Date.parse(attempt.startedAt),
        deadlineTimestamp: typeof remaining === 'number' ? now + remaining * 1000 : null,
        totalSeconds: (attempt.mode === 'practice' ? practiceLimit() : examData.config?.duration || 45) * 60,
        remainingSeconds: remaining, questionOrder: attempt.questionOrder,
        // Tải lại trang không làm mất số lần vi phạm đã ghi nhận
        violationBase: Math.max(attempt.violations || 0, localDraft?.violations || 0)
      };
      Storage.StudentSession.save(session);
      saveDraft();
      lastPushed = JSON.stringify(attempt.answers || {});

      modal?.classList.add('hidden');
      modal?.classList.remove('flex');
      startExamRunning();
    } catch (err) {
      alert(err.message);
    } finally {
      isStarting = false;
      if (btn) btn.disabled = false;
    }
  };

  // ============================================================
  // DANH SÁCH LỚP: học sinh chọn lớp và tên có sẵn
  // ============================================================
  const hasRoster = () => Array.isArray(examData?.classes) && examData.classes.length > 0;

  /** Hai em trùng họ tên trong một lớp được đánh số để phân biệt */
  const rosterNames = (cls) => {
    const seen = {};
    return cls.students.map(s => {
      seen[s.name] = (seen[s.name] || 0) + 1;
      const same = cls.students.filter(x => x.name === s.name).length;
      return { id: s.id, label: same > 1 ? `${s.name} (${seen[s.name]})` : s.name };
    });
  };

  const fillRosterNames = (studentId = '') => {
    const cls = examData.classes.find(c => c.id === document.getElementById('entryClassSelect').value);
    const select = document.getElementById('entryNameSelect');
    select.innerHTML = `<option value="">${cls ? 'Chọn tên của bạn' : 'Chọn lớp trước'}</option>` +
      (cls ? rosterNames(cls).map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`).join('') : '');
    select.value = studentId;
    if (select.selectedIndex < 0) select.value = '';
    // Lớp chưa có danh sách tên thì học sinh tự gõ tên
    const typed = Boolean(cls && !cls.students.length);
    document.getElementById('entryNameSelectBox')?.classList.toggle('hidden', typed);
    document.getElementById('entryRosterNameBox')?.classList.toggle('hidden', !typed);
  };

  const setupRoster = (prev) => {
    const on = hasRoster();
    document.getElementById('entryTyped')?.classList.toggle('hidden', on);
    document.getElementById('entryRoster')?.classList.toggle('hidden', !on);
    if (!on) return;
    const select = document.getElementById('entryClassSelect');
    select.innerHTML = '<option value="">Chọn lớp</option>' +
      examData.classes.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    const known = examData.classes.find(c => c.id === prev?.classId);
    select.value = known ? known.id : (examData.classes.length === 1 ? examData.classes[0].id : '');
    select.onchange = () => fillRosterNames();
    fillRosterNames(known ? prev.rosterId : '');
    const nameInput = document.getElementById('entryRosterName');
    if (nameInput && known && !known.students.length) nameInput.value = prev.studentName || '';
  };

  /** Học sinh đang chọn trong danh sách, hoặc null nếu chưa chọn đủ */
  const getRosterChoice = () => {
    const cls = examData.classes.find(c => c.id === document.getElementById('entryClassSelect').value);
    if (cls && !cls.students.length) {
      const name = document.getElementById('entryRosterName').value.trim().replace(/\s+/g, ' ');
      return name ? { classId: cls.id, rosterId: null, name, cls: cls.name } : null;
    }
    const student = cls?.students.find(s => s.id === document.getElementById('entryNameSelect').value);
    return student ? { classId: cls.id, rosterId: student.id, name: student.name, cls: cls.name } : null;
  };

  // ============================================================
  // ÔN LUYỆN: KHÔNG GIỚI HẠN GIỜ, NỘP XONG MỚI XEM ĐÁP ÁN, LÀM LẠI CÂU SAI
  // ============================================================
  let practice = null; // { attempt: {attemptId, token}, checked: {qId: kết quả}, exam: đề đầy đủ, redo: boolean }

  const isPractice = () => activeExamMode === 'practice';
  /** Số phút của bài ôn tập, 0 = không giới hạn */
  const practiceLimit = () => Number(examData?.config?.practiceMinutes) || 0;
  /** Bài này có đếm giờ không */
  const isTimed = () => !isPractice() || practiceLimit() > 0;

  /** Kiểm tra một câu: máy chủ chấm nếu có máy chủ, nếu không thì chấm tại chỗ */
  const requestCheck = async (qId) => {
    const answer = userAnswers[qId];
    if (isServer()) return Api.student('check', { ...practice.attempt, questionId: String(qId), answer });
    return Storage.Submissions.checkQuestion(practice.exam, qId, answer);
  };

  const startPractice = () => {
    document.body.classList.add('practice-mode');
    document.getElementById('timerPill')?.classList.add('hidden');
    // Lượt ôn tập chính: làm như bài thi (không giờ), nộp xong mới xem đáp án.
    // Chỉ khi làm lại câu sai mới kiểm tra từng câu.
    if (!practice?.redo) return;
    document.querySelectorAll('.question-block').forEach(block => {
      const bar = document.createElement('div');
      bar.className = 'practice-bar';
      bar.innerHTML = `
        <button type="button" class="neo-btn neo-btn-sm neo-btn-yellow practice-check">${block.dataset.type === 'essay' ? 'Xem lời giải' : 'Kiểm tra'}</button>
        <button type="button" class="neo-btn neo-btn-sm neo-btn-white practice-retry hidden">Làm lại câu này</button>
        <div class="practice-feedback hidden"></div>`;
      block.appendChild(bar);
      const qId = block.dataset.questionId;
      bar.querySelector('.practice-check').addEventListener('click', () => checkPractice(qId));
      bar.querySelector('.practice-retry').addEventListener('click', () => retryPractice(qId));
      // Trắc nghiệm: chọn xong là biết kết quả ngay
      block.querySelectorAll('.choice-item').forEach(el => el.addEventListener('click', () => checkPractice(qId)));
    });
    updatePracticeProgress();
  };

  const questionBlock = (qId) => Array.from(document.querySelectorAll('#examPaperContainer .question-block'))
    .find(b => b.dataset.questionId === String(qId));

  const setPaletteResult = (qId, result) => {
    for (const id of [`pal-btn-${qId}`, `mobile-pal-btn-${qId}`]) {
      const btn = document.getElementById(id);
      btn?.classList.toggle('practice-right', result === true);
      btn?.classList.toggle('practice-wrong', result === false);
    }
  };

  const updatePracticeProgress = () => {
    const results = Object.values(practice?.checked || {}).filter(r => r.isCorrect !== null);
    const text = `Đúng ${results.filter(r => r.isCorrect).length}/${results.length} câu đã kiểm tra`;
    for (const id of ['progressText', 'bottomSubmitProgress']) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    }
  };

  const checkPractice = async (qId) => {
    const block = questionBlock(qId);
    if (!block || !practice || practice.checked[qId] || block.classList.contains('practice-busy')) return;
    const type = block.dataset.type;
    if (type !== 'essay' && !isQuestionAnswered(qId)) {
      showPracticeMessage(block, 'Hãy trả lời trước khi kiểm tra.');
      return;
    }
    if (type === 'truefalse' && Object.keys(userAnswers[qId] || {}).length < block.querySelectorAll('.tf-item').length) {
      showPracticeMessage(block, 'Hãy chọn Đúng hoặc Sai cho tất cả các ý.');
      return;
    }
    block.classList.add('practice-busy');
    try {
      const result = await requestCheck(qId);
      if (!practice) return;
      practice.checked[qId] = result;
      showPracticeResult(block, qId, result);
    } catch (err) {
      showPracticeMessage(block, err.message);
    } finally {
      block.classList.remove('practice-busy');
    }
  };

  const showPracticeMessage = (block, text) => {
    const box = block.querySelector('.practice-feedback');
    box.className = 'practice-feedback';
    box.textContent = text;
  };

  const showPracticeResult = (block, qId, result) => {
    block.classList.add('practice-done');
    block.querySelectorAll('input, textarea, .math-btn').forEach(el => { el.disabled = true; });
    block.querySelector('.practice-check').classList.add('hidden');
    block.querySelector('.practice-retry').classList.toggle('hidden', block.dataset.type === 'essay');
    setPaletteResult(qId, result.isCorrect);

    const q = result.question; // chỉ có khi giáo viên cho xem đáp án
    if (block.dataset.type === 'choice') {
      const picked = block.querySelector('.choice-item.selected');
      picked?.classList.add(result.isCorrect ? 'practice-right' : 'practice-wrong');
      const right = q?.options?.find(o => o.isCorrect)?.letter;
      block.querySelectorAll('.choice-item').forEach(el => {
        if (right && el.dataset.letter === right) el.classList.add('practice-right');
      });
    }
    if (q && block.dataset.type === 'truefalse') {
      block.querySelectorAll('.tf-item').forEach(el => {
        const item = q.tfItems.find(i => i.letter === el.dataset.letter);
        if (item) el.classList.add(Boolean(item.isCorrect) === userAnswers[qId]?.[item.letter] ? 'practice-right' : 'practice-wrong');
      });
    }

    const box = block.querySelector('.practice-feedback');
    const head = result.isCorrect === null ? '' : result.isCorrect
      ? '<div class="practice-verdict ok">✓ Chính xác!</div>'
      : '<div class="practice-verdict no">✗ Chưa đúng.</div>';
    let answer = '';
    if (q && !result.isCorrect) {
      if (q.type === 'choice') answer = `Đáp án đúng: <strong>${escapeHtml(q.options.find(o => o.isCorrect)?.letter || '')}</strong>`;
      if (q.type === 'truefalse') answer = `Đáp án: ${q.tfItems.map(i => `<strong>${i.letter})</strong> ${i.isCorrect ? 'Đúng' : 'Sai'}`).join(', ')}`;
      if (q.type === 'shortanswer') {
        const value = String(q.shortAnswer || '');
        answer = `Đáp án đúng: ${/\$/.test(value) || !/[\\^]/.test(value) ? escapeHtml(value) : `$${escapeHtml(value)}$`}`;
      }
    }
    box.className = `practice-feedback ${result.isCorrect === null ? '' : result.isCorrect ? 'ok' : 'no'}`;
    box.innerHTML = new TexRenderer().resolveInlineImages(
      `${head}${answer ? `<div>${answer}</div>` : ''}${q?.solution ? `<div class="practice-solution"><strong>Lời giải.</strong> ${q.solution}</div>` : (q && q.type === 'essay' ? 'Câu này chưa có lời giải.' : '')}`,
      { images: { ...(examData.images || {}), ...(result.images || {}) }, imageBasePath: 'images' });
    KatexRenderer.renderAll(box);
    updatePracticeProgress();
  };

  /** Xóa câu trả lời của một câu để làm lại */
  const retryPractice = (qId) => {
    const block = questionBlock(qId);
    if (!block) return;
    delete practice.checked[qId];
    delete userAnswers[qId];
    block.classList.remove('practice-done');
    block.querySelectorAll('.practice-right, .practice-wrong, .selected').forEach(el => el.classList.remove('practice-right', 'practice-wrong', 'selected'));
    block.querySelectorAll('input, textarea, .math-btn').forEach(el => {
      el.disabled = false;
      if (el.type === 'radio') el.checked = false;
      else if ('value' in el && el.tagName !== 'BUTTON') el.value = '';
    });
    const preview = block.querySelector('.short-answer-live-preview');
    preview?.querySelector('.preview-badge')?.classList.add('hidden');
    const content = preview?.querySelector('.preview-content');
    if (content) content.innerHTML = '';
    block.querySelector('.practice-check').classList.remove('hidden');
    block.querySelector('.practice-retry').classList.add('hidden');
    block.querySelector('.practice-feedback').className = 'practice-feedback hidden';
    setPaletteResult(qId, null);
    unmarkPaletteAnswered(qId);
    if (!practice.redo) saveDraft();
    updatePracticeProgress();
  };

  /** Sau khi nộp bài ôn luyện: làm lại riêng các câu sai (không tính vào bài đã nộp) */
  const redoWrong = () => {
    const ids = new Set((practice?.wrongIds || []).map(String));
    if (!ids.size) return;
    const source = practice.exam;
    practice = { ...practice, checked: {}, redo: true };
    examData = { ...source, questions: source.questions.filter(q => ids.has(String(q.id))).map((q, i) => ({ ...q, displayNumber: i + 1 })) };
    session = null;
    userAnswers = {};
    isSubmitting = false;

    document.getElementById('resultViewSection')?.classList.add('hidden');
    for (const id of ['examViewSection', 'mobilePaletteToggleBtn', 'bottomSubmitBar']) document.getElementById(id)?.classList.remove('hidden');
    document.querySelectorAll('button[onclick*="submitExam"]').forEach(btn => btn.classList.remove('hidden'));
    const title = document.getElementById('examTitleBadge');
    if (title) title.textContent = `LÀM LẠI ${ids.size} CÂU SAI`;
    renderPalette();
    renderExamPaper();
    startPractice();
    window.scrollTo({ top: 0 });
  };

  const finishRedo = () => {
    const ids = examData.questions.map(q => String(q.id));
    const left = ids.filter(id => practice.checked[id]?.isCorrect !== true);
    if (left.length && confirm(`Đúng ${ids.length - left.length}/${ids.length} câu. Làm tiếp ${left.length} câu chưa đúng?`)) {
      practice.wrongIds = left;
      redoWrong();
      return;
    }
    if (!left.length) alert('Tuyệt vời! Bạn đã làm đúng tất cả các câu sai.');
    practice.wrongIds = left;
    practice.redo = false;
    document.getElementById('examViewSection')?.classList.add('hidden');
    for (const id of ['mobilePaletteToggleBtn', 'bottomSubmitBar']) document.getElementById(id)?.classList.add('hidden');
    document.querySelectorAll('button[onclick*="submitExam"]').forEach(btn => btn.classList.add('hidden'));
    document.getElementById('resultViewSection')?.classList.remove('hidden');
    updateRedoButton();
    window.scrollTo({ top: 0 });
  };

  const updateRedoButton = () => {
    const count = practice?.wrongIds?.length || 0;
    const btn = document.getElementById('resRedoBtn');
    if (!btn) return;
    btn.classList.toggle('hidden', !count);
    btn.querySelector('span').textContent = `Làm lại ${count} câu sai`;
  };

  // ============================================================
  // LƯU BÀI LÊN MÁY CHỦ
  // ============================================================
  const PUSH_INTERVAL = 8000;
  let lastPushed = '{}';
  let lastPushAt = 0;
  let pushTimer = null;
  let pushing = false;

  const countViolations = () => (session?.violationBase || 0) + AntiCheat.getViolations();

  const setSaveStatus = (text, isError = false) => {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = isError ? '#b91c1c' : '';
  };

  /**
   * Gửi bài đang làm lên máy chủ (gộp các thay đổi trong vài giây)
   * @param {boolean} now - gửi ngay, dùng khi rời trang
   */
  const pushDraft = async (now = false) => {
    if (!isServer() || !session?.attemptId || isSubmitting) return;
    const snapshot = JSON.stringify(userAnswers || {});
    if (snapshot === lastPushed) return;

    const delay = PUSH_INTERVAL - (Date.now() - lastPushAt);
    if (!now && (pushing || delay > 0)) {
      if (!pushTimer) pushTimer = setTimeout(() => { pushTimer = null; pushDraft(); }, Math.max(delay, 500));
      return;
    }
    const current = session;
    pushing = true;
    lastPushAt = Date.now();
    try {
      const body = {
        attemptId: current.attemptId, token: current.token, answers: JSON.parse(snapshot),
        violations: countViolations()
      };
      await Api.student('save', body, { keepalive: now && snapshot.length < 15000 });
      lastPushed = snapshot;
      setSaveStatus('✓ Đã lưu');
    } catch (err) {
      if (session !== current || isSubmitting) return;
      if (err.code === 'taken_over') {
        ExamTimer.stop();
        AntiCheat.stop();
        Storage.StudentSession.clearDraft(current.examCode, current.studentId);
        Storage.StudentSession.clear();
        session = null;
        alert(err.message);
        window.location.href = 'index.html';
      } else if (err.code === 'closed_attempt') {
        submitExam(true);
      } else {
        setSaveStatus('Mất mạng: bài đang lưu tạm trên máy', true);
      }
    } finally {
      pushing = false;
    }
  };

  /**
   * Đổi thông tin thí sinh hoặc mở lại modal xác nhận
   */
  const changeStudentInfo = () => {
    saveDraft();
    const remText = typeof ExamTimer !== 'undefined' ? ExamTimer.format(ExamTimer.getRemaining()) : '';
    const modeDesc = activeExamMode === 'exam' 
      ? 'Chế độ Thi: Đồng hồ vẫn chạy theo thời gian thực' 
      : isTimed() ? 'Chế độ Ôn tập: Bài làm được giữ lại, đồng hồ vẫn chạy' : 'Chế độ Ôn tập: Bài làm được giữ lại để làm tiếp';

    if (confirm(`Bạn có muốn tạm dừng để kiểm tra hoặc đổi thông tin thí sinh?\n\n• ${modeDesc}.${isTimed() ? `\n• Thời gian còn lại: ${remText}.` : ''}`)) {
      ExamTimer.stop();
      AntiCheat.stop();
      pushDraft(true);
      showStudentEntryModal(activeExamCode);
    }
  };

  /**
   * Tạm dừng và thoát phòng thi (Phân biệt rõ Chế độ Thi vs Chế độ Ôn tập)
   */
  const exitExam = () => {
    saveDraft();
    const remText = typeof ExamTimer !== 'undefined' ? ExamTimer.format(ExamTimer.getRemaining()) : '';

    let confirmMsg = '';
    if (activeExamMode === 'exam') {
      confirmMsg = `⚠️ BẠN ĐANG Ở CHẾ ĐỘ THI CHÍNH THỨC!\n\n` +
        `• Khi bạn thoát ra, đồng hồ vẫn tiếp tục đếm ngược theo thời gian thực (còn lại: ${remText}).\n` +
        `• Nếu bạn vào lại sau khi hết thời gian, bài thi sẽ TỰ ĐỘNG THU và bạn KHÔNG THỂ LÀM TIẾP NỮA.\n\n` +
        `Bạn có chắc chắn muốn thoát không?`;
    } else {
      confirmMsg = `📖 BẠN ĐANG Ở CHẾ ĐỘ ÔN TẬP!\n\n` +
        `• Toàn bộ bài làm đã được lưu lại.\n` +
        (isTimed()
          ? `• Đồng hồ vẫn chạy khi bạn thoát (còn lại: ${remText}). Hết giờ bài sẽ tự nộp.\n\n`
          : `• Bạn có thể vào lại bất cứ lúc nào để tiếp tục làm bài.\n\n`) +
        `Bạn có muốn thoát phòng thi không?`;
    }

    if (confirm(confirmMsg)) {
      pushDraft(true).finally(() => {
        ExamTimer.stop();
        AntiCheat.stop();
        window.location.href = 'index.html';
      });
    }
  };

  /**
   * Cho phép thí sinh khác vào thi (từ màn hình kết quả)
   */
  const startNewStudent = () => {
    isSubmitting = false;
    ExamTimer.stop();
    AntiCheat.stop();
    Storage.StudentSession.clear();
    session = null;
    userAnswers = {};
    practice = null;
    document.body.classList.remove('practice-mode');
    showStudentEntryModal(activeExamCode, true);
  };

  /**
   * Xử lý trộn thứ tự câu hỏi cho học sinh:
   * - Chỉ trộn nội bộ các câu hỏi trong từng phần được giáo viên cấu hình cho phép (shuffleSections)
   * - Tuyệt đối không xáo trộn câu hỏi giữa các phần khác nhau
   * - Cố định thứ tự cho từng học sinh qua session.questionOrder (F5 tải lại trang không bị đổi vị trí)
   */
  const applyQuestionOrderForStudent = () => {
    if (!examData || !Array.isArray(examData.questions) || examData.questions.length === 0) return;

    const isShuffleEnabled = Boolean(examData.config?.shuffleQuestions);
    const allowedSections = Array.isArray(examData.config?.shuffleSections) && examData.config.shuffleSections.length > 0
      ? examData.config.shuffleSections
      : null;

    // 1. Nếu học sinh đã có thứ tự câu hỏi đã lưu trong session (khi tiếp tục làm bài hoặc F5)
    if (session && Array.isArray(session.questionOrder) && session.questionOrder.length === examData.questions.length) {
      const qMap = new Map();
      examData.questions.forEach(q => qMap.set(String(q.id), q));
      const restoredQuestions = [];
      session.questionOrder.forEach((id, idx) => {
        const q = qMap.get(String(id));
        if (q) {
          q.displayNumber = idx + 1;
          restoredQuestions.push(q);
        }
      });
      if (restoredQuestions.length === examData.questions.length) {
        examData.questions = restoredQuestions;
        return;
      }
    }

    // Nếu KHÔNG bật trộn: Đánh số thứ tự hiển thị tuần tự 1..N
    if (!isShuffleEnabled) {
      examData.questions.forEach((q, idx) => {
        q.displayNumber = idx + 1;
      });
      if (session) {
        session.questionOrder = examData.questions.map(q => String(q.id));
        Storage.StudentSession.save(session);
      }
      return;
    }

    // 2. BẬT TRỘN: Nhóm câu hỏi theo từng Section (giữ nguyên cấu trúc các phần)
    const questionsBySection = {};
    examData.questions.forEach(q => {
      const secId = q.sectionId || 'default';
      if (!questionsBySection[secId]) questionsBySection[secId] = [];
      questionsBySection[secId].push(q);
    });

    // 3. Tiến hành trộn nội bộ từng phần được phép
    Object.keys(questionsBySection).forEach(secId => {
      const canShuffle = (allowedSections === null || allowedSections.includes(secId) || allowedSections.includes('all'));
      if (canShuffle && questionsBySection[secId].length > 1) {
        // Fisher-Yates shuffle
        const arr = questionsBySection[secId];
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
      }
    });

    // 4. Ghép lại danh sách câu hỏi theo đúng trật tự các Phần của đề thi
    const orderedQuestions = [];
    const sections = (examData.sections && examData.sections.length > 0) ? examData.sections : [{ id: 'default' }];
    const processedSections = new Set();

    sections.forEach(sec => {
      const qs = questionsBySection[sec.id];
      if (qs && qs.length > 0) {
        orderedQuestions.push(...qs);
        processedSections.add(sec.id);
      }
    });

    // Bổ sung các câu hỏi chưa thuộc section nào
    Object.keys(questionsBySection).forEach(secId => {
      if (!processedSections.has(secId)) {
        orderedQuestions.push(...questionsBySection[secId]);
      }
    });

    // 5. Cập nhật displayNumber hiển thị (1..N) cho học sinh
    orderedQuestions.forEach((q, idx) => {
      q.displayNumber = idx + 1;
    });

    examData.questions = orderedQuestions;

    // 6. Lưu cố định thứ tự này vào session của học sinh
    if (session) {
      session.questionOrder = orderedQuestions.map(q => String(q.id));
      Storage.StudentSession.save(session);
    }
  };

  /**
   * Khởi động quá trình làm bài thi (Render, Palette, Chống gian lận, Đếm ngược)
   */
  const startExamRunning = () => {
    // Hiện khu vực làm bài thi
    const viewSection = document.getElementById('examViewSection');
    if (viewSection) viewSection.classList.remove('hidden');

    const floatBtn = document.getElementById('mobilePaletteToggleBtn');
    if (floatBtn) floatBtn.classList.remove('hidden');

    const bottomBar = document.getElementById('bottomSubmitBar');
    if (bottomBar) bottomBar.classList.remove('hidden');

    document.getElementById('timerPill')?.classList.remove('hidden');

    document.querySelectorAll('button[onclick*="submitExam"]').forEach(btn => btn.classList.remove('hidden'));

    // Cập nhật huy hiệu chế độ thi trên navbar
    updateModeUI();

    // 1. Khôi phục bài làm dang dở (nếu học sinh lỡ tải lại trang hoặc tiếp tục bài làm)
    const savedDraft = Storage.StudentSession.getDraft(session.examCode, session.studentId);
    let resumeRemaining = null;
    if (savedDraft) {
      if (savedDraft.answers && typeof savedDraft.answers === 'object') {
        userAnswers = savedDraft.answers;
      } else if (typeof savedDraft === 'object') {
        userAnswers = savedDraft;
      }
    }

    const durationMinutes = isPractice() ? practiceLimit() : examData.config?.duration || examData.meta?.duration || 90;
    const totalSec = durationMinutes * 60;

    if (isTimed()) {
      // CÓ GIỜ (thi, hoặc ôn tập có giới hạn): Tính thời gian còn lại theo thời gian thực
      const now = Date.now();
      const deadline = session.deadlineTimestamp || (new Date(session.startTime).getTime() + totalSec * 1000);
      resumeRemaining = Math.round((deadline - now) / 1000);

      // Nếu đã quá thời gian thi quy định (<= 0), tự động nộp bài ngay và KHÔNG cho làm tiếp
      if (resumeRemaining <= 0) {
        submitExam(true);
        return;
      }
    }
    if (isPractice()) {
      practice = {
        attempt: { attemptId: session.attemptId, token: session.token },
        exam: examData, checked: {}, redo: false
      };
    }

    // 2. Cập nhật thông tin giao diện
    const sNameEl = document.getElementById('studentNameBadge');
    if (sNameEl) sNameEl.textContent = session.studentName || 'Học sinh';

    const sClassEl = document.getElementById('studentClassBadge');
    if (sClassEl) sClassEl.textContent = session.studentClass ? `Lớp: ${session.studentClass}` : '';

    const titleEl = document.getElementById('examTitleBadge');
    if (titleEl) titleEl.textContent = examData.config?.title || examData.meta?.title || 'BÀI THI TRỰC TUYẾN';

    // 2.1 Xử lý thứ tự câu hỏi theo phần được phép trộn
    applyQuestionOrderForStudent();

    // 3. Render bảng câu hỏi (Palette) trước để các nút câu hỏi luôn có sẵn trong DOM
    renderPalette();

    // 4. Render nội dung đề thi & khôi phục các câu đã làm từ bản nháp
    renderExamPaper();

    // 4.1 Đồng bộ lại toàn bộ trạng thái nút trên bảng câu hỏi và thanh tiến trình
    refreshPaletteStatus();

    if (isPractice()) {
      startPractice();
      if (typeof lucide !== 'undefined') lucide.createIcons();
      if (!isTimed()) return;
      // Ôn tập có giờ: hiện đồng hồ, hết giờ tự nộp, không bật chống gian lận
      document.getElementById('timerPill')?.classList.remove('hidden');
    } else {
      practice = null;
      document.body.classList.remove('practice-mode');

      // 5. Khởi động bảo mật phòng thi (Chống chuột phải & chống chụp màn hình)
      AntiCheat.start();
    }

    // 6. Bắt đầu đếm ngược thời gian
    ExamTimer.start(
      durationMinutes,
      (remaining, total, percent) => {
        const timerEl = document.getElementById('timerDisplay');
        if (timerEl) timerEl.textContent = ExamTimer.format(remaining);
        
        const state = ExamTimer.getState(percent);
        const pill = document.getElementById('timerPill');
        if (pill) {
          pill.classList.remove('warning', 'danger');
          if (state !== 'normal') pill.classList.add(state);
        }

        // Tự động lưu tiến trình và số giây còn lại định kỳ mỗi 5 giây
        if (remaining % 5 === 0) {
          saveDraft();
        }
      },
      () => {
        // HẾT GIỜ: Tự động thu và nộp bài thi ngay lập tức
        submitExam(true);
      },
      resumeRemaining
    );

    if (typeof lucide !== 'undefined') lucide.createIcons();
  };

  // ============================================================
  // RENDER ĐỀ THI
  // ============================================================
  const renderExamPaper = () => {
    const container = document.getElementById('examPaperContainer');
    if (!container) return;

    const renderer = new TexRenderer();
    const cfg = examData.config || {};
    container.innerHTML = renderer.renderExam(examData, {
      mode: 'exam',
      showAnswers: false,
      showSolutions: false,
      layoutStyle: cfg.layoutStyle || examData.layoutStyle || 'layout-card',
      fontClass: cfg.fontClass || examData.fontClass || 'font-itim',
      paperStyle: cfg.paperStyle || examData.paperStyle || 'grid-oly',
      paperColor: cfg.paperColor || examData.paperColor || '#FDFCF7',
      imageBasePath: 'images',
      images: examData.images || {}
    });

    // Thêm hình mờ bảo mật chống chụp ảnh camera vật lý (chỉ khi thi)
    if (!isPractice()) addWatermark(container);

    // Render toàn bộ công thức KaTeX
    KatexRenderer.renderAll(container);

    // Gắn sự kiện chọn đáp án
    bindAnswerEvents();

    // Khôi phục các đáp án đã chọn (nếu có bản nháp)
    restoreDraftAnswers();
  };

  /**
   * Thêm watermark mờ chứa tên học sinh & mã đề
   */
  const addWatermark = (container) => {
    const wmText = escapeHtml(`${session.studentName || 'Học sinh'} • ${session.studentClass || ''} • ${session.examCode || ''}`);
    const wmWrap = document.createElement('div');
    wmWrap.className = 'exam-watermark';
    let items = '';
    for (let i = 0; i < 20; i++) {
      items += `<span class="exam-watermark-item">${wmText}</span>`;
    }
    wmWrap.innerHTML = items;
    container.prepend(wmWrap);
  };

  // ============================================================
  // QUẢN LÝ TRẠNG THÁI CÂU HỎI & BẢNG ĐIỀU HƯỚNG (PALETTE)
  // ============================================================
  /**
   * Kiểm tra câu hỏi qId đã được học sinh làm hay chưa
   */
  const isQuestionAnswered = (qId) => {
    if (!userAnswers) return false;
    const ans = userAnswers[qId];
    if (ans === undefined || ans === null) return false;

    if (typeof ans === 'string') {
      const trimmed = ans.trim();
      if (!trimmed) return false;

      // Phân số dạng a/b (cần đủ cả tử và mẫu)
      if (trimmed.includes('/')) {
        const parts = trimmed.split('/');
        return parts.length === 2 && parts[0].trim() !== '' && parts[1].trim() !== '';
      }

      // Lũy thừa dạng b^e hoặc tích b1^e1 \cdot b2^e2
      if (trimmed.includes('^')) {
        const parts = trimmed.split(/\\cdot|\\times|\*|·/);
        if (parts.length > 1) {
          return parts.every(p => {
            const m = p.trim().match(/^(\d+)\^(\d+)$/);
            return !!m && m[1] !== '' && m[2] !== '';
          });
        } else {
          const m = trimmed.match(/^(\d+)\^(\d+)$/);
          return !!m && m[1] !== '' && m[2] !== '';
        }
      }

      return true;
    }

    if (typeof ans === 'number' || typeof ans === 'boolean') return true;

    if (typeof ans === 'object') {
      return Object.values(ans).some(x => {
        if (x === true || x === false) return true;
        if (typeof x === 'string') return x.trim() !== '';
        if (typeof x === 'number') return true;
        return false;
      });
    }

    return false;
  };

  const markPaletteAnswered = (qId) => {
    const btn = document.getElementById(`pal-btn-${qId}`);
    if (btn) btn.classList.add('answered');
    const btnMobile = document.getElementById(`mobile-pal-btn-${qId}`);
    if (btnMobile) btnMobile.classList.add('answered');
  };

  const unmarkPaletteAnswered = (qId) => {
    const btn = document.getElementById(`pal-btn-${qId}`);
    if (btn) btn.classList.remove('answered');
    const btnMobile = document.getElementById(`mobile-pal-btn-${qId}`);
    if (btnMobile) btnMobile.classList.remove('answered');
  };

  const updateProgress = () => {
    const total = examData?.questions?.length || 0;
    let answered = 0;
    if (examData && examData.questions) {
      answered = examData.questions.filter(q => isQuestionAnswered(q.id)).length;
    } else {
      answered = Object.keys(userAnswers || {}).filter(k => isQuestionAnswered(k)).length;
    }

    const progText = document.getElementById('progressText');
    if (progText) progText.textContent = `Đã làm: ${answered}/${total}`;

    const mProgText = document.getElementById('mobileProgressText');
    if (mProgText) mProgText.textContent = `Đã làm: ${answered}/${total} câu`;

    const mFloat = document.getElementById('mobileFloatingProgress');
    if (mFloat) mFloat.textContent = `${answered}/${total} câu`;

    const bProgText = document.getElementById('bottomSubmitProgress');
    if (bProgText) bProgText.textContent = `Đã làm: ${answered}/${total} câu`;
    if (practice?.redo) updatePracticeProgress();
  };

  /**
   * Cập nhật đồng bộ toàn bộ nút trong bảng câu hỏi (Palette) và thanh tiến trình
   */
  const refreshPaletteStatus = () => {
    if (!examData || !examData.questions) return;
    examData.questions.forEach(q => {
      const isAns = isQuestionAnswered(q.id);
      const btn = document.getElementById(`pal-btn-${q.id}`);
      if (btn) {
        if (isAns) btn.classList.add('answered');
        else btn.classList.remove('answered');
      }
      const btnMobile = document.getElementById(`mobile-pal-btn-${q.id}`);
      if (btnMobile) {
        if (isAns) btnMobile.classList.add('answered');
        else btnMobile.classList.remove('answered');
      }
    });
    updateProgress();
  };

  // ============================================================
  // RENDER BẢNG ĐIỀU HƯỚNG CÂU HỎI (PALETTE)
  // ============================================================
  const renderPalette = () => {
    if (!examData || !examData.questions) return;

    const gridDesktop = document.getElementById('paletteGrid');
    const gridMobile = document.getElementById('paletteGridMobile');

    const html = examData.questions.map((q, idx) => {
      const isAns = isQuestionAnswered(q.id);
      const cls = isAns ? 'palette-item answered' : 'palette-item';
      return `
        <button class="${cls}" id="pal-btn-${q.id}" onclick="ExamRunner.scrollToQuestion('${q.id}')">
          ${idx + 1}
        </button>
      `;
    }).join('');

    const htmlMobile = examData.questions.map((q, idx) => {
      const isAns = isQuestionAnswered(q.id);
      const cls = isAns ? 'palette-item answered' : 'palette-item';
      return `
        <button class="${cls}" id="mobile-pal-btn-${q.id}" onclick="ExamRunner.scrollToQuestion('${q.id}')">
          ${idx + 1}
        </button>
      `;
    }).join('');

    if (gridDesktop) gridDesktop.innerHTML = html;
    if (gridMobile) gridMobile.innerHTML = htmlMobile;

    updateProgress();
  };

  /**
   * Bật/tắt Drawer câu hỏi trên Mobile
   */
  const toggleMobilePalette = (forceState) => {
    const drawer = document.getElementById('mobilePaletteDrawer');
    if (!drawer) return;

    if (typeof forceState === 'boolean') {
      isMobilePaletteOpen = forceState;
    } else {
      isMobilePaletteOpen = !isMobilePaletteOpen;
    }

    if (isMobilePaletteOpen) {
      drawer.classList.remove('hidden');
    } else {
      drawer.classList.add('hidden');
    }
  };

  /**
   * Cuộn mượt tới câu hỏi tương ứng và highlight
   */
  const scrollToQuestion = (qId) => {
    const qEl = document.querySelector(`[data-question-id="${qId}"]`);
    if (qEl) {
      qEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      
      // Highlight nút tương ứng
      document.querySelectorAll('.palette-item').forEach(b => b.classList.remove('current'));
      const activeBtn = document.getElementById(`pal-btn-${qId}`);
      if (activeBtn) activeBtn.classList.add('current');
      const activeBtnMobile = document.getElementById(`mobile-pal-btn-${qId}`);
      if (activeBtnMobile) activeBtnMobile.classList.add('current');

      // Tự động đóng drawer nếu đang mở trên Mobile
      toggleMobilePalette(false);
    }
  };

  // ============================================================
  // XỬ LÝ LỰA CHỌN ĐÁP ÁN CỦA HỌC SINH
  // ============================================================
  const bindAnswerEvents = () => {
    // 1. Trắc nghiệm nhiều phương án (Phần I - Choice)
    document.querySelectorAll('.choice-item').forEach(el => {
      el.addEventListener('click', () => {
        const qBlock = el.closest('[data-question-id]');
        if (!qBlock) return;
        const qId = qBlock.getAttribute('data-question-id');
        const letter = el.getAttribute('data-letter');

        qBlock.querySelectorAll('.choice-item').forEach(c => c.classList.remove('selected'));
        el.classList.add('selected');

        const radio = el.querySelector('input[type="radio"]');
        if (radio) radio.checked = true;

        userAnswers[qId] = letter;
        saveDraft();
        markPaletteAnswered(qId);
        updateProgress();
      });
    });

    // 2. Trắc nghiệm Đúng / Sai (Phần II - TrueFalse)
    document.querySelectorAll('.tf-input-group input[type="radio"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const qBlock = radio.closest('[data-question-id]');
        if (!qBlock) return;
        const qId = qBlock.getAttribute('data-question-id');
        const tfItem = radio.closest('.tf-item');
        const letter = tfItem ? tfItem.getAttribute('data-letter') : radio.name.split('_')[1];
        const val = radio.value === 'true';

        if (!userAnswers[qId] || typeof userAnswers[qId] !== 'object') userAnswers[qId] = {};
        userAnswers[qId][letter] = val;

        saveDraft();
        markPaletteAnswered(qId);
        updateProgress();
      });
    });

    // 3. Trả lời ngắn (Phần III - ShortAnswer)
    document.querySelectorAll('.short-answer-input').forEach(input => {
      input.addEventListener('input', (e) => {
        const qBlock = input.closest('[data-question-id]');
        if (!qBlock) return;
        const qId = qBlock.getAttribute('data-question-id');
        userAnswers[qId] = e.target.value.trim();

        saveDraft();
        if (userAnswers[qId]) {
          markPaletteAnswered(qId);
        } else {
          unmarkPaletteAnswered(qId);
        }
        updateProgress();
        updateShortAnswerPreview(input);
      });
    });

    // 3.1 Nút trợ giúp công thức nhanh Toán học cho học sinh (Math Quick Toolbar)
    document.querySelectorAll('.math-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const wrap = btn.closest('.short-answer-input-wrap');
        if (!wrap) return;
        const input = wrap.querySelector('.short-answer-input');
        if (!input) return;

        const action = btn.getAttribute('data-action');
        if (action === 'clear') {
          input.value = '';
          input.focus();
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }

        const insertText = btn.getAttribute('data-insert') || '';
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? input.value.length;
        const currentVal = input.value;

        input.value = currentVal.substring(0, start) + insertText + currentVal.substring(end);
        const cursorOffset = parseInt(btn.getAttribute('data-cursor') || '0', 10);
        const newPos = start + insertText.length + cursorOffset;
        input.setSelectionRange(newPos, newPos);
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });

    // 3.2 Nút xóa nhanh cho widget tùy chỉnh
    document.querySelectorAll('[data-action="clear-custom"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const wrap = btn.closest('.short-answer-input-wrap');
        if (!wrap) return;
        const qId = wrap.getAttribute('data-question-id');
        wrap.querySelectorAll('input').forEach(inp => inp.value = '');
        userAnswers[qId] = '';
        saveDraft();
        unmarkPaletteAnswered(qId);
        updateProgress();
        const previewBox = wrap.querySelector('.short-answer-live-preview');
        if (previewBox) {
          previewBox.querySelector('.preview-badge')?.classList.add('hidden');
          const content = previewBox.querySelector('.preview-content');
          if (content) content.innerHTML = '';
        }
      });
    });

    // 3.3 Ô nhập Phân số (tử số / mẫu số riêng biệt)
    document.querySelectorAll('.fraction-input').forEach(fInput => {
      fInput.addEventListener('input', () => {
        const wrap = fInput.closest('.fraction-widget-wrap');
        if (!wrap) return;
        const qId = wrap.getAttribute('data-question-id');
        const num = wrap.querySelector('.fraction-num')?.value.trim() || '';
        const den = wrap.querySelector('.fraction-den')?.value.trim() || '';
        const hidden = wrap.querySelector('.short-answer-input');

        let val = '';
        if (num || den) {
          val = `${num}/${den}`;
        }
        if (hidden) hidden.value = val;
        userAnswers[qId] = val;

        saveDraft();
        if (num && den) {
          markPaletteAnswered(qId);
        } else {
          unmarkPaletteAnswered(qId);
        }
        updateProgress();
        updateWidgetPreview(wrap, 'fraction', { num, den });
      });

      fInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          if (fInput.classList.contains('fraction-num')) {
            e.preventDefault();
            const den = fInput.closest('.fraction-widget-wrap')?.querySelector('.fraction-den');
            if (den) den.focus();
          }
        } else if (e.key === 'ArrowUp') {
          if (fInput.classList.contains('fraction-den')) {
            e.preventDefault();
            const num = fInput.closest('.fraction-widget-wrap')?.querySelector('.fraction-num');
            if (num) num.focus();
          }
        }
      });
    });

    // 3.4 Ô nhập Lũy thừa (cơ số / số mũ riêng biệt)
    document.querySelectorAll('.power-input').forEach(pInput => {
      pInput.addEventListener('input', () => {
        const wrap = pInput.closest('.power-widget-wrap');
        if (!wrap) return;
        const qId = wrap.getAttribute('data-question-id');
        const inputType = wrap.getAttribute('data-input-type');
        const hidden = wrap.querySelector('.short-answer-input');

        let val = '';
        if (inputType === 'power_product') {
          const b1 = wrap.querySelector('.power-b1')?.value.trim() || '';
          const e1 = wrap.querySelector('.power-e1')?.value.trim() || '';
          const b2 = wrap.querySelector('.power-b2')?.value.trim() || '';
          const e2 = wrap.querySelector('.power-e2')?.value.trim() || '';
          if (b1 || e1 || b2 || e2) {
            val = `${b1}^${e1} \\cdot ${b2}^${e2}`;
          }
          if (hidden) hidden.value = val;
          userAnswers[qId] = val;
          if (b1 && e1 && b2 && e2) markPaletteAnswered(qId);
          else unmarkPaletteAnswered(qId);
          updateWidgetPreview(wrap, 'power_product', { b1, e1, b2, e2 });
        } else if (inputType === 'power_single') {
          const b1 = wrap.querySelector('.power-b1')?.value.trim() || '';
          const e1 = wrap.querySelector('.power-e1')?.value.trim() || '';
          if (b1 || e1) {
            val = `${b1}^${e1}`;
          }
          if (hidden) hidden.value = val;
          userAnswers[qId] = val;
          if (b1 && e1) markPaletteAnswered(qId);
          else unmarkPaletteAnswered(qId);
          updateWidgetPreview(wrap, 'power_single', { b1, e1 });
        }

        saveDraft();
        updateProgress();
      });

      pInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowRight') {
          const wrap = pInput.closest('.power-widget-wrap');
          if (!wrap) return;
          const inputs = Array.from(wrap.querySelectorAll('.power-input'));
          const idx = inputs.indexOf(pInput);
          if (idx !== -1 && idx < inputs.length - 1) {
            e.preventDefault();
            inputs[idx + 1].focus();
          }
        } else if (e.key === 'ArrowLeft') {
          const wrap = pInput.closest('.power-widget-wrap');
          if (!wrap) return;
          const inputs = Array.from(wrap.querySelectorAll('.power-input'));
          const idx = inputs.indexOf(pInput);
          if (idx > 0) {
            e.preventDefault();
            inputs[idx - 1].focus();
          }
        }
      });
    });

    // 4. Tự luận (Phần IV - Essay)
    document.querySelectorAll('.essay-answer-textarea').forEach(textarea => {
      textarea.addEventListener('input', (e) => {
        const qBlock = textarea.closest('[data-question-id]');
        if (!qBlock) return;
        const qId = qBlock.getAttribute('data-question-id');
        const part = textarea.getAttribute('data-part') || 'a';

        if (!userAnswers[qId] || typeof userAnswers[qId] !== 'object') userAnswers[qId] = {};
        userAnswers[qId][part] = e.target.value.trim();

        saveDraft();
        if (Object.values(userAnswers[qId]).some(v => !!v)) {
          markPaletteAnswered(qId);
        } else {
          unmarkPaletteAnswered(qId);
        }
        updateProgress();
      });
    });
  };

  /**
   * Lưu bản nháp và thời gian làm bài vào LocalStorage tránh mất bài khi F5 hoặc thoát
   */
  const saveDraft = () => {
    if (session && session.examCode) {
      let remainingSeconds = null;
      let elapsedSeconds = null;
      if (typeof ExamTimer !== 'undefined' && ExamTimer.isRunning()) {
        remainingSeconds = ExamTimer.getRemaining();
        elapsedSeconds = ExamTimer.getElapsed();
      } else if (typeof session.remainingSeconds === 'number') {
        remainingSeconds = session.remainingSeconds;
      }

      const draftData = {
        answers: userAnswers || {},
        examMode: activeExamMode,
        startTimestamp: session.startTimestamp,
        deadlineTimestamp: session.deadlineTimestamp,
        remainingSeconds: remainingSeconds,
        elapsedSeconds: elapsedSeconds,
        studentName: session.studentName,
        studentClass: session.studentClass,
        studentId: session.studentId,
        examCode: session.examCode,
        attemptId: session.attemptId,
        token: session.token,
        classId: session.classId,
        rosterId: session.rosterId,
        violations: countViolations(),
        questionOrder: session.questionOrder,
        updatedAt: new Date().toISOString()
      };

      Storage.StudentSession.saveDraft(session.examCode, session.studentId, draftData);

      if (typeof remainingSeconds === 'number') {
        session.remainingSeconds = remainingSeconds;
        Storage.StudentSession.save(session);
      }
      pushDraft();
    }
  };

  /**
   * Khôi phục các đáp án đã chọn từ bản nháp
   */
  const restoreDraftAnswers = () => {
    if (!userAnswers || Object.keys(userAnswers).length === 0) return;

    for (const [qId, ans] of Object.entries(userAnswers)) {
      const qBlock = document.querySelector(`[data-question-id="${qId}"]`);
      if (!qBlock) continue;

      if (typeof ans === 'string') {
        // Choice
        const choice = Array.from(qBlock.querySelectorAll('.choice-item')).find(c => c.getAttribute('data-letter') === ans);
        if (choice) {
          choice.classList.add('selected');
          const radio = choice.querySelector('input[type="radio"]');
          if (radio) radio.checked = true;
          markPaletteAnswered(qId);
        }
        // Short Answer (Hỗ trợ khôi phục cả ô nhập chuẩn và widget tùy chỉnh)
        const wrap = qBlock.querySelector('.short-answer-input-wrap');
        const input = qBlock.querySelector('.short-answer-input');
        if (wrap) {
          const inputType = wrap.getAttribute('data-input-type');
          if (inputType === 'fraction') {
            const parts = String(ans).split('/');
            const numInp = wrap.querySelector('.fraction-num');
            const denInp = wrap.querySelector('.fraction-den');
            if (numInp) numInp.value = parts[0] || '';
            if (denInp) denInp.value = parts[1] || '';
            if (input) input.value = ans;
            updateWidgetPreview(wrap, 'fraction', { num: parts[0], den: parts[1] });
          } else if (inputType === 'power_product') {
            const m = String(ans).match(/^(\d+)\^(\d+)\s*(?:\\cdot|\\times|\*|·)\s*(\d+)\^(\d+)$/);
            if (m) {
              const b1 = wrap.querySelector('.power-b1');
              const e1 = wrap.querySelector('.power-e1');
              const b2 = wrap.querySelector('.power-b2');
              const e2 = wrap.querySelector('.power-e2');
              if (b1) b1.value = m[1];
              if (e1) e1.value = m[2];
              if (b2) b2.value = m[3];
              if (e2) e2.value = m[4];
              updateWidgetPreview(wrap, 'power_product', { b1: m[1], e1: m[2], b2: m[3], e2: m[4] });
            }
            if (input) input.value = ans;
          } else if (inputType === 'power_single') {
            const m = String(ans).match(/^(\d+)\^(\d+)$/);
            if (m) {
              const b1 = wrap.querySelector('.power-b1');
              const e1 = wrap.querySelector('.power-e1');
              if (b1) b1.value = m[1];
              if (e1) e1.value = m[2];
              updateWidgetPreview(wrap, 'power_single', { b1: m[1], e1: m[2] });
            }
            if (input) input.value = ans;
          } else if (inputType === 'unit_number') {
            if (input) {
              input.value = ans;
              const unit = wrap.getAttribute('data-unit') || '';
              updateWidgetPreview(wrap, 'unit_number', { val: ans, unit });
            }
          } else {
            if (input) {
              input.value = ans;
              updateShortAnswerPreview(input);
            }
          }
          if (ans) markPaletteAnswered(qId);
        } else if (input) {
          input.value = ans;
          markPaletteAnswered(qId);
          updateShortAnswerPreview(input);
        }
      } else if (typeof ans === 'object' && ans !== null) {
        for (const [part, value] of Object.entries(ans)) {
          if (typeof value === 'boolean') {
            // Đúng/Sai: tên radio phải khớp với TexRenderer (q<id>_<ý>)
            const radio = qBlock.querySelector(`input[name="q${qId}_${part}"][value="${value}"]`);
            if (radio) radio.checked = true;
          } else {
            // Tự luận
            const ta = qBlock.querySelector(`.essay-answer-textarea[data-part="${part}"]`);
            if (ta) ta.value = value;
          }
        }
        markPaletteAnswered(qId);
      }
    }
    refreshPaletteStatus();
  };

  /**
   * Cập nhật xem trước công thức KaTeX cho widget chuyên biệt (phân số, lũy thừa, đơn vị)
   */
  const updateWidgetPreview = (wrap, type, data) => {
    if (!wrap) return;
    const previewBox = wrap.querySelector('.short-answer-live-preview');
    if (!previewBox) return;
    const badge = previewBox.querySelector('.preview-badge');
    const content = previewBox.querySelector('.preview-content');
    if (!content) return;

    let latex = '';
    if (type === 'fraction') {
      if (!data.num && !data.den) {
        if (badge) badge.classList.add('hidden');
        content.innerHTML = '';
        return;
      }
      latex = `\\dfrac{${data.num || '?'}}{${data.den || '?'}}`;
    } else if (type === 'power_product') {
      if (!data.b1 && !data.e1 && !data.b2 && !data.e2) {
        if (badge) badge.classList.add('hidden');
        content.innerHTML = '';
        return;
      }
      latex = `{${data.b1 || '?'}}^{${data.e1 || '?'}} \\cdot {${data.b2 || '?'}}^{${data.e2 || '?'}}`;
    } else if (type === 'power_single') {
      if (!data.b1 && !data.e1) {
        if (badge) badge.classList.add('hidden');
        content.innerHTML = '';
        return;
      }
      latex = `{${data.b1 || '?'}}^{${data.e1 || '?'}}`;
    } else if (type === 'unit_number') {
      if (!data.val) {
        if (badge) badge.classList.add('hidden');
        content.innerHTML = '';
        return;
      }
      latex = `${data.val}\\text{ ${data.unit}}`;
    }

    if (badge) badge.classList.remove('hidden');
    if (typeof katex !== 'undefined' && latex) {
      try {
        content.innerHTML = katex.renderToString(latex, { throwOnError: false });
        return;
      } catch (err) {}
    }
    content.textContent = latex;
  };

  /**
   * Cập nhật khung xem trước công thức trực tiếp cho câu trả lời ngắn
   */
  const updateShortAnswerPreview = (input) => {
    if (!input) return;
    const qId = input.getAttribute('data-question-id');
    const wrap = input.closest('.short-answer-input-wrap');
    if (!wrap) return;
    const previewBox = wrap.querySelector(`.short-answer-live-preview`);
    if (!previewBox) return;

    const badge = previewBox.querySelector('.preview-badge');
    const content = previewBox.querySelector('.preview-content');
    const val = input.value.trim();

    if (!val) {
      if (badge) badge.classList.add('hidden');
      if (content) content.innerHTML = '';
      return;
    }

    if (badge) badge.classList.remove('hidden');

    // Nếu ô nhập có gắn đơn vị (unit_number)
    const unit = input.getAttribute('data-unit');
    if (unit) {
      if (typeof katex !== 'undefined') {
        try {
          content.innerHTML = katex.renderToString(`${val}\\text{ ${unit}}`, { throwOnError: false });
          return;
        } catch (e) {}
      }
      content.textContent = `${val} ${unit}`;
      return;
    }

    // Chuyển đổi ký tự viết nhanh thành biểu thức LaTeX chuẩn để hiển thị cho học sinh
    if (/[\/\^\*·_;]/.test(val) || /cm|m²/.test(val)) {
      let mathExpr = val
        .replace(/([0-9a-zA-Z]+)\s*\/\s*([0-9a-zA-Z]+)/g, '\\frac{$1}{$2}')
        .replace(/\*/g, ' \\cdot ')
        .replace(/·/g, ' \\cdot ')
        .replace(/m²|m\^2/g, '\\text{ m}^2')
        .replace(/cm²|cm\^2/g, '\\text{ cm}^2')
        .replace(/cm\b/g, '\\text{ cm}')
        .replace(/;/g, ';\\;');
      if (typeof katex !== 'undefined') {
        try {
          content.innerHTML = katex.renderToString(mathExpr, { throwOnError: false });
          return;
        } catch (e) {}
      }
    }
    content.textContent = val;
  };

  /**
   * Đồng bộ lại toàn bộ dữ liệu đang nhập trên giao diện trước khi nộp bài
   */
  const syncActiveInputs = () => {
    try {
      document.querySelectorAll('.choice-item input[type="radio"]:checked').forEach(r => {
        const qBlock = r.closest('[data-question-id]');
        if (qBlock) {
          const qId = qBlock.getAttribute('data-question-id');
          const letter = r.closest('.choice-item')?.getAttribute('data-letter');
          if (qId && letter) userAnswers[qId] = letter;
        }
      });

      document.querySelectorAll('.short-answer-input').forEach(inp => {
        const qBlock = inp.closest('[data-question-id]');
        if (qBlock && inp.value.trim()) {
          const qId = qBlock.getAttribute('data-question-id');
          if (qId) userAnswers[qId] = inp.value.trim();
        }
      });

      document.querySelectorAll('.essay-answer-textarea').forEach(ta => {
        const qId = ta.closest('[data-question-id].question-block')?.getAttribute('data-question-id');
        if (!qId || !ta.value.trim()) return;
        if (!userAnswers[qId] || typeof userAnswers[qId] !== 'object') userAnswers[qId] = {};
        userAnswers[qId][ta.getAttribute('data-part') || 'a'] = ta.value.trim();
      });
    } catch (e) {
      console.warn('Lỗi đồng bộ inputs cuối:', e);
    }
  };

  // ============================================================
  // NỘP BÀI THI (Hỗ trợ tự động nộp khi hết giờ)
  // ============================================================
  let isSubmitting = false;

  const submitExam = (isForced = false) => {
    if (isSubmitting) return;
    if (practice?.redo) {
      finishRedo();
      return;
    }

    if (!isForced) {
      const answeredCount = examData.questions ? examData.questions.filter(q => isQuestionAnswered(q.id)).length : Object.keys(userAnswers).filter(k => isQuestionAnswered(k)).length;
      const totalCount = examData.questions?.length || 0;
      if (!confirm(`Bạn đã làm ${answeredCount}/${totalCount} câu. ${isPractice() ? 'Kết thúc lượt ôn luyện này?' : 'Bạn có chắc chắn muốn nộp bài thi không?'}`)) {
        return;
      }
    }

    isSubmitting = true;

    ExamTimer.stop();
    AntiCheat.stop();

    // Thu thập lại các câu trả lời đang gõ dở
    syncActiveInputs();

    if (isServer()) {
      submitToServer(isForced);
      return;
    }

    // Chấm điểm
    const result = Storage.Submissions.calculateScore(examData, userAnswers);

    const submissionData = {
      examCode: examData.examCode,
      examMode: activeExamMode,
      examCreatedAt: examData.createdAt || examData.meta?.createdAt || examData.config?.createdAt || null,
      studentName: session?.studentName || 'Học sinh',
      studentClass: session?.studentClass || '',
      studentId: session?.studentId || 'HS_ANON',
      score: result.totalScore,
      rawScore: result.rawScore,
      maxScore: result.maxScore,
      essayPending: result.essayPending,
      correctCount: result.correctCount,
      totalCount: result.totalCount,
      wrongCount: result.wrongCount,
      details: result.details,
      userAnswers: userAnswers,
      violations: AntiCheat.getViolations(),
      integrity: AntiCheat.getIntegrity(),
      submittedAt: new Date().toISOString(),
      isTimeOut: isForced
    };

    const saved = Storage.Submissions.save(submissionData).success;
    if (!saved) {
      alert('CHƯA LƯU ĐƯỢC BÀI NỘP: bộ nhớ trình duyệt đã đầy!\n\nBài làm vẫn còn trên máy này. Hãy báo giáo viên và đừng đóng trang.');
    }

    // Chỉ xóa bản nháp khi đã lưu bài nộp thành công
    if (saved && session && session.examCode) {
      Storage.StudentSession.clearDraft(session.examCode, session.studentId);
      Storage.StudentSession.clear();
    }

    // Hiển thị kết quả & ĐÁP ÁN CHI TIẾT
    showResultModal(submissionData);
  };

  /**
   * Nộp bài lên máy chủ. Mất mạng thì giữ bài trên máy và tự thử lại đến khi nộp được.
   */
  const submitToServer = async (isForced) => {
    const current = session;
    clearTimeout(pushTimer);
    pushTimer = null;
    Storage.StudentSession.saveDraft(current.examCode, current.studentId, {
      ...(Storage.StudentSession.getDraft(current.examCode, current.studentId) || {}), answers: userAnswers
    });

    const overlay = document.createElement('div');
    overlay.id = 'submitOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:300;background:rgba(255,253,247,.96);display:flex;align-items:center;justify-content:center;padding:16px;text-align:center';
    overlay.innerHTML = `<div class="neo-card bg-white p-6" style="max-width:420px">
        <p class="font-black text-base" id="submitOverlayText">Đang nộp bài...</p>
        <button type="button" id="submitRetryBtn" class="hidden neo-btn neo-btn-yellow mt-4">Nộp lại ngay</button>
      </div>`;
    document.body.appendChild(overlay);
    const textEl = overlay.querySelector('#submitOverlayText');
    const retryBtn = overlay.querySelector('#submitRetryBtn');

    while (true) {
      try {
        const res = await Api.student('submit', {
          attemptId: current.attemptId, token: current.token, answers: userAnswers,
          violations: countViolations(), isTimeOut: isForced === true
        });
        overlay.remove();
        Storage.StudentSession.clearDraft(current.examCode, current.studentId);
        Storage.StudentSession.clear();
        showServerResult(res);
        return;
      } catch (err) {
        if (err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 408) {
          // Máy chủ từ chối hẳn (ví dụ bài đã mở ở máy khác): thử lại cũng không được
          textEl.textContent = `${err.message} Hãy báo giáo viên.`;
          return;
        }
        textEl.textContent = 'Chưa nộp được do mất kết nối. Bài làm vẫn còn trên máy, trang đang tự nộp lại. Đừng đóng trang này.';
        retryBtn.classList.remove('hidden');
        await new Promise(resolve => {
          const t = setTimeout(resolve, 5000);
          retryBtn.onclick = () => { clearTimeout(t); resolve(); };
        });
      }
    }
  };

  /**
   * Hiển thị kết quả do máy chủ chấm
   */
  const showServerResult = (res) => {
    examData = { ...examData, ...(res.exam || {}), config: res.config };
    showResultModal({
      ...res,
      examCode: activeExamCode,
      violations: AntiCheat.getViolations(),
      integrity: AntiCheat.getIntegrity()
    });
  };

  // State quản lý xem lại bài thi & lời giải
  let lastSubmissionData = null;
  let currentReviewFilter = 'all'; // 'all' | 'wrong' | 'correct'
  let areAllSolutionsVisible = true;

  const showResultModal = (data) => {
    lastSubmissionData = data;

    if (data.examMode === 'practice') {
      practice = {
        ...(practice || {}),
        exam: examData,
        redo: false, checked: {},
        wrongIds: data.wrongIds || (data.details || []).filter(d => d.isCorrect === false).map(d => String(d.questionId))
      };
      // Nộp xong, đáp án đã nằm trong examData nên chấm lại tại chỗ được cả khi mở lại kết quả cũ
    } else {
      practice = null;
    }
    updateRedoButton();

    const viewSection = document.getElementById('examViewSection');
    if (viewSection) viewSection.classList.add('hidden');

    const floatBtn = document.getElementById('mobilePaletteToggleBtn');
    if (floatBtn) floatBtn.classList.add('hidden');

    // Ẩn các nút điều khiển nộp bài & timer trên header và cuối trang
    const timerPill = document.getElementById('timerPill');
    if (timerPill) timerPill.classList.add('hidden');

    document.querySelectorAll('button[onclick*="submitExam"]').forEach(btn => btn.classList.add('hidden'));
    const bottomBar = document.getElementById('bottomSubmitBar');
    if (bottomBar) bottomBar.classList.add('hidden');

    const titleBadge = document.getElementById('examTitleBadge');
    if (titleBadge) titleBadge.textContent = 'KẾT QUẢ & XEM LẠI BÀI THI';

    const resSection = document.getElementById('resultViewSection');
    if (resSection) resSection.classList.remove('hidden');

    // Hiển thị banner nếu là nộp tự động do hết giờ
    const timeoutBanner = document.getElementById('resTimeoutBanner');
    const headingTitle = document.getElementById('resHeadingTitle');
    if (data.isTimeOut) {
      if (timeoutBanner) {
        timeoutBanner.classList.remove('hidden');
        const timeoutSpan = timeoutBanner.querySelector('span');
        if (timeoutSpan) {
          timeoutSpan.textContent = data.examMode === 'exam'
            ? '⏰ ĐÃ HẾT THỜI GIAN THI — Bạn đã hết giờ hoặc rời phòng thi quá thời gian quy định. Hệ thống đã tự động thu bài và khóa làm tiếp!'
            : '⏰ ĐÃ HẾT GIỜ LÀM BÀI — Hệ thống đã tự động thu và hoàn tất chấm điểm bài ôn tập của bạn!';
        }
      }
      if (headingTitle) headingTitle.textContent = 'HẾT GIỜ — ĐÃ NỘP BÀI!';
    } else {
      if (timeoutBanner) timeoutBanner.classList.add('hidden');
      if (headingTitle) headingTitle.textContent = data.examMode === 'practice' ? 'HOÀN THÀNH ÔN LUYỆN!' : 'HOÀN THÀNH BÀI THI!';
    }

    const nameEl = document.getElementById('resStudentName');
    if (nameEl) nameEl.textContent = data.studentName || 'Học sinh';

    const classEl = document.getElementById('resStudentClass');
    if (classEl) classEl.textContent = data.studentClass ? `• Lớp: ${data.studentClass}` : '';

    const examCodeEl = document.getElementById('resExamCode');
    if (examCodeEl) examCodeEl.textContent = `Mã đề: ${data.examCode || '123456'}`;

    const scoreEl = document.getElementById('resScoreDisplay');
    if (scoreEl) scoreEl.textContent = formatScore(data.score);

    const noteEl = document.getElementById('resScoreNote');
    if (noteEl) {
      const converted = data.maxScore && data.maxScore !== 10 ? ` (quy đổi từ ${formatScore(data.rawScore)}/${formatScore(data.maxScore)})` : '';
      noteEl.textContent = `Thang điểm 10${converted}${data.essayPending ? ' — chưa gồm phần tự luận' : ''}`;
    }

    // Tôn trọng thiết lập của giáo viên: có cho xem điểm / đáp án hay không
    const canSeeScore = examData.config?.showScore !== false;
    const canSeeAnswers = examData.config?.showAnswers !== false;
    document.getElementById('resStatsGrid')?.classList.toggle('hidden', !canSeeScore);
    document.getElementById('resHiddenNotice')?.classList.toggle('hidden', canSeeScore);
    document.getElementById('resReviewBtn')?.classList.toggle('hidden', !canSeeAnswers);
    document.getElementById('reviewContainer')?.classList.toggle('hidden', !canSeeAnswers);

    const countEl = document.getElementById('resCorrectCount');
    if (countEl) countEl.textContent = data.correctCount;

    const ratioEl = document.getElementById('resCorrectRatio');
    if (ratioEl) ratioEl.textContent = `${data.correctCount}/${data.totalCount} câu`;

    const wrongCount = data.wrongCount !== undefined ? data.wrongCount : (data.totalCount - data.correctCount);
    const wrongEl = document.getElementById('resWrongCount');
    if (wrongEl) wrongEl.textContent = wrongCount;

    const intEl = document.getElementById('resIntegrity');
    if (intEl) intEl.textContent = `${data.integrity}%`;

    // Cập nhật số đếm trên bộ lọc
    const countAllEl = document.getElementById('filterCountAll');
    if (countAllEl) countAllEl.textContent = data.totalCount;

    const countWrongEl = document.getElementById('filterCountWrong');
    if (countWrongEl) countWrongEl.textContent = wrongCount;

    const countCorrectEl = document.getElementById('filterCountCorrect');
    if (countCorrectEl) countCorrectEl.textContent = data.correctCount;

    // Render danh sách câu hỏi xem lại chi tiết (không đưa đáp án vào trang nếu giáo viên tắt)
    if (canSeeAnswers) {
      renderReviewQuestions();
    } else {
      const listEl = document.getElementById('reviewQuestionsList');
      if (listEl) listEl.innerHTML = '';
      const paper = document.getElementById('examPaperContainer');
      if (paper) paper.innerHTML = '';
    }

    lucide.createIcons();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /**
   * Cuộn xuống vùng chi tiết đáp án & lời giải
   */
  const scrollToReview = () => {
    const el = document.getElementById('reviewContainer');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /**
   * Thiết lập bộ lọc: Tất cả | Chỉ câu sai | Chỉ câu đúng
   */
  const setReviewFilter = (filter) => {
    currentReviewFilter = filter;

    const btnAll = document.getElementById('filterBtnAll');
    const btnWrong = document.getElementById('filterBtnWrong');
    const btnCorrect = document.getElementById('filterBtnCorrect');

    if (btnAll) btnAll.classList.toggle('active', filter === 'all');
    if (btnWrong) btnWrong.classList.toggle('active', filter === 'wrong');
    if (btnCorrect) btnCorrect.classList.toggle('active', filter === 'correct');

    renderReviewQuestions();
  };

  /**
   * Bật/tắt toàn bộ lời giải
   */
  const toggleAllSolutions = () => {
    areAllSolutionsVisible = !areAllSolutionsVisible;
    const boxes = document.querySelectorAll('.review-loigiai-box');
    boxes.forEach(box => {
      box.classList.toggle('hidden', !areAllSolutionsVisible);
    });

    const textEl = document.getElementById('toggleAllSolutionsText');
    if (textEl) {
      textEl.textContent = areAllSolutionsVisible ? 'Ẩn tất cả lời giải' : 'Hiện tất cả lời giải';
    }
  };

  /**
   * Bật/tắt lời giải của một câu riêng biệt
   */
  const toggleQuestionSolution = (qId) => {
    const box = document.getElementById(`solution-box-${qId}`);
    if (box) box.classList.toggle('hidden');
  };

  /**
   * Render danh sách câu hỏi xem lại đáp án chi tiết & lời giải
   */
  const renderReviewQuestions = () => {
    if (!lastSubmissionData || !examData || !examData.questions) return;

    const listEl = document.getElementById('reviewQuestionsList');
    if (!listEl) return;

    const detailsMap = {};
    (lastSubmissionData.details || []).forEach(d => {
      detailsMap[d.questionId] = d;
    });

    const sectionMap = {};
    (examData.sections || []).forEach(s => {
      sectionMap[s.id] = s.title;
    });

    // Lọc theo chế độ: tất cả | chỉ câu sai | chỉ câu đúng
    const filteredQuestions = examData.questions.filter(q => {
      const detail = detailsMap[q.id];
      if (!detail) return currentReviewFilter === 'all';
      if (currentReviewFilter === 'wrong') return detail.isCorrect === false;
      if (currentReviewFilter === 'correct') return detail.isCorrect === true;
      return true;
    });

    if (filteredQuestions.length === 0) {
      let emptyMsg = 'Không có câu hỏi nào trong mục này.';
      if (currentReviewFilter === 'wrong') {
        emptyMsg = '🎉 Tuyệt vời! Bạn không làm sai câu nào!';
      } else if (currentReviewFilter === 'correct') {
        emptyMsg = 'Chưa có câu nào đạt điểm tối đa.';
      }

      listEl.innerHTML = `
        <div class="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          <p class="text-sm font-bold text-slate-500">${emptyMsg}</p>
          <button onclick="ExamRunner.setReviewFilter('all')" class="mt-3 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl transition-colors">
            Xem tất cả câu hỏi
          </button>
        </div>
      `;
      lucide.createIcons();
      return;
    }

    const html = filteredQuestions.map((q, idx) => {
      const detail = detailsMap[q.id] || { isCorrect: null, earnedPoints: 0, maxPoints: q.points || 0 };
      const sectionTitle = sectionMap[q.sectionId] || '';

      // Tag trạng thái: Đúng / Sai / Chưa làm
      let statusBadge = '';
      if (detail.isCorrect === true) {
        statusBadge = `<span class="bg-emerald-100 text-emerald-800 font-black text-xs px-3 py-1 rounded-full border border-emerald-200 flex items-center gap-1 shrink-0">✓ ĐÚNG (+${detail.earnedPoints}đ)</span>`;
      } else if (q.type === 'truefalse' && detail.earnedPoints > 0) {
        statusBadge = `<span class="bg-indigo-100 text-indigo-800 font-black text-xs px-3 py-1 rounded-full border border-indigo-200 flex items-center gap-1 shrink-0">ĐÚNG ${detail.numMatched}/${detail.totalItems} Ý (+${detail.earnedPoints}đ)</span>`;
      } else if (detail.isCorrect === false) {
        const hasAns = detail.studentAnswer !== null && detail.studentAnswer !== undefined && detail.studentAnswer !== '' && (typeof detail.studentAnswer !== 'object' || Object.values(detail.studentAnswer).some(x => x === true || x === false));
        if (hasAns) {
          statusBadge = `<span class="bg-rose-100 text-rose-800 font-black text-xs px-3 py-1 rounded-full border border-rose-200 flex items-center gap-1 shrink-0">✗ SAI (${detail.earnedPoints || 0}đ / ${detail.maxPoints}đ)</span>`;
        } else {
          statusBadge = `<span class="bg-amber-100 text-amber-800 font-black text-xs px-3 py-1 rounded-full border border-amber-200 flex items-center gap-1 shrink-0">⚪ CHƯA LÀM (0đ / ${detail.maxPoints}đ)</span>`;
        }
      } else {
        statusBadge = `<span class="bg-slate-100 text-slate-700 font-black text-xs px-3 py-1 rounded-full border border-slate-200 shrink-0">Tự luận (${detail.maxPoints}đ)</span>`;
      }

      // Hình ảnh đính kèm (nếu có)
      let imageHtml = '';
      if (q.image) {
        let rawPath = String(q.image).trim();
        let src = rawPath;
        const cleanKey = rawPath.replace(/^(?:images|images_deontap)\//, '');
        const imgs = examData.images || {};
        if (imgs[rawPath]) {
          src = imgs[rawPath];
        } else if (imgs[cleanKey]) {
          src = imgs[cleanKey];
        } else if (imgs['images/' + cleanKey]) {
          src = imgs['images/' + cleanKey];
        } else if (imgs['images_deontap/' + cleanKey]) {
          src = imgs['images_deontap/' + cleanKey];
        } else if (typeof Storage !== 'undefined' && Storage.Images?.get(rawPath)) {
          src = Storage.Images.get(rawPath);
        } else if (!src.startsWith('images/') && !src.startsWith('images_deontap/') && !src.startsWith('http') && !src.startsWith('/') && !src.startsWith('data:')) {
          src = `images/${src}`;
        }
        imageHtml = `
          <div class="my-3 flex justify-center">
            <img src="${src}" alt="Hình câu ${q.id}" class="max-h-60 max-w-full rounded-2xl border border-slate-200 shadow-sm object-contain bg-white p-1" onerror="this.style.display='none'">
          </div>
        `;
      }

      // So sánh phương án trả lời theo từng dạng câu
      let comparisonHtml = '';

      if (q.type === 'choice') {
        const options = q.options || [];
        const optionsHtml = options.map(opt => {
          const isStudentPick = (detail.studentAnswer === opt.letter);
          const isCorrectOpt = Boolean(opt.isCorrect);

          let borderBgClass = 'border-slate-200 bg-white text-slate-700';
          let badgeHtml = '';
          let iconHtml = `<span class="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 font-black text-xs flex items-center justify-center shrink-0 border border-slate-200">${opt.letter}</span>`;

          if (isCorrectOpt && isStudentPick) {
            borderBgClass = 'border-emerald-500 bg-emerald-50/80 text-emerald-950 font-bold ring-2 ring-emerald-200';
            badgeHtml = '<span class="ml-auto text-[11px] font-black text-emerald-700 bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded-full flex items-center gap-1">✓ Bạn chọn chính xác</span>';
            iconHtml = `<span class="w-7 h-7 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm">✓</span>`;
          } else if (isCorrectOpt && !isStudentPick) {
            borderBgClass = 'border-emerald-500 bg-emerald-50/80 text-emerald-950 font-bold ring-2 ring-emerald-200';
            badgeHtml = '<span class="ml-auto text-[11px] font-black text-emerald-700 bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded-full flex items-center gap-1">✓ Đáp án đúng</span>';
            iconHtml = `<span class="w-7 h-7 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm">✓</span>`;
          } else if (!isCorrectOpt && isStudentPick) {
            borderBgClass = 'border-rose-500 bg-rose-50/80 text-rose-950 font-bold ring-2 ring-rose-200';
            badgeHtml = '<span class="ml-auto text-[11px] font-black text-rose-700 bg-rose-100 border border-rose-300 px-2.5 py-0.5 rounded-full flex items-center gap-1">✗ Bạn đã chọn câu này</span>';
            iconHtml = `<span class="w-7 h-7 rounded-lg bg-rose-600 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm">✗</span>`;
          }

          return `
            <div class="flex items-center gap-3 p-3 rounded-xl border ${borderBgClass} transition-all">
              ${iconHtml}
              <span class="text-xs sm:text-sm leading-relaxed">${opt.text}</span>
              ${badgeHtml}
            </div>
          `;
        }).join('');

        const gridClass = (options.length <= 4) ? 'grid grid-cols-1 md:grid-cols-2 gap-2.5 my-3' : 'flex flex-col gap-2.5 my-3';
        comparisonHtml = `<div class="${gridClass}">${optionsHtml}</div>`;

      } else if (q.type === 'truefalse') {
        const tfItems = q.tfItems || [];
        const itemsHtml = tfItems.map(item => {
          const itemRes = detail.itemResults ? detail.itemResults[item.letter] : null;
          const studentVal = itemRes ? itemRes.studentValue : null;
          const correctVal = itemRes ? itemRes.correctValue : Boolean(item.isCorrect);
          const isMatch = itemRes ? itemRes.isMatch : false;

          let studentLabel = studentVal === true ? 'Đúng' : (studentVal === false ? 'Sai' : 'Chưa chọn');
          let studentBadgeClass = studentVal === true || studentVal === false
            ? (isMatch ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-rose-100 text-rose-800 border-rose-300')
            : 'bg-slate-100 text-slate-500 border-slate-200';

          let correctLabel = correctVal ? 'Đúng' : 'Sai';

          return `
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border ${isMatch ? 'border-emerald-200 bg-emerald-50/30' : 'border-rose-200 bg-rose-50/30'}">
              <div class="text-xs sm:text-sm text-slate-800 font-semibold flex-1">
                <strong class="font-black text-indigo-700">${item.letter})</strong> ${item.text}
              </div>
              <div class="flex items-center gap-2 text-xs shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                <span class="text-slate-400 font-medium">Bạn chọn:</span>
                <span class="font-bold border px-2 py-0.5 rounded-md ${studentBadgeClass}">${studentLabel}</span>
                <span class="text-slate-300">•</span>
                <span class="font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-md">Đáp án: ${correctLabel}</span>
                ${isMatch ? '<span class="text-emerald-600 font-black text-sm">✓</span>' : '<span class="text-rose-600 font-black text-sm">✗</span>'}
              </div>
            </div>
          `;
        }).join('');

        comparisonHtml = `<div class="flex flex-col gap-2 my-3">${itemsHtml}</div>`;

      } else if (q.type === 'shortanswer') {
        const studentAns = escapeHtml(String(detail.studentAnswer || '').trim());
        const correctAns = escapeHtml(String(detail.correctAnswer || q.shortAnswer || '').trim());
        const isCorrect = detail.isCorrect;

        let displayCorrect = correctAns;
        if (displayCorrect && !displayCorrect.startsWith('$') && (/(\\[a-zA-Z]+|[\\^_{}]|m\^2|cm\^2|\/)/.test(displayCorrect))) {
          displayCorrect = `$${displayCorrect}$`;
        }

        let displayStudent = studentAns;
        if (displayStudent) {
          const unitM = String(correctAns).match(/(?:\\text\s*\{\s*)?(m\^2|cm\^2|cm|m)\b(?:\s*\})?/i);
          if (unitM && /^\d+(\.\d+)?$/.test(displayStudent.trim())) {
            let u = unitM[1];
            if (u.toLowerCase() === 'm^2') u = 'm²';
            if (u.toLowerCase() === 'cm^2') u = 'cm²';
            displayStudent = `$${displayStudent.trim()}\\text{ ${u}}$`;
          } else if (!displayStudent.startsWith('$') && (/(\\[a-zA-Z]+|[\\^_{}]|m\^2|cm\^2|\/)/.test(displayStudent))) {
            displayStudent = `$${displayStudent}$`;
          }
        }

        comparisonHtml = `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 my-3">
            <div class="p-4 rounded-2xl border ${isCorrect ? 'border-emerald-300 bg-emerald-50/70' : 'border-rose-300 bg-rose-50/70'}">
              <span class="text-[11px] font-black uppercase tracking-wider ${isCorrect ? 'text-emerald-700' : 'text-rose-700'} block mb-1">
                ${isCorrect ? '✓ Câu trả lời của bạn (Chính xác)' : '✗ Câu trả lời của bạn'}
              </span>
              <div class="text-lg font-black font-mono ${isCorrect ? 'text-emerald-900' : 'text-rose-900'}">
                ${displayStudent ? displayStudent : '<span class="text-slate-400 italic font-normal text-sm">(Chưa điền đáp án)</span>'}
              </div>
            </div>
            <div class="p-4 rounded-2xl border border-emerald-300 bg-emerald-50/70">
              <span class="text-[11px] font-black uppercase tracking-wider text-emerald-700 block mb-1">
                ✓ Đáp án chính xác
              </span>
              <div class="text-lg font-black font-mono text-emerald-900">
                ${displayCorrect}
              </div>
            </div>
          </div>
        `;
      }

      if (q.type === 'essay') {
        const answers = detail.studentAnswer && typeof detail.studentAnswer === 'object' ? detail.studentAnswer : {};
        const parts = q.essayParts?.length ? q.essayParts : [{ letter: 'a', text: '' }];
        comparisonHtml = `<div class="flex flex-col gap-3 my-3">${parts.map(part => `
          <div class="p-4 rounded-2xl border border-slate-200 bg-slate-50">
            ${part.text ? `<div class="text-sm font-semibold mb-2"><strong>${part.letter})</strong> ${part.text}</div>` : ''}
            <span class="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1">Bài làm của bạn</span>
            <div class="review-essay-answer text-sm" style="white-space: pre-wrap">${answers[part.letter] ? escapeHtml(answers[part.letter]) : '<em>(Chưa làm)</em>'}</div>
          </div>`).join('')}</div>`;
      }

      // Khung lời giải chi tiết
      const solutionContent = q.solution || '';
      const solutionHtml = solutionContent ? `
        <div class="mt-4 pt-4 border-t border-slate-100">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-black text-amber-800 flex items-center gap-1.5 uppercase tracking-wider">
              <span class="text-base">💡</span> Lời giải chi tiết:
            </span>
            <button onclick="ExamRunner.toggleQuestionSolution('${q.id}')"
              class="text-[11px] font-bold text-amber-700 hover:text-amber-900 bg-amber-100/70 hover:bg-amber-100 px-2.5 py-1 rounded-lg transition-colors">
              Ẩn/Hiện lời giải
            </button>
          </div>
          <div id="solution-box-${q.id}" class="review-loigiai-box p-4 rounded-2xl bg-[#FFFDF5] border border-amber-200/90 shadow-sm text-slate-800 text-sm leading-relaxed loigiai-body ${areAllSolutionsVisible ? '' : 'hidden'}">
            ${solutionContent}
          </div>
        </div>
      ` : `
        <div class="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-400 italic">
          💡 Câu hỏi này chưa có phần giải thích bằng lời giải.
        </div>
      `;

      return `
        <div class="review-card ${detail.isCorrect === true ? 'is-correct' : (detail.isCorrect === false ? 'is-wrong' : '')}" id="review-q-${q.id}">
          <div class="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div class="flex items-center gap-2 min-w-0">
              <span class="px-3 py-1 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-xs shrink-0 shadow-sm">
                Câu ${q.displayNumber || q.id}
              </span>
              <span class="text-xs font-bold text-slate-400 truncate">${sectionTitle}</span>
            </div>
            ${statusBadge}
          </div>

          <div class="my-3 text-sm text-slate-800 font-medium leading-relaxed">
            ${q.content}
          </div>

          ${imageHtml}

          ${comparisonHtml}

          ${solutionHtml}
        </div>
      `;
    }).join('');

    listEl.innerHTML = new TexRenderer().resolveInlineImages(html, { images: examData.images || {}, imageBasePath: 'images' });

    // Render toán KaTeX trong toàn bộ khu vực xem lại bài làm
    KatexRenderer.renderAll(listEl);
    lucide.createIcons();
  };

  return {
    init,
    setExamMode,
    startExamFromEntry,
    clearStudentEntryForm,
    changeStudentInfo,
    exitExam,
    startNewStudent,
    scrollToQuestion,
    toggleMobilePalette,
    submitExam,
    scrollToReview,
    redoWrong,
    setReviewFilter,
    toggleAllSolutions,
    toggleQuestionSolution,
  };
})();

if (typeof window !== 'undefined') {
  window.ExamRunner = ExamRunner;
}
