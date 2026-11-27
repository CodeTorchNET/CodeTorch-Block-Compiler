import {planMoments, pickEvenly, timing, locate, MERGE_MS, INTRO_MS, OUTRO_MS, FPS} from
    '../../../src/components/rewind-viewer/timelapse/plan';
import {muxMp4} from '../../../src/components/rewind-viewer/timelapse/mp4';
import {changesForShown, cameraFor, makeBlocksModel, drawBlocksFrame} from
    '../../../src/components/rewind-viewer/timelapse/blocks-draw';

describe('planMoments', () => {
    test('edits close together are one moment', () => {
        const events = [
            {ts: 1000, lane: 'author', tg: 'a'},
            {ts: 1000 + MERGE_MS - 1, lane: 'author', tg: 'a'},
            {ts: 10000, lane: 'collaborator:sam', tg: 'b'}
        ];
        expect(planMoments(events)).toEqual([
            {t: 1000 + MERGE_MS - 1, lane: 'author', tg: 'a'},
            {t: 10000, lane: 'collaborator:sam', tg: 'b'}
        ]);
    });
    test('the end of the history is always a moment', () => {
        const m = planMoments([{ts: 5, lane: 'author', tg: 'a'}], {end: 99999});
        expect(m[m.length - 1]).toEqual({t: 99999, lane: 'author', tg: 'a'});
        expect(planMoments([], {end: 7})).toEqual([{t: 7, lane: 'author', tg: null}]);
    });
    test('long histories are thinned evenly, keeping both ends', () => {
        const events = [];
        for (let i = 0; i < 1000; i++) events.push({ts: i * 10000, lane: 'author', tg: 'a'});
        const m = planMoments(events, {max: 50});
        expect(m.length).toBe(50);
        expect(m[0].t).toBe(0);
        expect(m[49].t).toBe(999 * 10000);
    });
});

describe('pickEvenly', () => {
    test('short lists are kept whole', () => {
        expect(pickEvenly([1, 2, 3], 5)).toEqual([1, 2, 3]);
    });
    test('one pick is the last item', () => {
        expect(pickEvenly([1, 2, 3], 1)).toEqual([3]);
    });
});

describe('timing and locate', () => {
    test('a short history plays every moment and fills the length', () => {
        const tm = timing(10, 30000);
        expect(tm.shown).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(tm.totalMs).toBe(30000);
        expect(tm.frames).toBe(30 * FPS);
        expect(tm.beatMs * 10).toBeCloseTo(30000 - INTRO_MS - OUTRO_MS);
    });
    test('a long history shows a subset no faster than the minimum beat', () => {
        const tm = timing(600, 15000);
        expect(tm.shown.length).toBeLessThan(600);
        expect(tm.beatMs).toBeGreaterThanOrEqual(90);
        expect(tm.shown[tm.shown.length - 1]).toBe(599);
    });
    test('locate walks intro, every beat, outro', () => {
        const tm = timing(4, 20000);
        expect(locate(tm, 0).phase).toBe('intro');
        const first = locate(tm, INTRO_MS);
        expect(first).toMatchObject({phase: 'main', beat: 0, p: 0});
        expect(locate(tm, INTRO_MS + (tm.beatMs * 2.5))).toMatchObject({beat: 2, p: 0.5});
        expect(locate(tm, tm.totalMs - 1)).toMatchObject({phase: 'outro', beat: 3});
    });
});

describe('changesForShown', () => {
    test('a shown moment carries the changes of the skipped moments before it on the same sprite', () => {
        const moments = [
            {targetId: 'a', changes: ['1']},
            {targetId: 'a', changes: ['2']},
            {targetId: 'b', changes: ['3']},
            {targetId: 'a', changes: ['4']}
        ];
        const out = changesForShown(moments, [0, 3]);
        expect([...out[0]]).toEqual(['1']);
        expect([...out[1]].sort()).toEqual(['2', '4']);
    });
});

describe('cameraFor', () => {
    const script = (x, y, w, h) => ({x, y, image: {ox: 0, oy: 0, w, h}});
    test('everything fits, centred', () => {
        const cam = cameraFor([script(0, 0, 400, 100), script(600, 300, 200, 100)], {w: 1000, h: 500});
        expect(cam.cx).toBe(400);
        expect(cam.cy).toBe(200);
        expect(cam.zoom * 800).toBeLessThanOrEqual(1000);
        expect(cam.zoom * 400).toBeLessThanOrEqual(500);
    });
    test('a lone small script is not blown up past the zoom cap', () => {
        expect(cameraFor([script(0, 0, 50, 20)], {w: 1000, h: 500}).zoom).toBeLessThanOrEqual(1.35);
    });
    test('no scripts looks at the origin', () => {
        expect(cameraFor([], {w: 10, h: 10})).toEqual({cx: 0, cy: 0, zoom: 1});
    });
});

