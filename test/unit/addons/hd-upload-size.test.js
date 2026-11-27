import {hdEmbedSize, HD_MAX_SCALE} from '../../../src/lib/ct-hd-upload-size.js';

describe('HD upload embed size', () => {
    test('a huge photo fitted to the stage is kept at a few times its shown size', () => {
        expect(hdEmbedSize({width: 4000, height: 4000}, {width: 360, height: 360}))
            .toEqual({width: 360 * HD_MAX_SCALE, height: 360 * HD_MAX_SCALE});
    });

    test('keeps the aspect ratio', () => {
        const size = hdEmbedSize({width: 6000, height: 3000}, {width: 480, height: 240});
        expect(size).toEqual({width: 1920, height: 960});
    });

    test('a picture already small enough is untouched', () => {
        expect(hdEmbedSize({width: 1000, height: 800}, {width: 450, height: 360})).toEqual({width: 1000, height: 800});
    });

    test('original size mode (shown at full size) is untouched', () => {
        expect(hdEmbedSize({width: 4000, height: 3000}, {width: 4000, height: 3000})).toEqual({width: 4000, height: 3000});
    });

    test('never makes a picture bigger', () => {
        expect(hdEmbedSize({width: 100, height: 100}, {width: 480, height: 480})).toEqual({width: 100, height: 100});
    });
});
