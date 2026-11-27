const mockDecode = jest.fn();
jest.mock('../../../src/lib/audio/shared-audio-context', () => ({
    __esModule: true,
    default: function () {
        return {decodeAudioData: data => mockDecode(data)};
    }
}));

import soundPayload, {SOUND_NOT_LOADED, soundFile} from '../../../src/lib/backpack/sound-payload';

const fakeBuffer = (channels, sampleRate, length) => ({
    numberOfChannels: channels,
    sampleRate,
    length,
    duration: length / sampleRate,
    getChannelData: c => Float32Array.from({length}, (_, i) => Math.sin((i + c) / 10) / 2)
});

const asset = (bytes, dataFormat) => ({
    assetId: `id-${dataFormat}`,
    dataFormat,
    data: new Uint8Array(bytes),
    assetType: {contentType: 'audio/x-wav'},
    encodeDataURI () {
        return `data:audio/x-wav;base64,${Buffer.from(this.data).toString('base64')}`;
    }
});

const decodeBody = body => Buffer.from(body, 'base64');

describe('soundPayload', () => {
    let alertSpy;
    beforeEach(() => {
        mockDecode.mockReset();
        alertSpy = jest.fn();
        global.alert = alertSpy;
    });
    afterEach(() => {
        delete global.alert;
    });

    test('a WAV is stored as it is', async () => {
        const sound = {name: 'meow', dataFormat: 'wav', asset: asset([1, 2, 3, 4], 'wav')};
        const payload = await soundPayload(sound);
        expect(payload.type).toBe('sound');
        expect(payload.mime).toBe('audio/x-wav');
        expect([...decodeBody(payload.body)]).toEqual([1, 2, 3, 4]);
        expect(mockDecode).not.toHaveBeenCalled();
    });

    test('an MP3 is stored as it is', async () => {
        const sound = {name: 'song', dataFormat: 'mp3', asset: asset([9, 8, 7], 'mp3')};
        const payload = await soundPayload(sound);
        expect(payload.mime).toBe('audio/mp3');
        expect([...decodeBody(payload.body)]).toEqual([9, 8, 7]);
    });

    test('an OGG (imported project) is stored as a playable WAV, not an empty body', async () => {
        mockDecode.mockResolvedValue(fakeBuffer(2, 44100, 4410));
        const ogg = asset([0x4f, 0x67, 0x67, 0x53, 5, 6], 'ogg');
        const sound = {name: 'imported', dataFormat: 'ogg', asset: ogg};

        const payload = await soundPayload(sound);

        expect(alertSpy).not.toHaveBeenCalled();
        expect(payload.mime).toBe('audio/x-wav');
        const wav = decodeBody(payload.body);
        expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
        expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
        expect(wav.readUInt16LE(22)).toBe(2);
        expect(wav.readUInt32LE(24)).toBe(44100);
        expect(wav.readUInt32LE(40)).toBe(4410 * 2 * 2);
        expect([...ogg.data]).toEqual([0x4f, 0x67, 0x67, 0x53, 5, 6]);
    });

    test('a FLAC with an upper-case format is converted too', async () => {
        mockDecode.mockResolvedValue(fakeBuffer(1, 22050, 100));
        const sound = {name: 'f', dataFormat: 'FLAC', asset: asset([1, 2], 'flac')};
        const payload = await soundPayload(sound);
        expect(payload.mime).toBe('audio/x-wav');
        expect(decodeBody(payload.body).readUInt32LE(40)).toBe(200);
    });

    test('an OGG this browser can\'t decode is refused with a code, not stored empty', async () => {
        mockDecode.mockRejectedValue(new Error('EncodingError'));
        const sound = {name: 'x', dataFormat: 'ogg', asset: asset([1, 2, 3], 'ogg')};
        await expect(soundPayload(sound)).rejects.toMatchObject({code: SOUND_NOT_LOADED});
        expect(alertSpy).not.toHaveBeenCalled();
    });

    test('a sound whose file is missing is refused instead of storing the silent placeholder', async () => {
        const placeholder = asset([0x52, 0x49, 0x46, 0x46], 'wav');
        const sound = {
            name: 'lost',
            dataFormat: 'wav',
            asset: placeholder,
            broken: {assetId: 'orig', md5: 'orig.wav', asset: null, dataFormat: 'wav'}
        };
        expect(soundFile(sound)).toBe(null);
        await expect(soundPayload(sound)).rejects.toMatchObject({code: SOUND_NOT_LOADED});
    });

    test('a sound that loaded but couldn\'t be decoded keeps its original file', async () => {
        const original = asset([42, 42, 42], 'wav');
        const sound = {
            name: 'garbled',
            dataFormat: 'wav',
            asset: asset([0, 0], 'wav'),
            broken: {assetId: 'orig', md5: 'orig.wav', asset: original, dataFormat: 'wav'}
        };
        expect(soundFile(sound).data).toBe(original.data);
        const payload = await soundPayload(sound);
        expect([...decodeBody(payload.body)]).toEqual([42, 42, 42]);
    });
});
