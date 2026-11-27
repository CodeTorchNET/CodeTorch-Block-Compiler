import {
    cacheBackpackAsset,
    formatForMime,
    markUploaded,
    needsUpload,
    resetPending
} from '../../../src/lib/ct-backpack-assets';
import {uploadDirtyAssets} from '../../../src/lib/ct-asset-upload';

const DataFormat = {SVG: 'svg', PNG: 'png', JPG: 'jpg', MP3: 'mp3', WAV: 'wav'};
const Sound = {name: 'Sound', runtimeFormat: 'wav'};
const ImageBitmap = {name: 'ImageBitmap', runtimeFormat: 'png'};

const makeStorage = () => ({
    DataFormat,
    builtinHelper: {_store: jest.fn()}
});

beforeEach(resetPending);

describe('cacheBackpackAsset', () => {
    test('an MP3 is cached and named as an MP3, not as a WAV', () => {
        const storage = makeStorage();
        const data = new Uint8Array([0xff, 0xfb]);
        expect(cacheBackpackAsset(storage, Sound, 'audio/mp3', data, 'abc')).toBe('abc.mp3');
        expect(storage.builtinHelper._store).toHaveBeenCalledWith(Sound, 'mp3', data, 'abc');
    });

    test('a JPEG costume is named as a JPEG', () => {
        expect(cacheBackpackAsset(makeStorage(), ImageBitmap, 'image/jpeg', new Uint8Array(1), 'j'))
            .toBe('j.jpg');
    });

    test('an unknown MIME type falls back to the asset type\'s runtime format', () => {
        expect(formatForMime('audio/ogg', makeStorage())).toBe(null);
        expect(cacheBackpackAsset(makeStorage(), Sound, '', new Uint8Array(1), 'w')).toBe('w.wav');
    });
});

describe('backpack assets are uploaded by the next save', () => {
    const loaded = (assetId, dataFormat) => ({assetId, dataFormat, clean: true});

    test('a clean asset that came out of the backpack still needs uploading, once', () => {
        cacheBackpackAsset(makeStorage(), Sound, 'audio/mp3', new Uint8Array(1), 'song');
        const asset = loaded('song', 'mp3');
        expect(needsUpload(asset)).toBe(true);
        expect(needsUpload(loaded('other', 'mp3'))).toBe(false);
        markUploaded(asset);
        expect(needsUpload(asset)).toBe(false);
    });

    test('uploadDirtyAssets uploads it although it is clean', async () => {
        cacheBackpackAsset(makeStorage(), Sound, 'audio/mp3', new Uint8Array(1), 'song');
        const fromBackpack = loaded('song', 'mp3');
        const fromServer = loaded('old', 'wav');
        const upload = jest.fn(() => Promise.resolve({status: 'ok'}));
        await uploadDirtyAssets({}, [fromBackpack, fromServer], {targets: []}, upload);
        expect(upload).toHaveBeenCalledTimes(1);
        expect(upload.mock.calls[0][1]).toBe(fromBackpack);
        expect(needsUpload(fromBackpack)).toBe(false);
    });

    test('if that upload fails the save fails, naming the file', async () => {
        cacheBackpackAsset(makeStorage(), Sound, 'audio/mp3', new Uint8Array(1), 'song');
        const err = await uploadDirtyAssets({}, [loaded('song', 'mp3')], {targets: []},
            () => Promise.reject(new Error('offline'))).catch(e => e);
        expect(err.name).toBe('AssetsNotSavedError');
        expect(needsUpload(loaded('song', 'mp3'))).toBe(true);
    });
});
