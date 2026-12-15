/**
 * latex-export.js — Xuất đề thành tài liệu LaTeX đầy đủ, biên dịch được ngay
 * (TeXstudio, TeXworks, Overleaf; pdfLaTeX hoặc XeLaTeX)
 *
 * Không cần gói ex_test: các lệnh ex, bt, \choice, \choiceTF, \shortans, \loigiai, \immini...
 * được định nghĩa sẵn trong phần khai báo.
 */
const LatexExport = (() => {
    const PREAMBLE = String.raw`\documentclass[12pt,a4paper]{article}
% ====================================================================
% Biên dịch bằng pdfLaTeX hoặc XeLaTeX.
% In bản CÓ đáp án và lời giải: \hiendapantrue. Bản cho học sinh: \hiendapanfalse
% ====================================================================
\newif\ifhiendapan
\hiendapan@@MODE@@

\usepackage{iftex}
\ifPDFTeX
  \usepackage[utf8]{vietnam}
\else
  \usepackage{fontspec}
\fi
\usepackage[margin=2cm]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{xcolor}
\usepackage{array,multirow,multicol}
\usepackage[shortlabels]{enumitem}
\usepackage{xstring}
\usepackage{tikz}
\usetikzlibrary{calc,angles,quotes,intersections,arrows.meta,patterns,positioning,through,backgrounds,shapes.geometric,decorations.pathreplacing,decorations.markings}
@@EXTRA@@
\setlength{\parindent}{0pt}
\setlength{\parskip}{3pt}

\makeatletter
% ---------- Câu hỏi ----------
\newcounter{ex}
\newcounter{bt}
\newenvironment{ex}[1][]{\par\medskip\refstepcounter{ex}\textbf{Câu \theex.} \ignorespaces}{\par}
\newenvironment{bt}[1][]{\par\medskip\refstepcounter{bt}\textbf{Bài \thebt.} \ignorespaces}{\par}

% ---------- Phương án: tự xếp 4, 2 hoặc 1 cột theo độ dài ----------
\newif\ifde@dung
\newcount\de@n
\newcount\de@i
\newdimen\de@max
\newcommand{\True}{}
\def\de@chuan#1{\global\de@dungfalse\def\True{\global\de@dungtrue\ignorespaces}#1}
\newcommand{\choice}[1][]{\par\de@n=0 \de@max=0pt \de@next}
\def\de@next{\@ifnextchar\bgroup{\de@lay}{\de@xep}}
\long\def\de@lay#1{\advance\de@n 1
  \expandafter\long\expandafter\def\csname de@pa\the\de@n\endcsname{#1}%
  \setbox0\hbox{\let\par\relax\de@chuan{#1}}\ifdim\wd0>\de@max\de@max=\wd0\fi\de@next}
\def\de@xep{%
  \advance\de@max 2.4em
  \ifdim\de@max<.245\linewidth \def\de@rong{.245\linewidth}\else
  \ifdim\de@max<.495\linewidth \def\de@rong{.495\linewidth}\else \def\de@rong{\linewidth}\fi\fi
  \de@i=0 {\raggedright\parskip=0pt\noindent
  \loop\ifnum\de@i<\de@n \advance\de@i 1 \de@mot\repeat\par}}
\def\de@mot{\begin{minipage}[t]{\de@rong}\raggedright
  \setbox0\hbox{\let\par\relax\de@chuan{\csname de@pa\the\de@i\endcsname}}%
  \ifhiendapan\ifde@dung\textcolor{red}{\underline{\textbf{\@Alph\de@i.}}}\else\textbf{\@Alph\de@i.}\fi\else\textbf{\@Alph\de@i.}\fi
  \ \de@chuan{\csname de@pa\the\de@i\endcsname}\strut\end{minipage}\allowbreak\ignorespaces}

% ---------- Đúng / Sai ----------
\newcommand{\choiceTF}[1][]{\par\de@n=0 \de@nextTF}
\def\de@nextTF{\@ifnextchar\bgroup{\de@motTF}{\par}}
\long\def\de@motTF#1{\par\advance\de@n 1
  \setbox0\hbox{\let\par\relax\de@chuan{#1}}%
  \noindent\hangindent1.6em\textbf{\@alph\de@n)} \de@chuan{#1}%
  \ifhiendapan\ \textcolor{red}{\textbf{\ifde@dung(Đ)\else(S)\fi}}\fi\par\de@nextTF}

% ---------- Trả lời ngắn (đáp án có thể viết kèm hoặc không kèm $...$) ----------
\newcommand{\shortans}[2][]{\par\textbf{Đáp án:} \ifhiendapan\textcolor{red}{\de@dapan{#2}}\else\makebox[4cm]{\dotfill}\fi\par}
% Có sẵn $...$ thì giữ nguyên; có ^ hoặc lệnh \... thì đặt trong công thức; còn lại là chữ thường
\edef\de@dola{\string$}
\edef\de@mu{\string^}
\newcommand{\de@dapan}[1]{\begingroup\edef\de@s{\detokenize{#1}}%
  \IfSubStr{\de@s}{\de@dola}{#1}{\IfSubStr{\de@s}{\de@mu}{\ensuremath{#1}}{\IfSubStr{\de@s}{\@backslashchar}{\ensuremath{#1}}{#1}}}\endgroup}

% ---------- Lời giải: dùng được cả \loigiai{...} và \begin{loigiai}...\end{loigiai} ----------
\def\de@tenloigiai{loigiai}
\def\loigiai{\ifx\@currenvir\de@tenloigiai\expandafter\de@mtloigiai\else\expandafter\de@loigiai\fi}
\newcommand{\de@loigiai}[1]{\ifhiendapan\par\textbf{\textit{Lời giải.}} #1\par\fi}
\def\de@mtloigiai{\collect@body\de@loigiai}
\let\endloigiai\relax

% ---------- Các lệnh hay dùng khác ----------
\newcommand{\immini}[3][]{\par\noindent\begin{minipage}[t]{.64\linewidth}#2\end{minipage}\hfill
  \begin{minipage}[t]{.33\linewidth}\vspace{0pt}\centering #3\end{minipage}\par}
\let\imminiL\immini
\newenvironment{itemchoice}{\begin{itemize}[leftmargin=1.5em]}{\end{itemize}}
\newcommand{\heva}[1]{\left\{\begin{aligned}#1\end{aligned}\right.}
\newcommand{\hoac}[1]{\left[\begin{aligned}#1\end{aligned}\right.}
\providecommand{\vv}[1]{\overrightarrow{#1}}
\providecommand{\wideparen}[1]{\overset{\frown}{#1}}
\providecommand{\R}{\mathbb{R}}
\providecommand{\N}{\mathbb{N}}
\providecommand{\Z}{\mathbb{Z}}
\providecommand{\Q}{\mathbb{Q}}
\providecommand{\dvdots}{\mathrel{\vdots}}
\providecommand{\degree}{^\circ}
\makeatother

\begin{document}
`;

    /** Tài liệu đã có \documentclass thì giữ nguyên, chỉ phần thân đề mới được bọc khai báo */
    const build = (tex, { showAnswers = false } = {}) => {
        const body = String(tex || '').replace(/\r\n?/g, '\n').trim();
        if (/^[^%\n]*\\documentclass/m.test(body)) return `${body}\n`;
        const extra = [];
        if (/\\tkzTab/.test(body)) extra.push('\\usepackage{tkz-tab}');
        if (/\\tkz(?!Tab)[A-Z]/.test(body)) extra.push('\\usepackage{tkz-euclide}');
        if (/\\begin\{axis\}/.test(body)) extra.push('\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.16}');
        if (/\\tdplot/.test(body)) extra.push('\\usepackage{tikz-3dplot}');
        return PREAMBLE.replace('@@MODE@@', showAnswers ? 'true' : 'false').replace('@@EXTRA@@\n', extra.map(l => `${l}\n`).join(''))
            + `${body}\n\\end{document}\n`;
    };

    // ------------------------------------------------------------
    // Ảnh: LaTeX đòi phần đuôi file khớp với nội dung (PNG, JPG)
    // ------------------------------------------------------------
    const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(blob);
    });

    const convert = async (dataUrl, mime) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL(mime, 0.92);
    };

    const toBytes = (dataUrl) => Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));

    /**
     * Gom file .tex và các hình được dùng
     * @param {Function} findImage - (đường dẫn trong đề) => data URL hoặc địa chỉ ảnh, null nếu không có
     * @returns {Promise<{tex: string, files: Object, missing: string[]}>}
     */
    const collect = async (tex, findImage, options) => {
        let out = build(tex, options);
        const files = {}, missing = [];
        const visible = out.replace(/(^|[^\\])%.*$/gm, '$1');
        const paths = [...new Set([...visible.matchAll(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)].map(m => m[1].trim()))];
        for (const path of paths) {
            try {
                let src = findImage(path);
                if (!src) throw new Error('missing');
                if (!src.startsWith('data:')) {
                    const res = await fetch(src);
                    const blob = await res.blob();
                    if (!res.ok || !blob.type.startsWith('image/')) throw new Error('missing');
                    src = await readAsDataUrl(blob);
                }
                const ext = (path.match(/\.(\w+)$/)?.[1] || '').toLowerCase();
                const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
                if (!src.startsWith(`data:${mime}`)) src = await convert(src, mime);
                let name = path;
                if (!['png', 'jpg', 'jpeg'].includes(ext)) {
                    name = `${path.replace(/\.\w+$/, '')}.png`;
                    out = out.split(`{${path}}`).join(`{${name}}`);
                }
                files[name] = toBytes(src);
            } catch (_) {
                missing.push(path);
            }
        }
        return { tex: out, files, missing };
    };

    // ------------------------------------------------------------
    // Đóng gói .zip (không nén)
    // ------------------------------------------------------------
    const CRC = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc32 = (bytes) => {
        let c = 0xFFFFFFFF;
        for (const b of bytes) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    };

    const zip = (files) => {
        const parts = [], central = [];
        let offset = 0;
        const now = new Date();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        for (const [name, data] of Object.entries(files)) {
            const nameBytes = new TextEncoder().encode(name);
            const common = new DataView(new ArrayBuffer(26));
            common.setUint16(0, 20, true);
            common.setUint16(2, 0x0800, true); // tên file UTF-8
            common.setUint16(6, time, true);
            common.setUint16(8, date, true);
            common.setUint32(10, crc32(data), true);
            common.setUint32(14, data.length, true);
            common.setUint32(18, data.length, true);
            common.setUint16(22, nameBytes.length, true);
            parts.push(Uint8Array.of(0x50, 0x4B, 3, 4), new Uint8Array(common.buffer), nameBytes, data);
            const tail = new DataView(new ArrayBuffer(14));
            tail.setUint32(10, offset, true);
            central.push(Uint8Array.of(0x50, 0x4B, 1, 2, 20, 0), new Uint8Array(common.buffer), new Uint8Array(tail.buffer), nameBytes);
            offset += 30 + nameBytes.length + data.length;
        }
        const size = central.reduce((n, p) => n + p.length, 0);
        const count = Object.keys(files).length;
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054B50, true);
        end.setUint16(8, count, true);
        end.setUint16(10, count, true);
        end.setUint32(12, size, true);
        end.setUint32(16, offset, true);
        return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
    };

    const download = (blob, name) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };

    /** Tải về: có hình thì .zip (giải nén rồi biên dịch, hoặc tải thẳng lên Overleaf), không hình thì .tex */
    const save = async (tex, findImage, { name = 'de-thi', showAnswers = false } = {}) => {
        const result = await collect(tex, findImage, { showAnswers });
        const texBytes = new TextEncoder().encode(result.tex);
        if (Object.keys(result.files).length) download(zip({ [`${name}.tex`]: texBytes, ...result.files }), `${name}.zip`);
        else download(new Blob([texBytes], { type: 'application/x-tex' }), `${name}.tex`);
        return result;
    };

    return { build, collect, zip, save };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { LatexExport };
if (typeof window !== 'undefined') window.LatexExport = LatexExport;
