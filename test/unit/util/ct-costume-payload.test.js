jest.mock('../../../src/lib/backpack/thumbnail', () => ({
    __esModule: true,
    default: () => Promise.resolve('thumb')
}));
jest.mock('../../../src/lib/get-costume-url', () => ({
    __esModule: true,
    default: asset => `url-of-${asset.assetId}`
}));

import * as costumePayloadModule from '../../../src/lib/backpack/costume-payload';

const costumePayload = costumePayloadModule.default;

const asset = (assetId, bytes, dataFormat, contentType) => ({
    assetId,
    dataFormat,
    data: new Uint8Array(bytes),
    assetType: {contentType}
});

const placeholderSvg = () => asset('placeholder', [60, 115, 118, 103, 47, 62], 'svg', 'image/svg+xml');
const placeholderPng = () => asset('placeholder', [137, 80, 78, 71, 0, 0], 'png', 'image/png');

const vm = {
    getExportedCostume: costume => (costume.dataFormat === 'svg' ?
        Uint8Array.from([...costume.asset.data, 33]) :
        costume.asset.data),
    getExportedCostumeBase64: costume => Buffer.from(vm.getExportedCostume(costume)).toString('base64')
};

const decodeBody = body => [...Buffer.from(body, 'base64')];

describe('costumePayload', () => {
    let alertSpy;
    beforeEach(() => {
        alertSpy = jest.fn();
        global.alert = alertSpy;
    });
    afterEach(() => {
        delete global.alert;
    });

    test('a healthy SVG is stored as the editor exports it', async () => {
        const costume = {name: 'cat', dataFormat: 'svg', asset: asset('a', [1, 2, 3], 'svg', 'image/svg+xml')};
        const payload = await costumePayload(costume, vm);
        expect(payload.type).toBe('costume');
        expect(payload.mime).toBe('image/svg+xml');
        expect(decodeBody(payload.body)).toEqual([1, 2, 3, 33]);
        expect(payload.thumbnail).toBe('thumb');
    });

    test('a healthy PNG and JPG keep their bytes and mime', async () => {
        const png = {name: 'p', dataFormat: 'png', asset: asset('p', [9, 8], 'png', 'image/png')};
        const jpg = {name: 'j', dataFormat: 'jpg', asset: asset('j', [7, 6], 'jpg', 'image/png')};
        const pngPayload = await costumePayload(png, vm);
        const jpgPayload = await costumePayload(jpg, vm);
        expect(pngPayload.mime).toBe('image/png');
        expect(decodeBody(pngPayload.body)).toEqual([9, 8]);
        expect(jpgPayload.mime).toBe('image/jpeg');
        expect(decodeBody(jpgPayload.body)).toEqual([7, 6]);
    });

    test('a missing costume is refused instead of storing the placeholder', async () => {
        const costume = {
            name: 'gone',
            dataFormat: 'svg',
            asset: placeholderSvg(),
            broken: {assetId: 'orig', md5: 'orig.svg', asset: null, dataFormat: 'svg'}
        };
        await expect(costumePayload(costume, vm)).rejects.toMatchObject({code: 'COSTUME_NOT_LOADED'});
        expect(alertSpy).not.toHaveBeenCalled();
    });

    test('an undecodable costume keeps its original file, byte for byte', async () => {
        const original = asset('orig', [137, 80, 78, 71, 72, 101, 114, 101], 'png', 'image/png');
        const costume = {
            name: 'broken png',
            dataFormat: 'png',
            asset: placeholderPng(),
            broken: {assetId: 'orig', md5: 'orig.png', asset: original, dataFormat: 'png'}
        };
        const payload = await costumePayload(costume, vm);
        expect(payload.mime).toBe('image/png');
        expect(decodeBody(payload.body)).toEqual([137, 80, 78, 71, 72, 101, 114, 101]);
        expect(payload.thumbnail).toBe('thumb');
    });

    test('an undecodable SVG is not rewritten (no rotation center appended)', async () => {
        const original = asset('orig', [60, 104, 101, 114, 101, 0xff], 'svg', 'image/svg+xml');
        const costume = {
            name: 'broken svg',
            dataFormat: 'svg',
            asset: placeholderSvg(),
            broken: {assetId: 'orig', md5: 'orig.svg', asset: original, dataFormat: 'svg'}
        };
        const payload = await costumePayload(costume, vm);
        expect(payload.mime).toBe('image/svg+xml');
        expect(decodeBody(payload.body)).toEqual([60, 104, 101, 114, 101, 0xff]);
    });
});

describe('costumeFile (costume tab export)', () => {
    const {costumeFile} = costumePayloadModule;

    test('exists', () => {
        expect(typeof costumeFile).toBe('function');
    });

    test('a missing costume has no file', () => {
        const costume = {
            dataFormat: 'png',
            asset: placeholderPng(),
            broken: {asset: null, dataFormat: 'png'}
        };
        expect(costumeFile(costume, vm)).toBeNull();
    });

    test('an undecodable costume exports its original file', () => {
        const original = asset('orig', [1, 1, 2, 3, 5], 'jpg', 'image/png');
        const costume = {
            dataFormat: 'jpg',
            asset: placeholderPng(),
            broken: {asset: original, dataFormat: 'jpg'}
        };
        const file = costumeFile(costume, vm);
        expect([...file.data]).toEqual([1, 1, 2, 3, 5]);
        expect(file.dataFormat).toBe('jpg');
        expect(file.mime).toBe('image/jpeg');
    });

    test('a healthy costume exports what the editor exports', () => {
        const costume = {dataFormat: 'svg', asset: asset('a', [4, 5], 'svg', 'image/svg+xml')};
        const file = costumeFile(costume, vm);
        expect([...file.data]).toEqual([4, 5, 33]);
        expect(file.dataFormat).toBe('svg');
        expect(file.mime).toBe('image/svg+xml');
    });
});
