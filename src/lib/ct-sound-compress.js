import WavEncoder from 'wav-encoder';
import SharedAudioContext from './audio/shared-audio-context';
import {SOUND_BYTE_LIMIT} from './audio/audio-util';

const TARGET_SAMPLE_RATE = 22050;
const WAV_HEADER_BYTES = 44;

/**
 * @param {string} fileType MIME type of the uploaded file
 * @returns {?string} result
 */
const uploadedSoundFormat = fileType => {
    switch (fileType) {
    case 'audio/mp3':
    case 'audio/mpeg':
        return 'mp3';
    case 'audio/wav':
    case 'audio/wave':
    case 'audio/x-wav':
    case 'audio/x-pn-wav':
        return 'wav';
    default:
        return null;
    }
};

/**
 * Whether an uploaded sound should be turned into 22050 Hz mono WAV.
 * @param {?string} format From uploadedSoundFormat
 * @param {number} byteLength Size of the uploaded file
 * @returns {boolean} true for formats that get re-encoded anyway, and for WAVs over the limit
 */
const shouldCompressSound = (format, byteLength) => {
    if (format === 'mp3') return false;
    if (format === 'wav') return byteLength > SOUND_BYTE_LIMIT;
    return true;
};

/**
 * @param {number} sampleCount Samples per channel
 * @param {number} channels Number of channels
 * @returns {number} Size of a 16 bit WAV with that much audio
 */
const wavByteLength = (sampleCount, channels) => WAV_HEADER_BYTES + (sampleCount * channels * 2);

/**
 * Fallback without OfflineAudioContext.
 * @param {AudioBuffer} buffer Decoded audio
 * @param {number} sampleRate Target sample rate
 * @param {number} length Number of output samples
 * @returns {Float32Array} Mono samples
 */
const resampleMonoLinear = (buffer, sampleRate, length) => {
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const out = new Float32Array(length);
    const step = buffer.sampleRate / sampleRate;
    const last = buffer.length - 1;
    for (let i = 0; i < length; i++) {
        const pos = i * step;
        const i0 = Math.min(last, Math.floor(pos));
        const i1 = Math.min(last, i0 + 1);
        const t = pos - i0;
        let sum = 0;
        for (const data of channels) sum += (data[i0] * (1 - t)) + (data[i1] * t);
        out[i] = sum / channels.length;
    }
    return out;
};

/**
 * Mix down to mono and resample with an OfflineAudioContext, which filters properly.
 * @param {AudioBuffer} buffer Decoded audio
 * @param {number} sampleRate Target sample rate
 * @returns {Promise<Float32Array>} Mono samples at sampleRate
 */
const renderMono = (buffer, sampleRate) => {
    const Offline = typeof window !== 'undefined' &&
        (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    const length = Math.max(1, Math.ceil(buffer.duration * sampleRate));
    if (!Offline) return Promise.resolve(resampleMonoLinear(buffer, sampleRate, length));
    const context = new Offline(1, length, sampleRate);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(0);
    return new Promise((resolve, reject) => {
        context.oncomplete = e => resolve(e.renderedBuffer.getChannelData(0));
        const maybePromise = context.startRendering();
        if (maybePromise && maybePromise.then) {
            maybePromise.then(rendered => resolve(rendered.getChannelData(0)), reject);
        }
    });
};

/**
 * Decode a sound and encode it as 22050 Hz mono WAV (or keep its rate, if that is lower).
 * @param {ArrayBuffer} fileData The sound file; it is not modified
 * @returns {Promise<{data: ArrayBuffer, sizeBefore: number}>} The WAV, and how big a WAV of the sound as decoded (full rate, all channels) would have been
 */
const compressSound = fileData => {
    const audioContext = new SharedAudioContext();
    return audioContext.decodeAudioData(fileData.slice(0))
        .then(decoded => {
            const sampleRate = Math.min(TARGET_SAMPLE_RATE, decoded.sampleRate);
            const samples = decoded.numberOfChannels === 1 && decoded.sampleRate === sampleRate ?
                Promise.resolve(decoded.getChannelData(0)) :
                renderMono(decoded, sampleRate);
            return samples
                .then(mono => WavEncoder.encode({sampleRate, channelData: [mono]}))
                .then(data => ({
                    data,
                    sizeBefore: wavByteLength(decoded.length, decoded.numberOfChannels)
                }));
        });
};

/**
 * Whether to tell the user their sound was made smaller: only when it was big enough to matter for saving, not for every small OGG clip.
 * @param {number} sizeBefore Size the sound would have had without compressing
 * @param {number} sizeAfter Size after compressing
 * @returns {boolean} true to show the notice
 */
const shouldTellUser = (sizeBefore, sizeAfter) => sizeBefore > SOUND_BYTE_LIMIT && sizeAfter < sizeBefore;

/**
 * Turn an uploaded sound file into the data and format to store.
 * @param {ArrayBuffer} fileData The uploaded file
 * @param {string} fileType Its MIME type
 * @returns {Promise<{data: ArrayBuffer, format: string, madeSmaller: boolean}>} format is 'mp3' or 'wav'; rejects if a file that has to be converted can't be decoded
 */
const prepareUploadedSound = (fileData, fileType) => {
    const format = uploadedSoundFormat(fileType);
    if (!shouldCompressSound(format, fileData.byteLength)) {
        return Promise.resolve({data: fileData, format, madeSmaller: false});
    }
    const original = {data: fileData, format, madeSmaller: false};
    return Promise.resolve()
        .then(() => compressSound(fileData))
        .then(
            ({data, sizeBefore}) => {
                if (format === 'wav' && data.byteLength >= fileData.byteLength) return original;
                const before = format === 'wav' ? fileData.byteLength : sizeBefore;
                return {data, format: 'wav', madeSmaller: shouldTellUser(before, data.byteLength)};
            },
            err => {
                if (format === 'wav') return original;
                throw err;
            }
        );
};

export {
    SOUND_BYTE_LIMIT,
    TARGET_SAMPLE_RATE,
    compressSound,
    prepareUploadedSound,
    resampleMonoLinear,
    shouldCompressSound,
    shouldTellUser,
    uploadedSoundFormat,
    wavByteLength
};
