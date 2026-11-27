const mockDecode = jest.fn();
jest.mock('../../../src/lib/audio/shared-audio-context', () => ({
    __esModule: true,
    default: function () {
        return {decodeAudioData: data => mockDecode(data)};
    }
}));

import {
    SOUND_BYTE_LIMIT,
    prepareUploadedSound,
    resampleMonoLinear,
    shouldCompressSound,
    shouldTellUser,
    uploadedSoundFormat,
    wavByteLength
} from '../../../src/lib/ct-sound-compress';

describe('which uploaded sounds get compressed', () => {
    test('formats', () => {
        expect(uploadedSoundFormat('audio/mpeg')).toBe('mp3');
        expect(uploadedSoundFormat('audio/mp3')).toBe('mp3');
        expect(uploadedSoundFormat('audio/wav')).toBe('wav');
        expect(uploadedSoundFormat('audio/x-wav')).toBe('wav');
        expect(uploadedSoundFormat('audio/ogg')).toBe(null);
        expect(uploadedSoundFormat('audio/aac')).toBe(null);
        expect(uploadedSoundFormat('audio/flac')).toBe(null);
    });
    test('MP3 is never touched, however big', () => {
        expect(shouldCompressSound('mp3', 1000)).toBe(false);
        expect(shouldCompressSound('mp3', 50 * 1000 * 1000)).toBe(false);
    });
    test('WAV only when over the limit', () => {
        expect(shouldCompressSound('wav', 1000)).toBe(false);
        expect(shouldCompressSound('wav', SOUND_BYTE_LIMIT)).toBe(false);
        expect(shouldCompressSound('wav', SOUND_BYTE_LIMIT + 1)).toBe(true);
    });
    test('formats that are re-encoded anyway always', () => {
        expect(shouldCompressSound(null, 1000)).toBe(true);
        expect(shouldCompressSound(null, 30 * 1000 * 1000)).toBe(true);
    });
    test('a 3 minute 48 kHz stereo song is over the limit as WAV, under it at 22050 Hz mono', () => {
        const before = wavByteLength(180 * 48000, 2);
        const after = wavByteLength(180 * 22050, 1);
        expect(before).toBeGreaterThan(30 * 1000 * 1000);
        expect(after).toBeLessThan(SOUND_BYTE_LIMIT);
        expect(shouldTellUser(before, after)).toBe(true);
    });
    test('the user is only told when the sound was big enough to matter', () => {
        expect(shouldTellUser(wavByteLength(10 * 48000, 2), wavByteLength(10 * 22050, 1))).toBe(false);
        expect(shouldTellUser(SOUND_BYTE_LIMIT + 10, SOUND_BYTE_LIMIT + 10)).toBe(false);
    });
});

describe('resampleMonoLinear', () => {
    const buffer = (channels, sampleRate) => ({
        numberOfChannels: channels.length,
        sampleRate,
        length: channels[0].length,
        duration: channels[0].length / sampleRate,
        getChannelData: c => channels[c]
    });
    test('mixes channels and keeps the length in seconds', () => {
        const left = new Float32Array(48000).fill(1);
        const right = new Float32Array(48000).fill(0);
        const out = resampleMonoLinear(buffer([left, right], 48000), 22050, 22050);
        expect(out.length).toBe(22050);
        expect(out[0]).toBeCloseTo(0.5);
        expect(out[22049]).toBeCloseTo(0.5);
    });
    test('interpolates between samples', () => {
        const ramp = Float32Array.from([0, 1, 2, 3]);
        const out = resampleMonoLinear(buffer([ramp], 4), 8, 8);
        expect(Array.from(out.slice(0, 7))).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3]);
    });
});

describe('prepareUploadedSound', () => {
    const decodedSong = () => {
        const length = 180 * 48000;
        const channel = new Float32Array(length);
        return {
            numberOfChannels: 2,
            sampleRate: 48000,
            length,
            duration: 180,
            getChannelData: () => channel
        };
    };
    const wavInfo = data => {
        const view = new DataView(data);
        return {channels: view.getUint16(22, true), sampleRate: view.getUint32(24, true), bytes: data.byteLength};
    };

    beforeEach(() => mockDecode.mockReset());

    test('MP3 and small WAV are kept as they are, without decoding', async () => {
        const file = new ArrayBuffer(100);
        expect(await prepareUploadedSound(file, 'audio/mpeg')).toEqual({data: file, format: 'mp3', madeSmaller: false});
        expect(await prepareUploadedSound(file, 'audio/wav')).toEqual({data: file, format: 'wav', madeSmaller: false});
        expect(mockDecode).not.toHaveBeenCalled();
    });

    test('a long OGG becomes 22050 Hz mono WAV of the same length, and the user is told', async () => {
        mockDecode.mockResolvedValue(decodedSong());
        const result = await prepareUploadedSound(new ArrayBuffer(3 * 1000 * 1000), 'audio/ogg');
        expect(result.format).toBe('wav');
        expect(result.madeSmaller).toBe(true);
        const info = wavInfo(result.data);
        expect(info).toEqual({channels: 1, sampleRate: 22050, bytes: 44 + (180 * 22050 * 2)});
        expect(info.bytes).toBeLessThan(SOUND_BYTE_LIMIT);
    });

    test('a big WAV is shrunk too', async () => {
        mockDecode.mockResolvedValue(decodedSong());
        const result = await prepareUploadedSound(new ArrayBuffer(wavByteLength(180 * 48000, 2)), 'audio/wav');
        expect(wavInfo(result.data).sampleRate).toBe(22050);
        expect(result.madeSmaller).toBe(true);
    });

    test('a big WAV the browser cannot decode is kept; another format that fails is an error', async () => {
        mockDecode.mockRejectedValue(new Error('EncodingError'));
        const big = new ArrayBuffer(SOUND_BYTE_LIMIT + 1);
        expect(await prepareUploadedSound(big, 'audio/wav')).toEqual({data: big, format: 'wav', madeSmaller: false});
        await expect(prepareUploadedSound(new ArrayBuffer(10), 'audio/ogg')).rejects.toThrow('EncodingError');
    });
});
