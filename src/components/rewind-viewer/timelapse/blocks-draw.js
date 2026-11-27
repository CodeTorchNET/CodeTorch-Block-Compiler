import {clamp01, easeInOut, easeOut, locate} from './plan';
import {
    COLORS, FONT, drawBackground, drawCard, drawChip, drawFooter, drawHeader, drawStrip, introAlpha,
    makeLayout, outroAlpha, roundRect
} from './chrome';

const GLOW_MS = 700;
const MAX_ZOOM = 1.35;
const MIN_ZOOM = 0.12;

/**
 * Per video length.
 * @param {object[]} moments prepared moments
 * @param {number[]} shown indices of shown moments
 * @returns {Array<Set<string>>} changed block ids per shown moment
 */
export const changesForShown = (moments, shown) => shown.map((idx, j) => {
    const from = j === 0 ? -1 : shown[j - 1];
    const ids = new Set();
    for (let k = from + 1; k <= idx; k++) {
        if (moments[k].targetId !== moments[idx].targetId) continue;
        for (const id of moments[k].changes) ids.add(id);
    }
    return ids;
});

const bounds = scripts => {
    if (!scripts.length) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const s of scripts) {
        x0 = Math.min(x0, s.x + s.image.ox);
        y0 = Math.min(y0, s.y + s.image.oy);
        x1 = Math.max(x1, s.x + s.image.ox + s.image.w);
        y1 = Math.max(y1, s.y + s.image.oy + s.image.h);
    }
    return {x0, y0, x1, y1};
};

/**
 * Where the camera looks for a moment.
 * @param {object[]} scripts the moment's scripts
 * @param {object} rect the code panel
 * @returns {object} result
 */
export const cameraFor = (scripts, rect) => {
    const b = bounds(scripts);
    if (!b) return {cx: 0, cy: 0, zoom: 1};
    const pad = 36;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM,
        (rect.w - (pad * 2)) / Math.max(1, b.x1 - b.x0),
        (rect.h - (pad * 2)) / Math.max(1, b.y1 - b.y0)));
    return {cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, zoom};
};

const lerp = (a, b, t) => a + ((b - a) * t);

const mixCamera = (a, b, t) => ({
    cx: lerp(a.cx, b.cx, t),
    cy: lerp(a.cy, b.cy, t),
    zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), t))
});

const drawScriptImage = (ctx, image, x, y, cam, rect, alpha, scale = 1, base = 1) => {
    if (alpha <= 0 || !image) return;
    const toX = wx => rect.x + (rect.w / 2) + ((wx - cam.cx) * cam.zoom);
    const toY = wy => rect.y + (rect.h / 2) + ((wy - cam.cy) * cam.zoom);
    const w = image.w * cam.zoom;
    const h = image.h * cam.zoom;
    let left = toX(x + image.ox);
    let top = toY(y + image.oy);
    if (scale !== 1) {
        left += (w * (1 - scale)) / 2;
        top += (h * (1 - scale)) / 2;
    }
    ctx.globalAlpha = alpha * base;
    ctx.drawImage(image.bitmap, left, top, w * scale, h * scale);
    ctx.globalAlpha = 1;
};

const drawGlows = (ctx, scripts, ids, color, cam, rect, alpha) => {
    if (alpha <= 0 || !ids || !ids.size) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(3, 6 * cam.zoom);
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    for (const s of scripts) {
        for (const id of ids) {
            const r = s.image.rects[id];
            if (!r) continue;
            const x = rect.x + (rect.w / 2) + ((s.x + r[0] - cam.cx) * cam.zoom);
            const y = rect.y + (rect.h / 2) + ((s.y + r[1] - cam.cy) * cam.zoom);
            roundRect(ctx, x - 3, y - 3, (r[2] * cam.zoom) + 6, (r[3] * cam.zoom) + 6, 8 * cam.zoom);
            ctx.globalAlpha = alpha * 0.16;
            ctx.fill();
            ctx.globalAlpha = alpha;
            ctx.stroke();
        }
    }
    ctx.restore();
};

/**
 * The code panel for one moment, transitioning from the one before.
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} rect panel rectangle
 * @param {?object} prev the previous shown moment (same sprite) or null
 * @param {object} cur the current shown moment
 * @param {number} p 0..1 through the current moment
 * @param {object} cams {prev, cur} cameras
 * @param {number} [base] overall opacity
 * @returns {object} the camera used
 */
const drawScripts = (ctx, rect, prev, cur, p, cams, base = 1) => {
    const move = easeInOut(clamp01(p / 0.6));
    const fade = easeOut(clamp01(p / 0.4));
    const cam = prev ? mixCamera(cams.prev, cams.cur, move) : cams.cur;
    const before = new Map(prev ? prev.scripts.map(s => [s.id, s]) : []);
    const after = new Set(cur.scripts.map(s => s.id));
    if (prev) {
        for (const s of prev.scripts) {
            if (!after.has(s.id)) drawScriptImage(ctx, s.image, s.x, s.y, cam, rect, 1 - fade, 1 - (0.08 * fade), base);
        }
    }
    for (const s of cur.scripts) {
        const old = before.get(s.id);
        if (!old) {
            drawScriptImage(ctx, s.image, s.x, s.y, cam, rect, prev ? fade : 1, prev ? 0.86 + (0.14 * fade) : 1, base);
            continue;
        }
        const x = lerp(old.x, s.x, move);
        const y = lerp(old.y, s.y, move);
        if (old.image === s.image) {
            drawScriptImage(ctx, s.image, x, y, cam, rect, 1, 1, base);
        } else {
            drawScriptImage(ctx, old.image, x, y, cam, rect, 1 - fade, 1, base);
            drawScriptImage(ctx, s.image, x, y, cam, rect, fade, 1, base);
        }
    }
    return cam;
};