describe('muxMp4', () => {
    const boxes = (bytes, start, end) => {
        const out = [];
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let o = start;
        while (o < end) {
            const size = view.getUint32(o);
            const type = String.fromCharCode(...bytes.subarray(o + 4, o + 8));
            out.push({type, start: o, size});
            o += size;
        }
        return out;
    };
    const find = (bytes, parent, path) => {
        let box = parent;
        for (const type of path) {
            const header = ['stsd'].includes(box.type) ? 16 : 8;
            box = boxes(bytes, box.start + header, box.start + box.size).find(b => b.type === type);
            if (!box) return null;
        }
        return box;
    };

    test('ftyp, moov, mdat in that order, with the chunk offset pointing at the first sample', () => {
        const samples = [
            {data: Uint8Array.from([1, 2, 3, 4]), timestamp: 0, duration: 33333, key: true},
            {data: Uint8Array.from([5, 6]), timestamp: 33333, duration: 33333, key: false},
            {data: Uint8Array.from([7]), timestamp: 66666, duration: 33333, key: false}
        ];
        const file = muxMp4({width: 1080, height: 1920, avcC: Uint8Array.from([1, 100, 0, 40]), samples});
        const top = boxes(file, 0, file.length);
        expect(top.map(b => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
        expect(top[2].start + top[2].size).toBe(file.length);

        const moov = top[1];
        const stco = find(file, moov, ['trak', 'mdia', 'minf', 'stbl', 'stco']);
        const view = new DataView(file.buffer);
        const offset = view.getUint32(stco.start + 16);
        expect(offset).toBe(top[2].start + 8);
        expect([...file.subarray(offset, offset + 7)]).toEqual([1, 2, 3, 4, 5, 6, 7]);

        const stsz = find(file, moov, ['trak', 'mdia', 'minf', 'stbl', 'stsz']);
        expect(view.getUint32(stsz.start + 16)).toBe(3);
        expect([20, 24, 28].map(o => view.getUint32(stsz.start + o))).toEqual([4, 2, 1]);

        const stss = find(file, moov, ['trak', 'mdia', 'minf', 'stbl', 'stss']);
        expect(view.getUint32(stss.start + 12)).toBe(1);
        expect(view.getUint32(stss.start + 16)).toBe(1);

        const tkhd = find(file, moov, ['trak', 'tkhd']);
        expect(view.getUint32(tkhd.start + tkhd.size - 8)).toBe(1080 * 65536);
        expect(view.getUint32(tkhd.start + tkhd.size - 4)).toBe(1920 * 65536);

        const mvhd = find(file, moov, ['mvhd']);
        expect(view.getUint32(mvhd.start + 24)).toBe(100);
    });

    test('refuses an empty video', () => {
        expect(() => muxMp4({width: 2, height: 2, avcC: new Uint8Array(1), samples: []})).toThrow();
    });
});

describe('makeLayout', () => {
    // eslint-disable-next-line global-require
    const {makeLayout, PALETTES} = require('../../../src/components/rewind-viewer/timelapse/chrome');
    const inside = (r, layout) => r.x >= 0 && r.y >= 0 && r.x + r.w <= layout.width && r.y + r.h <= layout.height;
    const apart = (a, b) => a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x;

    test('every shape and choice keeps its parts inside the frame and apart', () => {
        for (const shape of ['vertical', 'landscape']) {
            for (const show of ['both', 'code', 'stage']) {
                for (const flags of [{}, {chip: false, strip: false, header: false}]) {
                    const l = makeLayout(shape, Object.assign({show}, flags));
                    const parts = ['header', 'stage', 'chip', 'code', 'strip', 'footer'].map(k => l[k]).filter(Boolean);
                    for (const r of parts) expect(inside(r, l)).toBe(true);
                    for (let i = 0; i < parts.length; i++) {
                        for (let k = i + 1; k < parts.length; k++) expect(apart(parts[i], parts[k])).toBe(true);
                    }
                }
            }
        }
    });
    test('switched-off parts take no room, the footer always stays', () => {
        const full = makeLayout('vertical');
        const bare = makeLayout('vertical', {chip: false, strip: false, header: false});
        expect(bare.header).toBeNull();
        expect(bare.chip).toBeNull();
        expect(bare.strip).toBeNull();
        expect(bare.footer).toEqual(full.footer);
        expect(bare.code.h).toBeGreaterThan(full.code.h);
    });
    test('stage only is a centred 4:3 stage and no code; code only has no stage', () => {
        const stage = makeLayout('landscape', {show: 'stage'});
        expect(stage.code).toBeNull();
        expect(stage.stage.w / stage.stage.h).toBeCloseTo(4 / 3);
        expect(stage.stage.x + (stage.stage.w / 2)).toBeCloseTo(stage.width / 2);
        expect(makeLayout('vertical', {show: 'code'}).stage).toBeNull();
    });
    test('the look picks the palette', () => {
        expect(makeLayout('vertical', {look: 'light'}).palette).toBe(PALETTES.light);
        expect(makeLayout('vertical').palette).toBe(PALETTES.dark);
    });
});

describe('timing without a title card', () => {
    test('the video starts on the first moment', () => {
        const tm = timing(5, 20000, {intro: false});
        expect(tm.introMs).toBe(0);
        expect(locate(tm, 0)).toMatchObject({phase: 'main', beat: 0});
    });
});

describe('cameraFor with positions from a saved project', () => {
    test('numbers, never strings, reach the camera', () => {
        const cam = cameraFor([{x: -358, y: 71, image: {ox: -8, oy: -24.5, w: 165, h: 89}}], {w: 900, h: 600});
        expect(Number.isFinite(cam.cx) && Number.isFinite(cam.cy) && Number.isFinite(cam.zoom)).toBe(true);
    });
});

const recordingContext = () => {
    const texts = [];
    const target = {
        fillText: t => texts.push(String(t)),
        measureText: t => ({width: String(t).length * 10}),
        createLinearGradient: () => ({addColorStop: () => {}}),
        createRadialGradient: () => ({addColorStop: () => {}})
    };
    const ctx = new Proxy(target, {
        get: (o, key) => (key in o ? o[key] : () => {}),
        set: (o, key, value) => {
            o[key] = value;
            return true;
        }
    });
    return {ctx, texts};
};

describe('the CodeTorch mark and end card', () => {
    const moment = i => Object.assign({t: i * 60000, lane: 'author', targetId: 't', targetName: 'Sprite1'},
        {color: '#ff6a2b', isStage: false, stage: 0, scripts: [], changes: []});
    const moments = [0, 1, 2].map(moment);
    const labels = Object.assign({title: 'T', subtitle: 'S', untitled: 'U', byline: 'by me', cardTag: '3 edits'},
        {madeWith: 'Made with CodeTorch', site: 'codetorch.net', noCode: '-', when: () => 'now', editing: () => 'me'});
    const pro = {footer: false, endCard: false, outro: false, watermark: false, brand: false, pro: true, premium: true};
    const bools = [true, false];
    const cases = [];
    for (const shape of ['vertical', 'landscape']) {
        for (const show of ['both', 'code', 'stage']) {
            for (const intro of bools) {
                for (const chip of bools) {
                    for (const strip of bools) {
                        for (const extra of [{}, pro]) {
                            cases.push([shape, Object.assign({show, intro, chip, strip, look: 'light'}, extra)]);
                        }
                    }
                }
            }
        }
    }
    test.each(cases)('%s %j: footer on every frame, end card at the end', (shape, settings) => {
        const tm = timing(moments.length, 15000, {intro: settings.intro});
        const model = makeBlocksModel({moments, stages: []}, tm,
            {shape, settings: Object.assign({header: true}, settings), labels, logo: null});
        const middle = recordingContext();
        drawBlocksFrame(middle.ctx, model, tm.introMs + 1000);
        expect(middle.texts).toEqual(expect.arrayContaining(['Made with CodeTorch', 'codetorch.net']));
        const end = recordingContext();
        drawBlocksFrame(end.ctx, model, tm.totalMs);
        expect(end.texts.filter(t => t === 'codetorch.net')).toHaveLength(2);
        expect(end.texts.filter(t => t === 'Made with CodeTorch')).toHaveLength(2);
        expect(tm.outroMs).toBe(OUTRO_MS);
    });
});
