import {clamp01, easeOut} from './plan';

export const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

export const PALETTES = {
    dark: {
        background: '#10152a',
        backgroundEdge: '#1b2140',
        text: '#ffffff',
        muted: 'rgba(255, 255, 255, 0.62)',
        faint: 'rgba(255, 255, 255, 0.14)',
        accent: '#ff6a2b',
        card: 'rgba(12, 16, 32, 0.94)',
        stageBorder: 'rgba(255, 255, 255, 0)'
    },
    light: {
        background: '#eef0f6',
        backgroundEdge: '#ffffff',
        text: '#1d2033',
        muted: 'rgba(29, 32, 51, 0.6)',
        faint: 'rgba(29, 32, 51, 0.12)',
        accent: '#ff6a2b',
        card: 'rgba(246, 247, 251, 0.96)',
        stageBorder: 'rgba(29, 32, 51, 0.12)'
    }
};
export const COLORS = PALETTES.dark;

export const DEFAULT_SETTINGS = {
    show: 'both',
    intro: true,
    chip: true,
    strip: true,
    look: 'dark'
};

const SIZES = {
    vertical: {
        width: 1080,
        height: 1920,
        margin: 60,
        top: 56,
        headerH: 128,
        titleSize: 52,
        scale: 1,
        gap: 20,
        chipH: 56,
        stripH: 56,
        footerH: 60,
        bottom: 36,
        sideW: 0
    },
    landscape: {
        width: 1920,
        height: 1080,
        margin: 60,
        top: 36,
        headerH: 100,
        titleSize: 44,
        scale: 0.85,
        gap: 20,
        chipH: 48,
        stripH: 44,
        footerH: 52,
        bottom: 20,
        sideW: 640
    }
};

/**
 * Where everything sits in a frame, for a shape and a person's settings.
 * @param {string} shape 'vertical' or 'landscape'
 * @param {object} [settings] DEFAULT_SETTINGS overrides, plus header: false to drop the title block
 * @returns {object} layout
 */
export const makeLayout = (shape, settings = {}) => {
    const z = SIZES[shape] || SIZES.vertical;
    const st = Object.assign({}, DEFAULT_SETTINGS, settings);
    const x = z.margin;
    const w = z.width - (z.margin * 2);
    const layout = {
        shape,
        width: z.width,
        height: z.height,
        titleSize: z.titleSize,
        scale: z.scale,
        palette: PALETTES[st.look] || PALETTES.dark,
        header: null,
        stage: null,
        chip: null,
        code: null,
        strip: null,
        footer: {x, y: z.height - z.bottom - z.footerH, w, h: z.footerH}
    };
    let top = z.top;
    if (st.header !== false) {
        layout.header = {x, y: top, w, h: z.headerH};
        top += z.headerH + z.gap;
    }
    let bottom = layout.footer.y - z.gap;
    if (st.strip) {
        layout.strip = {x, y: bottom - z.stripH, w, h: z.stripH};
        bottom = layout.strip.y - z.gap;
    }
    const area = {x, y: top, w, h: bottom - top};
    const chipRoom = st.chip ? z.chipH + z.gap : 0;
    if (st.show === 'stage') {
        const avail = area.h - chipRoom;
        const sw = Math.min(area.w, avail * 4 / 3);
        const sh = sw * 0.75;
        const sy = area.y + ((avail - sh) / 2);
        layout.stage = {x: area.x + ((area.w - sw) / 2), y: sy, w: sw, h: sh};
        if (st.chip) layout.chip = {x: layout.stage.x, y: sy + sh + z.gap, w: sw, h: z.chipH};
    } else if (st.show === 'code') {
        let y = area.y;
        if (st.chip) {
            layout.chip = {x, y, w, h: z.chipH};
            y += chipRoom;
        }
        layout.code = {x, y, w, h: area.y + area.h - y};
    } else if (z.sideW) {
        const sx = x + w - z.sideW;
        layout.stage = {x: sx, y: area.y, w: z.sideW, h: z.sideW * 0.75};
        if (st.chip) layout.chip = {x: sx, y: area.y + layout.stage.h + z.gap, w: z.sideW, h: z.chipH};
        layout.code = {x, y: area.y, w: w - z.sideW - 40, h: area.h};
    } else {
        layout.stage = {x, y: area.y, w, h: w * 0.75};
        let y = area.y + layout.stage.h + z.gap;
        if (st.chip) {
            layout.chip = {x, y, w, h: z.chipH};
            y += chipRoom;
        }
        layout.code = {x, y, w, h: area.y + area.h - y};
    }
    return layout;
};

