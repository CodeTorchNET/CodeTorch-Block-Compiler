/* global VideoEncoder, VideoFrame */
import {muxMp4} from './mp4';

const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033', 'avc1.42e033'];

export class ExportCancelled extends Error {
    constructor () {
        super('export cancelled');
        this.name = 'ExportCancelled';
    }
}

const configFor = (codec, width, height, fps) => ({
    codec,
    width,
    height,
    framerate: fps,
    bitrate: Math.round(width * height * fps * 0.12),
    avc: {format: 'avc'},
    latencyMode: 'realtime',
    hardwareAcceleration: 'no-preference'
});

/**
 * @param {number} width frame width
 * @param {number} height frame height
 * @param {number} fps frames per second
 * @returns {Promise<?object>} a supported encoder config, or null
 */
export const findMp4Config = async (width, height, fps) => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    for (const codec of CODECS) {
        const config = configFor(codec, width, height, fps);
        try {
            const support = await VideoEncoder.isConfigSupported(config);
            if (support && support.supported) return support.config || config;
        } catch (e) {
            // ignore
        }
    }
    return null;
};

const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Encode frames to an MP4 file with WebCodecs.
 * @param {object} opts options
 * @param {HTMLCanvasElement} opts.canvas the canvas drawFrame draws on
 * @param {number} opts.fps frames per second
 * @param {number} opts.frames total frame count
 * @param {function(number): (void|Promise<void>)} opts.drawFrame draws frame i onto the canvas
 * @param {object} opts.config a config from findMp4Config
 * @param {function(number): void} [opts.onProgress] onProgress
 * @param {AbortSignal} [opts.signal] cancels
 * @returns {Promise<Blob>} the file
 */
const encodeMp4 = async ({canvas, fps, frames, drawFrame, config, onProgress, signal}) => {
    const samples = [];
    let avcC = null;
    let failure = null;
    const encoder = new VideoEncoder({
        output: (chunk, meta) => {
            if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) {
                avcC = new Uint8Array(meta.decoderConfig.description.byteLength);
                const src = meta.decoderConfig.description;
                avcC.set(src instanceof ArrayBuffer ? new Uint8Array(src) :
                    new Uint8Array(src.buffer, src.byteOffset, src.byteLength));
            }
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            samples.push({data, timestamp: chunk.timestamp, duration: chunk.duration, key: chunk.type === 'key'});
        },
        error: e => {
            failure = e;
        }
    });
    encoder.configure(config);
    const frameUs = 1e6 / fps;
    try {
        for (let i = 0; i < frames; i++) {
            if (signal && signal.aborted) throw new ExportCancelled();
            if (failure) throw failure;
            await drawFrame(i);
            const frame = new VideoFrame(canvas, {timestamp: Math.round(i * frameUs), duration: Math.round(frameUs)});
            encoder.encode(frame, {keyFrame: i % (fps * 2) === 0});
            frame.close();
            while (encoder.encodeQueueSize > 4) await new Promise(resolve => setTimeout(resolve, 2));
            if (i % 10 === 0) {
                if (onProgress) onProgress(i / frames);
                await yieldToBrowser();
            }
        }
        await encoder.flush();
    } finally {
        if (encoder.state !== 'closed') encoder.close();
    }
    if (failure) throw failure;
    if (!avcC) throw new Error('the encoder gave no decoder configuration');
    samples.sort((a, b) => a.timestamp - b.timestamp);
    const file = muxMp4({width: canvas.width, height: canvas.height, avcC, samples});
    if (onProgress) onProgress(1);
    return new Blob([file], {type: 'video/mp4'});
};

/**
 * Encode frames to WebM in real time with MediaRecorder.
 * @param {object} opts see encodeMp4
 * @returns {Promise<Blob>} the file
 */
const encodeWebm = ({canvas, fps, frames, drawFrame, onProgress, signal}) => new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
        reject(new Error('this browser cannot record video'));
        return;
    }
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        .find(t => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: canvas.width * canvas.height * 4});
    const parts = [];
    recorder.ondataavailable = e => {
        if (e.data && e.data.size) parts.push(e.data);
    };
    recorder.onstop = () => {
        track.stop();
        if (signal && signal.aborted) reject(new ExportCancelled());
        else resolve(new Blob(parts, {type: 'video/webm'}));
    };
    recorder.start();
    const started = performance.now();
    let i = 0;
    const step = async () => {
        if (signal && signal.aborted) {
            recorder.stop();
            return;
        }
        if (i >= frames) {
            recorder.stop();
            if (onProgress) onProgress(1);
            return;
        }
        await drawFrame(i);
        if (track.requestFrame) track.requestFrame();
        if (onProgress && i % 10 === 0) onProgress(i / frames);
        i++;
        const due = started + (i * 1000 / fps);
        setTimeout(step, Math.max(0, due - performance.now()));
    };
    step();
});

/**
 * Encode frames to the best video file this browser can make.
 * @param {object} opts see encodeMp4, minus config
 * @returns {Promise<{blob: Blob, extension: string}>} the file
 */
export const encodeVideo = async opts => {
    const config = await findMp4Config(opts.canvas.width, opts.canvas.height, opts.fps);
    if (config) return {blob: await encodeMp4(Object.assign({config}, opts)), extension: 'mp4'};
    return {blob: await encodeWebm(opts), extension: 'webm'};
};
