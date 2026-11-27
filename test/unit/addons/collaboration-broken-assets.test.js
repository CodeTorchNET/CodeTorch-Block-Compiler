import * as Y from 'yjs';
import {
    serializeCostumeForYjs,
    serializeSoundForYjs
} from '../../../src/addons/addons/collaboration/helpers/helper.js';

const read = map => {
    const doc = new Y.Doc();
    doc.getMap('root').set('item', map);
    return doc.getMap('root').get('item').toJSON();
};

describe('the room names the original file of a sound or costume that could not load', () => {
    test('sound', () => {
        const sound = {
            id: 's', name: 'song', assetId: 'placeholder', md5: 'placeholder.wav', dataFormat: 'wav',
            format: '', rate: 48000, sampleCount: 1,
            broken: {assetId: 'orig', md5: 'orig.mp3', dataFormat: 'mp3', format: '', rate: 44100, sampleCount: 7276500}
        };
        const map = read(serializeSoundForYjs(sound));
        expect(map).toEqual({
            id: 's', name: 'song', assetId: 'orig', dataFormat: 'mp3', md5ext: 'orig.mp3',
            format: '', rate: 44100, sampleCount: 7276500
        });
    });

    test('costume', () => {
        const costume = {
            id: 'c', name: 'hero', assetId: 'placeholder', md5: 'placeholder.png', dataFormat: 'png',
            rotationCenterX: 0, rotationCenterY: 0, bitmapResolution: 1,
            broken: {
                assetId: 'orig', md5: 'orig.png', dataFormat: 'png',
                rotationCenterX: 480, rotationCenterY: 360, bitmapResolution: 2
            }
        };
        const map = read(serializeCostumeForYjs(costume));
        expect(map).toMatchObject({
            assetId: 'orig', md5ext: 'orig.png', rotationCenterX: 480, rotationCenterY: 360, bitmapResolution: 2
        });
    });

    test('a sound that loaded is unchanged', () => {
        const sound = {id: 's', name: 'n', assetId: 'a', md5: 'a.wav', dataFormat: 'wav', rate: 1, sampleCount: 2};
        expect(read(serializeSoundForYjs(sound))).toMatchObject({assetId: 'a', md5ext: 'a.wav'});
    });
});