export const LAYOUTS = {
    vertical: makeLayout('vertical'),
    landscape: makeLayout('landscape')
};

export const roundRect = (ctx, x, y, w, h, r) => {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
};

/**
 * Shorten text with an ellipsis until it fits.
 * @param {CanvasRenderingContext2D} ctx context, with the font set
 * @param {string} text text
 * @param {number} maxWidth width it must fit
 * @returns {string} the text, maybe shortened
 */
export const fitText = (ctx, text, maxWidth) => {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
    return `${s}…`;
};

export const drawBackground = (ctx, layout) => {
    const P = layout.palette;
    const g = ctx.createLinearGradient(0, 0, layout.width * 0.3, layout.height);
    g.addColorStop(0, P.backgroundEdge);
    g.addColorStop(1, P.background);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, layout.width, layout.height);
};

/**
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} layout a LAYOUTS entry
 * @param {object} info {title, subtitle, when}
 */
export const drawHeader = (ctx, layout, {title, subtitle, when}) => {
    const r = layout.header;
    if (!r) return;
    const P = layout.palette;
    const s = layout.scale;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = P.muted;
    ctx.font = `600 ${Math.round(26 * s)}px ${FONT}`;
    const whenWidth = when ? ctx.measureText(when).width + 24 : 0;
    ctx.fillStyle = P.text;
    ctx.font = `700 ${layout.titleSize}px ${FONT}`;
    ctx.fillText(fitText(ctx, title, r.w - whenWidth), r.x, r.y + layout.titleSize);
    ctx.fillStyle = P.muted;
    ctx.font = `500 ${Math.round(28 * s)}px ${FONT}`;
    ctx.fillText(fitText(ctx, subtitle, r.w), r.x, r.y + layout.titleSize + Math.round(46 * s));
    if (when) {
        ctx.textAlign = 'right';
        ctx.font = `600 ${Math.round(26 * s)}px ${FONT}`;
        ctx.fillText(when, r.x + r.w, r.y + layout.titleSize);
        ctx.textAlign = 'left';
    }
};

/**
 * The timeline strip: one tick per moment in its author's colour, a filled track behind the playhead.
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} layout a LAYOUTS entry
 * @param {string[]} colors each shown moment's colour
 * @param {number} progress 0..1
 */
export const drawStrip = (ctx, layout, colors, progress) => {
    const r = layout.strip;
    if (!r) return;
    const P = layout.palette;
    const trackY = r.y + (r.h / 2);
    ctx.fillStyle = P.faint;
    roundRect(ctx, r.x, trackY - 4, r.w, 8, 4);
    ctx.fill();
    ctx.fillStyle = P.accent;
    roundRect(ctx, r.x, trackY - 4, Math.max(8, r.w * progress), 8, 4);
    ctx.fill();
    const n = colors.length;
    const tickH = r.h * 0.42;
    for (let i = 0; i < n; i++) {
        const x = r.x + (n === 1 ? r.w : (r.w * i / (n - 1)));
        const past = n === 1 ? progress >= 1 : (i / (n - 1)) <= progress;
        ctx.globalAlpha = past ? 0.95 : 0.28;
        ctx.fillStyle = colors[i];
        ctx.fillRect(x - 1.5, r.y, 3, tickH * 0.6);
    }
    ctx.globalAlpha = 1;
    const hx = r.x + (r.w * progress);
    ctx.fillStyle = P.text;
    ctx.beginPath();
    ctx.arc(hx, trackY, 11 * layout.scale, 0, Math.PI * 2);
    ctx.fill();
};

