const TIMESCALE = 90000;

const ascii = s => {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
};

const u8 = n => [n & 0xff];
const u16 = n => [(n >>> 8) & 0xff, n & 0xff];
const u24 = n => [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u32 = n => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

const concat = parts => {
    let len = 0;
    for (const p of parts) len += p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
        out.set(p, o);
        o += p.length;
    }
    return out;
};

const bytes = parts => concat(parts.map(p => (p instanceof Uint8Array ? p : Uint8Array.from(p))));

const box = (type, ...payload) => {
    const body = bytes(payload);
    return bytes([u32(body.length + 8), ascii(type), body]);
};

const fullBox = (type, version, flags, ...payload) => box(type, u8(version), u24(flags), ...payload);

const MATRIX = [
    ...u32(0x00010000), ...u32(0), ...u32(0),
    ...u32(0), ...u32(0x00010000), ...u32(0),
    ...u32(0), ...u32(0), ...u32(0x40000000)
];

/**
 * Run-length encode sample durations for stts.
 * @param {number[]} durations per-sample durations in media timescale units
 * @returns {Array<[number, number]>} [count, delta] runs
 */
const runs = durations => {
    const out = [];
    for (const d of durations) {
        const last = out[out.length - 1];
        if (last && last[1] === d) last[0]++;
        else out.push([1, d]);
    }
    return out;
};

/**
 * Build an MP4 file.
 * @param {object} opts options
 * @param {number} opts.width coded width
 * @param {number} opts.height coded height
 * @param {Uint8Array} opts.avcC the avcC record (VideoDecoderConfig.description)
 * @param {Array<{data: Uint8Array, timestamp: number, duration: number, key: boolean}>} opts.samples encoded chunks in order; timestamp and duration in microseconds
 * @returns {Uint8Array} the file
 */
export const muxMp4 = ({width, height, avcC, samples}) => {
    if (!samples.length) throw new Error('mp4: no samples');
    const toTs = us => Math.round(us * TIMESCALE / 1e6);
    const durations = samples.map((s, i) => {
        if (s.duration) return toTs(s.duration);
        const next = samples[i + 1];
        return next ? toTs(next.timestamp - s.timestamp) : toTs(samples[0].duration || 33333);
    });
    const mediaDuration = durations.reduce((a, b) => a + b, 0);
    const movieDuration = Math.round(mediaDuration * 1000 / TIMESCALE);

    const avc1 = box('avc1',
        [0, 0, 0, 0, 0, 0], u16(1),
        u16(0), u16(0), u32(0), u32(0), u32(0),
        u16(width), u16(height),
        u32(0x00480000), u32(0x00480000), u32(0),
        u16(1), new Uint8Array(32),
        u16(0x0018), u16(0xffff),
        box('avcC', avcC)
    );
    const sync = [];
    samples.forEach((s, i) => {
        if (s.key) sync.push(i + 1);
    });
    const sttsRuns = runs(durations);
    const stts = fullBox('stts', 0, 0, u32(sttsRuns.length), ...sttsRuns.map(([c, d]) => [...u32(c), ...u32(d)]));
    const stss = fullBox('stss', 0, 0, u32(sync.length), ...sync.map(n => u32(n)));
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map(s => u32(s.data.length)));

    const build = chunkOffset => {
        const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
        const stbl = box('stbl', fullBox('stsd', 0, 0, u32(1), avc1), stts, stss, stsc, stsz, stco);
        const minf = box('minf',
            fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
            box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
            stbl
        );
        const mdia = box('mdia',
            fullBox('mdhd', 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(mediaDuration), u16(0x55c4), u16(0)),
            fullBox('hdlr', 0, 0, u32(0), ascii('vide'), u32(0), u32(0), u32(0), ascii('VideoHandler\0')),
            minf
        );
        const tkhd = fullBox('tkhd', 0, 3,
            u32(0), u32(0), u32(1), u32(0), u32(movieDuration),
            u32(0), u32(0), u16(0), u16(0), u16(0), u16(0),
            MATRIX, u32(width * 65536), u32(height * 65536)
        );
        const mvhd = fullBox('mvhd', 0, 0,
            u32(0), u32(0), u32(1000), u32(movieDuration),
            u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0),
            MATRIX, new Uint8Array(24), u32(2)
        );
        return box('moov', mvhd, box('trak', tkhd, mdia));
    };
    const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41'));
    const mdatSize = samples.reduce((n, s) => n + s.data.length, 0) + 8;
    const moovSize = build(0).length;
    const moov = build(ftyp.length + moovSize + 8);
    return concat([ftyp, moov, Uint8Array.from(u32(mdatSize)), ascii('mdat'), ...samples.map(s => s.data)]);
};
