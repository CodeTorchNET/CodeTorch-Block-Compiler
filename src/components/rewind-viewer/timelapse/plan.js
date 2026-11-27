export const MERGE_MS = 1500;
export const MAX_MOMENTS = 600;
export const MIN_BEAT_MS = 90;
export const INTRO_MS = 1800;
export const OUTRO_MS = 2800;
export const FPS = 30;

/**
 * Up to n items spread evenly over the list, always keeping the first and the last.
 * @template T
 * @param {T[]} list items
 * @param {number} n how many
 * @returns {T[]} the picked items, in order
 */
export const pickEvenly = (list, n) => {
    if (list.length <= n) return list.slice();
    if (n <= 1) return [list[list.length - 1]];
    const out = [];
    for (let i = 0; i < n; i++) out.push(list[Math.round(i * (list.length - 1) / (n - 1))]);
    return out;
};

/**
 * Group a history's events into moments.
 * @param {Array<{ts: number, lane: string, tg: ?string}>} events sorted by ts
 * @param {object} [opts] options
 * @param {number} [opts.end] the end of the history; a last moment is added there
 * @param {number} [opts.max] the most moments to return
 * @returns {Array<{t: number, lane: string, tg: ?string}>} moments , oldest first
 */
export const planMoments = (events, {end, max = MAX_MOMENTS} = {}) => {
    const moments = [];
    for (const e of events) {
        const last = moments[moments.length - 1];
        if (last && e.ts - last.t < MERGE_MS) {
            last.t = e.ts;
            last.lane = e.lane;
            if (e.tg) last.tg = e.tg;
        } else {
            moments.push({t: e.ts, lane: e.lane, tg: e.tg || null});
        }
    }
    if (typeof end === 'number' && (!moments.length || moments[moments.length - 1].t < end)) {
        const last = moments[moments.length - 1];
        moments.push({t: end, lane: last ? last.lane : 'author', tg: last ? last.tg : null});
    }
    return pickEvenly(moments, max);
};

/**
 * How a video of a given length is timed.
 * @param {number} count prepared moments
 * @param {number} lengthMs the whole video, intro and outro included
 * @param {object} [opts] options
 * @param {boolean} [opts.intro] false: no title card at the start
 * @returns {object} {shown, beatMs, introMs, outroMs, totalMs, frames}; shown is the indices of the prepared moments on screen, in order
 */
export const timing = (count, lengthMs, {intro = true} = {}) => {
    const introMs = intro ? INTRO_MS : 0;
    const main = Math.max(lengthMs - introMs - OUTRO_MS, 1000);
    const n = Math.max(1, Math.min(count, Math.floor(main / MIN_BEAT_MS)));
    const all = [];
    for (let i = 0; i < count; i++) all.push(i);
    const shown = pickEvenly(all, n);
    const totalMs = introMs + main + OUTRO_MS;
    return {
        shown,
        beatMs: main / shown.length,
        introMs,
        outroMs: OUTRO_MS,
        totalMs,
        frames: Math.round(totalMs * FPS / 1000)
    };
};

/**
 * Where a video time falls.
 * @param {object} tm a timing()
 * @param {number} ms video time
 * @returns {object} {beat, p, phase, phaseP}: beat indexes tm.shown, p is 0..1 through that beat, phase is 'intro', 'main' or 'outro' and phaseP is 0..1 through the phase
 */
export const locate = (tm, ms) => {
    if (ms < tm.introMs) return {beat: 0, p: 1, phase: 'intro', phaseP: ms / tm.introMs};
    const mainMs = tm.beatMs * tm.shown.length;
    const m = ms - tm.introMs;
    if (m >= mainMs) {
        return {beat: tm.shown.length - 1, p: 1, phase: 'outro', phaseP: Math.min(1, (m - mainMs) / tm.outroMs)};
    }
    const beat = Math.min(tm.shown.length - 1, Math.floor(m / tm.beatMs));
    return {beat, p: (m - (beat * tm.beatMs)) / tm.beatMs, phase: 'main', phaseP: m / mainMs};
};

export const easeOut = x => 1 - ((1 - x) * (1 - x) * (1 - x));
export const easeInOut = x => (x < 0.5 ? 4 * x * x * x : 1 - (Math.pow((-2 * x) + 2, 3) / 2));
export const clamp01 = x => Math.max(0, Math.min(1, x));
