/**
 * tikz-render.js — Vẽ hình TikZ thành ảnh PNG ngay trong Studio của giáo viên
 *
 * Dùng TikZJax (TeX chạy trong trình duyệt). Chỉ máy giáo viên phải tải bộ vẽ (khoảng 7 MB, một lần);
 * học sinh nhận ảnh đã vẽ sẵn.
 */
const TikzRenderer = (() => {
    const BASE = window.TIKZJAX_BASE || 'https://cdn.jsdelivr.net/npm/@drgrice1/tikzjax@1.0.0-beta24/dist/';
    const TIMEOUT = 60000;
    const LIBRARIES = ['calc', 'angles', 'quotes', 'intersections', 'arrows.meta', 'patterns', 'positioning',
        'shapes.geometric', 'decorations.pathreplacing', 'decorations.markings', 'through', 'backgrounds'];
    const SCALE = 3; // PNG nét gấp 3 để phóng to khi chiếu

    let loading = null;
    let queue = Promise.resolve();
    const fontCache = {};

    const load = () => {
        if (!loading) {
            loading = new Promise((resolve, reject) => {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = `${BASE}fonts.css`;
                document.head.appendChild(css);
                const js = document.createElement('script');
                js.src = `${BASE}tikzjax.js`;
                js.onload = () => {
                    // TikZJax chỉ bắt đầu theo dõi sau khi trang tải xong
                    if (document.readyState === 'complete') resolve();
                    else window.addEventListener('load', () => resolve(), { once: true });
                };
                js.onerror = () => { loading = null; reject(new Error('Không tải được bộ vẽ TikZ. Kiểm tra mạng.')); };
                document.head.appendChild(js);
            });
        }
        return loading;
    };

    // ------------------------------------------------------------
    // Chữ tiếng Việt: TikZJax chỉ có font TeX gốc, nên ghép dấu bằng hộp
    // ------------------------------------------------------------
    const VIETNAMESE_MACROS = String.raw`
\makeatletter
\newbox\vn@b
\def\vnT#1#2{\leavevmode\begingroup\setbox\vn@b\hbox{#2}\rlap{\hbox to\wd\vn@b{\hss\raise\dimexpr\ht\vn@b-1ex\relax\hbox{\char#1}\hss}}\box\vn@b\endgroup}
\def\vnK#1{\leavevmode\begingroup\setbox\vn@b\hbox{#1}\rlap{\hbox to\wd\vn@b{\hss\raise\dimexpr\ht\vn@b-.25ex\relax\hbox{\fontsize{6}{6}\selectfont\char39}\hss}}\box\vn@b\endgroup}
\def\vnD#1{\leavevmode\begingroup\setbox\vn@b\hbox{#1}\rlap{\hbox to\wd\vn@b{\hss\lower.6ex\hbox{.}\hss}}\box\vn@b\endgroup}
\def\vnH#1{\leavevmode\begingroup\setbox\vn@b\hbox{#1}\hbox{\copy\vn@b\rlap{\kern-.1em\raise\dimexpr\ht\vn@b-1.45ex\relax\hbox{\char39}}\kern.07em}\endgroup}
\def\vndd{\leavevmode\hbox{\rlap{\kern.17em\raise.3ex\hbox{\char22}}d}}
\def\vnDD{\leavevmode\hbox{\rlap{\kern-.04em\lower.42ex\hbox{\char22}}D}}
\makeatother
`;
    const ACCENTS = { '\u0300': 18, '\u0301': 19, '\u0303': 126, '\u0302': 94, '\u0306': 21 };

    const vietnamese = (code) => code.normalize('NFC').replace(/[^\x00-\x7f]/g, (ch) => {
        if (ch === 'đ') return '{\\vndd}';
        if (ch === 'Đ') return '{\\vnDD}';
        const [base, ...marks] = [...ch.normalize('NFD')];
        if (!/[a-z]/i.test(base) || !marks.length) return ch;
        const above = marks.some(m => m !== '\u0323' && m !== '\u031b');
        let out = base === 'i' && above ? '\\char16 ' : base;
        // Móc và mũ trước, dấu thanh sau, dấu nặng cuối cùng
        const order = ['\u031b', '\u0302', '\u0306', '\u0300', '\u0301', '\u0303', '\u0309', '\u0323'];
        for (const m of marks.sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
            if (m === '\u031b') out = `\\vnH{${out}}`;
            else if (m === '\u0309') out = `\\vnK{${out}}`;
            else if (m === '\u0323') out = `\\vnD{${out}}`;
            else if (ACCENTS[m]) out = `\\vnT{${ACCENTS[m]}}{${out}}`;
        }
        return `{${out}}`;
    });

    const fontData = async (name) => {
        if (!fontCache[name]) {
            const res = await fetch(`${BASE}fonts/${name}.woff2`);
            if (!res.ok) return '';
            const blob = await res.blob();
            fontCache[name] = await new Promise(r => {
                const fr = new FileReader();
                fr.onload = () => r(fr.result);
                fr.readAsDataURL(blob);
            });
        }
        return fontCache[name];
    };

    /** SVG của TikZJax dùng font riêng nên phải nhúng font trước khi đổi ra ảnh */
    const toPng = async (svg) => {
        const box = svg.viewBox.baseVal;
        const width = box.width * 4 / 3, height = box.height * 4 / 3; // pt -> px
        const copy = svg.cloneNode(true);
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copy.setAttribute('width', width * SCALE);
        copy.setAttribute('height', height * SCALE);
        copy.style.color = '#000';
        const names = new Set([...copy.querySelectorAll('[font-family]')].map(e => e.getAttribute('font-family')));
        let css = '';
        for (const name of names) {
            const data = await fontData(name);
            if (data) css += `@font-face{font-family:${name};src:url(${data}) format('woff2')}`;
        }
        const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        style.textContent = css;
        copy.insertBefore(style, copy.firstChild);

        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        const pad = 4 * SCALE;
        canvas.width = Math.ceil(width * SCALE) + 2 * pad;
        canvas.height = Math.ceil(height * SCALE) + 2 * pad;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, pad, pad);
        return canvas.toDataURL('image/png');
    };

    const draw = async (code, preamble) => {
        await load();
        const libs = new Set(LIBRARIES);
        for (const m of preamble.matchAll(/\\usetikzlibrary\s*\{([^}]*)\}/g)) m[1].split(',').forEach(l => l.trim() && libs.add(l.trim()));
        const packages = { amsmath: '', amssymb: '' };
        if (/\\begin\{axis\}/.test(code)) packages.pgfplots = '';
        if (/\\tdplot/.test(code)) packages['tikz-3dplot'] = '';

        const host = document.createElement('div');
        host.style.cssText = 'position:absolute;left:-9999px;top:0';
        try {
            const svg = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Vẽ quá lâu')), TIMEOUT);
                host.addEventListener('tikzjax-load-finished', (e) => { clearTimeout(timer); resolve(e.target); });
                const script = document.createElement('script');
                script.type = 'text/tikz';
                script.dataset.texPackages = JSON.stringify(packages);
                script.dataset.tikzLibraries = [...libs].join(',');
                script.dataset.addToPreamble = (/[^\x00-\x7f]/.test(code) ? VIETNAMESE_MACROS : '') + preamble.replace(/\\usetikzlibrary\s*\{[^}]*\}/g, '');
                script.dataset.disableCache = 'true';
                script.textContent = vietnamese(code);
                // Gắn script trước rồi mới đưa cả khối vào trang, nếu không TikZJax sẽ vẽ hai lần
                host.appendChild(script);
                document.body.appendChild(host);
                new MutationObserver(() => {
                    const img = host.querySelector('img');
                    if (img) { clearTimeout(timer); reject(new Error('Mã TikZ có lỗi')); }
                }).observe(host, { childList: true, subtree: true });
            });
            return await toPng(svg);
        } finally {
            host.remove();
        }
    };

    return {
        /**
         * @param {string} code - \begin{tikzpicture}...\end{tikzpicture}
         * @param {string} preamble - \usetikzlibrary, \tikzset, \newcommand... lấy từ đề
         * @returns {Promise<string>} ảnh PNG dạng data URL
         */
        render: (code, preamble = '') => {
            const job = queue.then(() => draw(code, preamble));
            queue = job.catch(() => {});
            return job;
        }
    };
})();

window.TikzRenderer = TikzRenderer;
