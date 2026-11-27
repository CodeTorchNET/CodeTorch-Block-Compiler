import {getUploadConfig, uploadAsset, uploadDirtyAssets} from '../../../src/lib/ct-asset-upload';
import {AssetUploadError} from '../../../src/lib/ct-save-errors';

const SOUND = {name: 'Sound'};

const makeStorage = () => ({
    webHelper: {
        stores: [{
            types: ['Sound'],
            update: asset => ({
                method: 'post',
                headers: {Authorization: 'Bearer t'},
                url: `https://assets.example/${asset.assetId}.${asset.dataFormat}`,
                withCredentials: true
            })
        }]
    },
    builtinHelper: {_store: jest.fn()},
    store: jest.fn(() => Promise.reject(new Error('No appropriate stores')))
});

const asset = (assetType = SOUND) => ({assetType, dataFormat: 'wav', data: new Uint8Array([1, 2]), assetId: 'abc'});

const response = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body))
});

describe('uploadAsset', () => {
    test('sends what the storage store would and caches on success', async () => {
        const storage = makeStorage();
        const fetchFn = jest.fn(() => Promise.resolve(response(200, {status: 'ok'})));
        await expect(uploadAsset(storage, asset(), fetchFn)).resolves.toEqual({status: 'ok'});
        const [url, options] = fetchFn.mock.calls[0];
        expect(url).toBe('https://assets.example/abc.wav');
        expect(options.method).toBe('post');
        expect(options.credentials).toBe('include');
        expect(options.headers.Authorization).toBe('Bearer t');
        expect(storage.builtinHelper._store).toHaveBeenCalled();
    });

    test('keeps status and server message of a refusal', async () => {
        const fetchFn = () => Promise.resolve(response(400, {
            error_code: 'bad_request', message: 'Asset size exceeds 25MB limit.'
        }));
        const err = await uploadAsset(makeStorage(), asset(), fetchFn).catch(e => e);
        expect(err).toBeInstanceOf(AssetUploadError);
        expect(err.status).toBe(400);
        expect(err.serverMessage).toBe('Asset size exceeds 25MB limit.');
    });

    test('a non-JSON refusal keeps the status', async () => {
        const fetchFn = () => Promise.resolve(response(413, '<html>Too Large</html>'));
        const err = await uploadAsset(makeStorage(), asset(), fetchFn).catch(e => e);
        expect(err.status).toBe(413);
        expect(err.serverMessage).toBe(null);
    });

    test('a 200 without status ok is a failure', async () => {
        const fetchFn = () => Promise.resolve(response(200, {code: 'Forbidden'}));
        const err = await uploadAsset(makeStorage(), asset(), fetchFn).catch(e => e);
        expect(err).toBeInstanceOf(AssetUploadError);
        expect(err.serverMessage).toBe('Forbidden');
    });

    test('network failures are retried, then reported without a status', async () => {
        jest.useFakeTimers();
        const fetchFn = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
        const promise = uploadAsset(makeStorage(), asset(), fetchFn).catch(e => e);
        for (let i = 0; i < 5; i++) {
            await Promise.resolve();
            jest.runAllTimers();
            await Promise.resolve();
        }
        const err = await promise;
        jest.useRealTimers();
        expect(fetchFn).toHaveBeenCalledTimes(3);
        expect(err).toBeInstanceOf(AssetUploadError);
        expect(err.status).toBe(null);
    });

    test('without a web store, falls back to storage.store', async () => {
        const storage = makeStorage();
        expect(getUploadConfig(storage, asset({name: 'Font'}))).toBe(null);
        await expect(uploadAsset(storage, asset({name: 'Font'}), jest.fn())).rejects.toThrow('No appropriate stores');
        expect(storage.store).toHaveBeenCalled();
    });
});

describe('uploadDirtyAssets', () => {
    const runtime = {
        targets: [{
            isOriginal: true,
            isStage: false,
            sprite: {
                name: 'Boss',
                costumes: [],
                sounds: [{name: 'theme song', assetId: 'big'}, {name: 'roar', assetId: 'ok'}]
            }
        }]
    };

    test('tries every dirty asset, marks the good ones clean, names the failed ones', async () => {
        const assets = [
            {assetId: 'big', clean: false},
            {assetId: 'ok', clean: false},
            {assetId: 'old', clean: true}
        ];
        const upload = jest.fn((storage, a) => (a.assetId === 'big' ?
            Promise.reject(new AssetUploadError(400, 'Asset size exceeds 10MB limit.')) :
            Promise.resolve({status: 'ok'})));
        const err = await uploadDirtyAssets({}, assets, runtime, upload).catch(e => e);
        expect(upload).toHaveBeenCalledTimes(2);
        expect(assets.map(a => a.clean)).toEqual([false, true, true]);
        expect(err.name).toBe('AssetsNotSavedError');
        expect(err.summary.lines).toEqual([{
            assetId: 'big',
            reason: 'tooBig',
            limit: '10 MB',
            uses: [{kind: 'sound', isStage: false, targetName: 'Boss', assetName: 'theme song'}],
            moreUses: 0
        }]);
    });

    test('resolves when everything uploads, including a synchronous throw turning into a failure', async () => {
        await expect(uploadDirtyAssets({}, [{assetId: 'ok', clean: false}], runtime,
            () => Promise.resolve())).resolves.toBeUndefined();
        const err = await uploadDirtyAssets({}, [{assetId: 'ok', clean: false}], runtime, () => {
            throw new Error('boom');
        }).catch(e => e);
        expect(err.summary.lines[0].reason).toBe('other');
    });
});