const drawStage = (ctx, rect, stages, prevIndex, curIndex, p) => {
    if (!rect) return;
    ctx.save();
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.clip();
    const cur = stages[curIndex];
    const old = prevIndex === curIndex ? null : stages[prevIndex];
    if (old) ctx.drawImage(old, rect.x, rect.y, rect.w, rect.h);
    if (cur) {
        ctx.globalAlpha = old ? easeOut(clamp01(p / 0.35)) : 1;
        ctx.drawImage(cur, rect.x, rect.y, rect.w, rect.h);
    }
    ctx.restore();
};

/**
 * A timelapse ready to draw.
 * @param {object} prepared what prepareBlocksTimelapse returned
 * @param {object} tm a timing() for the chosen length
 * @param {object} opts {shape, settings, panelColor, labels, logo}
 * @returns {object} model for drawBlocksFrame
 */
export const makeBlocksModel = (prepared, tm, opts) => {
    const shown = tm.shown.map(i => prepared.moments[i]);
    const changes = changesForShown(prepared.moments, tm.shown);
    const layout = makeLayout(opts.shape, opts.settings);
    const cameras = layout.code ? shown.map(m => cameraFor(m.scripts, layout.code)) : [];
    const glowBeats = Math.max(1, Math.ceil(GLOW_MS / tm.beatMs));
    return Object.assign({prepared, tm, shown, changes, layout, cameras, glowBeats}, opts);
};

/**
 * The scripts of the sprite being edited, moving from the moment before.
 * @param {CanvasRenderingContext2D} ctx context
 * @param {object} model from makeBlocksModel
 * @param {object} at locate() of the frame
 * @param {object} code the code panel rectangle
 */
const drawCodePanel = (ctx, model, at, code) => {
    const {tm, shown, changes, layout, cameras, labels} = model;
    const j = at.beat;
    const cur = shown[j];
    const prev = j > 0 ? shown[j - 1] : null;
    const sameTarget = prev && prev.targetId === cur.targetId;
    const p = at.phase === 'main' ? at.p : 1;
    ctx.save();
    roundRect(ctx, code.x, code.y, code.w, code.h, 18);
    ctx.fillStyle = model.panelColor || '#f9f9f9';
    ctx.fill();
    ctx.clip();
    let cam;
    if (prev && !sameTarget && p < 1) {
        const t = easeOut(clamp01(p / 0.45));
        drawScripts(ctx, code, null, prev, 1, {prev: cameras[j - 1], cur: cameras[j - 1]}, 1 - t);
        cam = drawScripts(ctx, code, null, cur, 1, {prev: cameras[j], cur: cameras[j]}, t);
    } else {
        cam = drawScripts(ctx, code, sameTarget ? prev : null, cur, p,
            {prev: sameTarget ? cameras[j - 1] : cameras[j], cur: cameras[j]});
    }
    for (let k = model.glowBeats - 1; k >= 0; k--) {
        const b = j - k;
        if (b < 0 || shown[b].targetId !== cur.targetId) continue;
        const age = (k + p) * tm.beatMs;
        const alpha = at.phase === 'outro' ? 0 : 1 - clamp01(age / GLOW_MS);
        drawGlows(ctx, cur.scripts, changes[b], shown[b].color, cam, code, alpha);
    }
    if (!cur.scripts.length) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.font = `600 ${Math.round(30 * layout.scale)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(labels.noCode, code.x + (code.w / 2), code.y + (code.h / 2));
        ctx.textAlign = 'left';
    }
    ctx.restore();
};

/**
 * Draw the frame at a video time.
 * @param {CanvasRenderingContext2D} ctx a context on a canvas of the layout's size
 * @param {object} model from makeBlocksModel
 * @param {number} ms video time
 */
export const drawBlocksFrame = (ctx, model, ms) => {
    const {tm, shown, layout, labels, prepared} = model;
    const at = locate(tm, ms);
    const j = at.beat;
    const cur = shown[j];
    const prev = j > 0 ? shown[j - 1] : null;
    const p = at.phase === 'main' ? at.p : 1;

    ctx.save();
    drawBackground(ctx, layout);
    drawHeader(ctx, layout, {title: labels.title, subtitle: labels.subtitle, when: labels.when(cur.t)});

    drawStage(ctx, layout.stage, prepared.stages, prev ? prev.stage : cur.stage, cur.stage, p);
    drawChip(ctx, layout, {color: cur.color, text: labels.editing(cur)});

    const code = layout.code;
    if (code) drawCodePanel(ctx, model, at, code);

    const progress = at.phase === 'intro' ? 0 : (at.phase === 'outro' ? 1 : at.phaseP);
    drawStrip(ctx, layout, model.stripColors || (model.stripColors = shown.map(m => m.color)), progress);
    drawFooter(ctx, layout, {logo: model.logo, madeWith: labels.madeWith, site: labels.site});

    if (at.phase === 'intro') {
        drawCard(ctx, layout, introAlpha(at.phaseP), {logo: model.logo,
            big: labels.title || labels.untitled,
            small: labels.byline,
            smaller: labels.cardTag});
    } else if (at.phase === 'outro') {
        drawCard(ctx, layout, outroAlpha(at.phaseP), {logo: model.logo, big: labels.madeWith, small: labels.site});
    }
    ctx.restore();
};

export {COLORS};
