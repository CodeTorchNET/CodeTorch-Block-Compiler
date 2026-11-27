import * as Y from 'yjs';

jest.mock('../../../src/addons/addons/collaboration/helpers/helper.js', () => ({
    uploadCollaborationAssetResult: jest.fn(),
    isStored: jest.requireActual('../../../src/addons/addons/collaboration/helpers/assetUpload.js').isStored,
    reportUnstoredAssetsToUser: jest.fn(),
    serializeSoundForYjs: sound => {
        const Yjs = jest.requireActual('yjs');
        const map = new Yjs.Map();
        map.set('id', sound.id);
        map.set('md5ext', sound.md5);
        return map;
    }
}));

/* eslint-disable import/first */
import * as constants from '../../../src/addons/addons/collaboration/helpers/constants.js';
import * as helper from '../../../src/addons/addons/collaboration/helpers/helper.js';
import {handleLocalSoundChange} from '../../../src/addons/addons/collaboration/helpers/soundSync.js';
import {AssetUploadError} from '../../../src/lib/ct-save-errors';
/* eslint-enable import/first */

const setup = sound => {
    const ydoc = new Y.Doc();
    const target = {id: 'sprite', getSounds: () => [sound]};
    Object.assign(constants.mutableRefs, {
        ydoc,
        vm: {runtime: {getTargetById: id => (id === 'sprite' ? target : null)}},
        sharedSounds: ydoc.getMap('sounds'),
        sharedSoundData: ydoc.getMap('soundData'),
        isInitialRoomSync: false
    });
    return ydoc;
};

const newSong = () => ({
    id: 'song', name: 'my song', md5: 'aaa.wav', assetId: 'aaa',
    asset: {assetId: 'aaa', dataFormat: 'wav', clean: false}
});

describe('a sound added in a room', () => {
    beforeEach(() => jest.clearAllMocks());

    test('is not put in the room when its file did not upload, and the person is told', async () => {
        const sound = newSong();
        setup(sound);
        const error = new AssetUploadError(400, 'Asset size exceeds 10MB limit.');
        helper.uploadCollaborationAssetResult.mockResolvedValue({ok: false, error});
        await handleLocalSoundChange('sprite', ['add', 'song', sound]);
        const data = constants.mutableRefs.sharedSoundData.get('sprite');
        expect(data ? data.has('song') : false).toBe(false);
        const order = constants.mutableRefs.sharedSounds.get('sprite');
        expect(order ? order.toArray() : []).toEqual([]);
        expect(helper.reportUnstoredAssetsToUser).toHaveBeenCalledWith([{asset: sound.asset, error}]);
    });

    test('is put in the room once its file uploaded', async () => {
        const sound = newSong();
        setup(sound);
        helper.uploadCollaborationAssetResult.mockResolvedValue({ok: true, error: null});
        await handleLocalSoundChange('sprite', ['add', 'song', sound]);
        expect(constants.mutableRefs.sharedSoundData.get('sprite').has('song')).toBe(true);
        expect(constants.mutableRefs.sharedSounds.get('sprite').toArray()).toEqual(['song']);
        expect(helper.reportUnstoredAssetsToUser).not.toHaveBeenCalled();
    });

    test('a sound already on the server is shared even if re-uploading it failed', async () => {
        const sound = newSong();
        sound.asset.clean = true;
        setup(sound);
        helper.uploadCollaborationAssetResult.mockResolvedValue({ok: false, error: new AssetUploadError(null, null)});
        await handleLocalSoundChange('sprite', ['add', 'song', sound]);
        expect(constants.mutableRefs.sharedSoundData.get('sprite').has('song')).toBe(true);
    });
});
