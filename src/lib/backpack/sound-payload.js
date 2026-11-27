// eslint-disable-next-line import/no-unresolved
import soundThumbnail from '!base64-loader!./sound-thumbnail.png';
import convertAudioToWav from '../tw-convert-audio-wav';
import {prepareUploadedSound} from '../ct-sound-compress';
import {arrayBufferToBase64} from '../tw-base64-utils';

const SOUND_NOT_LOADED = 'SOUND_NOT_LOADED';

const notLoadedError = cause => {
    const error = new Error('This sound couldn\'t load, so it can\'t go in the backpack.');
    error.code = SOUND_NOT_LOADED;
    if (cause) error.cause = cause;
    return error;
};

/**
 * The file a sound really stands for.
 * @param {object} sound A VM sound
 * @returns {?{asset: object, data: Uint8Array, dataFormat: string}} The file, or null when there is no real file
 */
const soundFile = sound => {
    const asset = sound.broken ? sound.broken.asset : sound.asset;
    if (!asset || !asset.data) return null;
    const dataFormat = (sound.broken ? sound.broken.dataFormat : sound.dataFormat) || asset.dataFormat || '';
    return {asset, data: asset.data, dataFormat: dataFormat.toLowerCase()};
};

/**
 * Sounds other than WAV and MP3.
 * @param {Uint8Array} data The sound file
 * @returns {Promise<ArrayBuffer>} WAV data
 */
const encodeAsWav = data => {
    const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    return Promise.resolve()
        .then(() => convertAudioToWav(copy))
        .then(wav => prepareUploadedSound(wav, 'audio/wav'))
        .then(prepared => prepared.data);
};

const soundPayload = sound => {
    const payload = {
        type: 'sound',
        name: sound.name,
        thumbnail: soundThumbnail,
        mime: '',
        body: ''
    };

    const file = soundFile(sound);
    if (!file) return Promise.reject(notLoadedError());

    switch (file.dataFormat) {
    case 'wav':
        payload.mime = 'audio/x-wav';
        payload.body = arrayBufferToBase64(file.data);
        return Promise.resolve(payload);
    case 'mp3':
        payload.mime = 'audio/mp3';
        payload.body = arrayBufferToBase64(file.data);
        return Promise.resolve(payload);
    default:
        return encodeAsWav(file.data).then(
            wav => {
                payload.mime = 'audio/x-wav';
                payload.body = arrayBufferToBase64(wav);
                return payload;
            },
            err => {
                throw notLoadedError(err);
            }
        );
    }
};

export {
    soundPayload as default,
    soundFile,
    soundThumbnail,
    SOUND_NOT_LOADED
};
