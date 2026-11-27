import {
    isStored,
    reportUnstoredAssets,
    uploadRoomAsset
} from '../../../src/addons/addons/collaboration/helpers/assetUpload';
import {cacheBackpackAsset, resetPending} from '../../../src/lib/ct-backpack-assets';
import {AssetUploadError} from '../../../src/lib/ct-save-errors';

const Sound = {name: 'Sound', contentType: 'audio/mpeg', runtimeFormat: 'wav'};

const runtimeWith = (targets = []) => ({
    targets,
    storage: {
        projectToken: 'cached',
        getProjectToken: jest.fn(() => Promise.resolve('fresh'))
    }
});

const song = (clean = false) => ({
    assetType: Sound, assetId: 'd41d8cd98f00b204e9800998ecf8427e', dataFormat: 'mp3',
    data: new Uint8Array(12 * 1024 * 1024), clean
});

const response = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body))
});

const options = {apiHostURL: 'https://api.example', roomUUID: 'room-1'};

beforeEach(resetPending);

describe('uploadRoomAsset', () => {
    test('posts the file to the room\'s asset upload with the project token', async () => {
        const fetchFn = jest.fn(() => Promise.resolve(response(200, {status: 'ok'})));
        const result = await uploadRoomAsset(runtimeWith(), song(), options, fetchFn);
        expect(result).toEqual({ok: true, error: null});
        const [url, request] = fetchFn.mock.calls[0];
        expect(url).toBe('https://api.example/v1/projects/blocks/assets/' +
            'd41d8cd98f00b204e9800998ecf8427e.mp3?collaboration=true&room=room-1');
        expect(request.method).toBe('POST');
        expect(request.headers.Authorization).toBe('Bearer fresh');
        expect(request.keepalive).toBeUndefined();
    });

    test('a refusal keeps the server\'s reason (a 12 MB song over the 10 MB limit)', async () => {
        const fetchFn = () => Promise.resolve(response(400, {message: 'Asset size exceeds 10MB limit.'}));
        const result = await uploadRoomAsset(runtimeWith(), song(), options, fetchFn);
        expect(result.ok).toBe(false);
        expect(result.error).toBeInstanceOf(AssetUploadError);
        expect(result.error.status).toBe(400);
        expect(result.error.serverMessage).toBe('Asset size exceeds 10MB limit.');
    });

    test('a 2xx without status ok is a failure, never resolves as stored', async () => {
        const fetchFn = () => Promise.resolve(response(200, {code: 'nope'}));
        const result = await uploadRoomAsset(runtimeWith(), song(), options, fetchFn);
        expect(result.ok).toBe(false);
    });

    test('no asset or no token is a failure without a request', async () => {
        const fetchFn = jest.fn();
        expect((await uploadRoomAsset(runtimeWith(), null, options, fetchFn)).ok).toBe(false);
        const runtime = runtimeWith();
        runtime.storage.getProjectToken = () => Promise.resolve(null);
        expect((await uploadRoomAsset(runtime, song(), options, fetchFn)).ok).toBe(false);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    test('an urgent small upload uses the cached token and keepalive', async () => {
        const fetchFn = jest.fn(() => Promise.resolve(response(200, {status: 'ok'})));
        const small = Object.assign(song(), {data: new Uint8Array(100)});
        await uploadRoomAsset(runtimeWith(), small, Object.assign({urgent: true}, options), fetchFn);
        const [, request] = fetchFn.mock.calls[0];
        expect(request.headers.Authorization).toBe('Bearer cached');
        expect(request.keepalive).toBe(true);
    });

    test('a token that expired (401) is swapped for a fresh one from the page, once', async () => {
        const storage = {
            projectToken: 'expired',
            getProjectToken () {
                return Promise.resolve(this.projectToken);
            },
            loadAccessToken: jest.fn(() => {
                storage.projectToken = 'fresh';
                return Promise.resolve({token: 'fresh'});
            })
        };
        const sent = [];
        const fetchFn = jest.fn();
        fetchFn.mockImplementationOnce((url, request) => {
            sent.push(request.headers.Authorization);
            return Promise.resolve(response(401, {message: 'token expired'}));
        }).mockImplementationOnce((url, request) => {
            sent.push(request.headers.Authorization);
            return Promise.resolve(response(200, {status: 'ok'}));
        });
        const result = await uploadRoomAsset({targets: [], storage}, song(), options, fetchFn);
        expect(result).toEqual({ok: true, error: null});
        expect(sent).toEqual(['Bearer expired', 'Bearer fresh']);
        expect(storage.loadAccessToken).toHaveBeenCalledWith(expect.objectContaining({refresh: true}));

        storage.projectToken = 'expired';
        fetchFn.mockImplementation(() => Promise.resolve(response(401, {message: 'token expired'})));
        const again = await uploadRoomAsset({targets: [], storage}, song(), options, fetchFn);
        expect(again.ok).toBe(false);
        expect(again.error.status).toBe(401);
        expect(fetchFn).toHaveBeenCalledTimes(4);
    });
});

describe('isStored', () => {
    test('a new file whose upload failed must not be put in the room', () => {
        expect(isStored({ok: false}, song(false))).toBe(false);
        expect(isStored({ok: true}, song(false))).toBe(true);
    });

    test('a file already on the server is fine even if re-uploading it failed', () => {
        expect(isStored({ok: false}, song(true))).toBe(true);
    });

    test('a file from the backpack loads as clean but is not on the server', () => {
        cacheBackpackAsset({DataFormat: {MP3: 'mp3'}, builtinHelper: {_store () {}}}, Sound, 'audio/mp3',
            new Uint8Array(1), 'd41d8cd98f00b204e9800998ecf8427e');
        expect(isStored({ok: false}, song(true))).toBe(false);
    });
});

describe('reportUnstoredAssets', () => {
    test('shows the save-error alert naming the sound and the limit', () => {
        const asset = song();
        const runtime = runtimeWith([{
            isOriginal: true,
            isStage: false,
            sprite: {name: 'Sprite1', costumes: [], sounds: [{name: 'my song', assetId: asset.assetId, asset}]}
        }]);
        const dispatch = jest.fn();
        reportUnstoredAssets(runtime, [{asset, error: new AssetUploadError(400, 'Asset size exceeds 10MB limit.')}],
            dispatch);
        expect(dispatch).toHaveBeenCalledTimes(1);
        const action = dispatch.mock.calls[0][0];
        expect(action.alertId).toBe('ctAssetSaveError');
        expect(action.data.summary.lines[0]).toMatchObject({
            reason: 'tooBig',
            limit: '10 MB',
            uses: [{kind: 'sound', targetName: 'Sprite1', assetName: 'my song'}]
        });
    });

    test('nothing to report, or no redux, does nothing', () => {
        const dispatch = jest.fn();
        reportUnstoredAssets(runtimeWith(), [], dispatch);
        expect(dispatch).not.toHaveBeenCalled();
        expect(() => reportUnstoredAssets(runtimeWith(), [{asset: song(), error: null}], null)).not.toThrow();
    });
});