const drawLogo = (ctx, logo, x, y, size) => {
    if (logo && logo.width) ctx.drawImage(logo, x, y, size, size);
};

export const drawFooter = (ctx, layout, {logo, madeWith, site}) => {
    const r = layout.footer;
    const P = layout.palette;
    const s = layout.scale;
    const size = Math.round(44 * s);
    const cy = r.y + (r.h / 2);
    drawLogo(ctx, logo, r.x, cy - (size / 2), size);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = P.text;
    ctx.font = `700 ${Math.round(30 * s)}px ${FONT}`;
    ctx.fillText(madeWith, logo && logo.width ? r.x + size + 14 : r.x, cy);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.muted;
    ctx.font = `600 ${Math.round(28 * s)}px ${FONT}`;
    ctx.fillText(site, r.x + r.w, cy);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
};

/**
 * The small label under the stage (or above the code): who is editing what.
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} layout layout, whose chip rect is used
 * @param {object} chip {color, text}
 */
export const drawChip = (ctx, layout, {color, text}) => {
    const rect = layout.chip;
    if (!rect) return;
    const scale = layout.scale;
    const cy = rect.y + (rect.h / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(rect.x + (12 * scale), cy, 10 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = layout.palette.text;
    ctx.font = `600 ${Math.round(30 * scale)}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, text, rect.w - (36 * scale)), rect.x + (34 * scale), cy);
    ctx.textBaseline = 'alphabetic';
};

const centered = (ctx, text, x, y, maxWidth) => {
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, text, maxWidth), x, y);
    ctx.textAlign = 'left';
};

/**
 * A full-frame card over everything: the title card at the start (fading out) and the end card (fading in).
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} layout a LAYOUTS entry
 * @param {number} alpha how opaque
 * @param {object} lines {logo, big, small, smaller}
 */
export const drawCard = (ctx, layout, alpha, {logo, big, small, smaller}) => {
    if (alpha <= 0) return;
    const {width, height} = layout;
    const P = layout.palette;
    const s = layout.scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = P.card;
    ctx.fillRect(0, 0, width, height);
    const rise = (1 - easeOut(clamp01(alpha))) * 30;
    const logoSize = Math.round(150 * s);
    const cy = (height / 2) + rise;
    drawLogo(ctx, logo, (width - logoSize) / 2, cy - logoSize - (70 * s), logoSize);
    ctx.fillStyle = P.text;
    ctx.font = `800 ${Math.round(68 * s)}px ${FONT}`;
    centered(ctx, big, width / 2, cy + (20 * s), width * 0.86);
    if (small) {
        ctx.fillStyle = P.muted;
        ctx.font = `600 ${Math.round(36 * s)}px ${FONT}`;
        centered(ctx, small, width / 2, cy + (84 * s), width * 0.86);
    }
    if (smaller) {
        ctx.fillStyle = P.accent;
        ctx.font = `700 ${Math.round(30 * s)}px ${FONT}`;
        centered(ctx, smaller, width / 2, cy + (140 * s), width * 0.86);
    }
    ctx.restore();
};

/**
 * How opaque the title card is during the intro (holds, then fades).
 * @param {number} phaseP 0..1 through the intro
 * @returns {number} alpha
 */
export const introAlpha = phaseP => (phaseP < 0.7 ? 1 : 1 - clamp01((phaseP - 0.7) / 0.3));
/**
 * How opaque the end card is during the outro (waits, then fades in).
 * @param {number} phaseP 0..1 through the outro
 * @returns {number} alpha
 */
export const outroAlpha = phaseP => clamp01((phaseP - 0.35) / 0.25);
