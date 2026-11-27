import xhr from 'xhr';
import storage from '../../../src/lib/storage';
import saveProjectToServer from '../../../src/lib/save-project-to-server';
import {refreshProjectToken} from '../../../src/lib/ct-token-refresh';
import {uploadAsset, uploadDirtyAssets} from '../../../src/lib/ct-asset-upload';
import {AssetUploadError} from '../../../src/lib/ct-save-errors';

jest.mock('xhr', () => jest.fn());
jest.mock('../../../src/lib/storage', () => ({
    __esModule: true,
    default: {
        CTprojectHost: 'https://api.example/v1/projects/blocks',
        projectToken: 'expired',
        getProjectToken () {
            return Promise.resolve(this.projectToken);
        },
        loadAccessToken: jest.fn()
    }
}));

/**
 * Make storage.loadAccessToken answer like the page would: with `token`, or not at all (rejects the way the timeout does).
 * @param {?string} token The token the page hands out, or null for no answer
 */
const pageGives = token => {
    storage.loadAccessToken.mockImplementation(() => {
        if (token === null) return Promise.reject(new Error('auth-timeout'));
        storage.projectToken = token;
        return Promise.resolve({token, username: 'u', accessKey: null});
    });
};

const saved = {statusCode: 200, body: JSON.stringify({'content-name': 7})};
const unauthorized = {statusCode: 401, body: JSON.stringify({message: 'token expired'})};

beforeEach(() => {
    storage.projectToken = 'expired';
    storage.loadAccessToken.mockReset();
    xhr.mockReset();
});

describe('refreshProjectToken', () => {
    test('asks the page for a fresh token, saying the old one was refused', async () => {
        pageGives('fresh');
        await expect(refreshProjectToken(storage, 'expired')).resolves.toBe('fresh');
        expect(storage.loadAccessToken).toHaveBeenCalledWith(expect.objectContaining({refresh: true}));
        expect(storage.loadAccessToken.mock.calls[0][0].timeoutMs).toBeGreaterThan(0);
    });

    test('many refused requests at once share one ask', async () => {
        pageGives('fresh');
        const tokens = await Promise.all([1, 2, 3].map(() => refreshProjectToken(storage, 'expired')));
        expect(tokens).toEqual(['fresh', 'fresh', 'fresh']);
        expect(storage.loadAccessToken).toHaveBeenCalledTimes(1);
    });

    test('a request refused after another already got a new token just uses it', async () => {
        storage.projectToken = 'fresh';
        await expect(refreshProjectToken(storage, 'expired')).resolves.toBe('fresh');
        expect(storage.loadAccessToken).not.toHaveBeenCalled();
    });

    test('no new token when the page gives back the same one or does not answer', async () => {
        pageGives('expired');
        await expect(refreshProjectToken(storage, 'expired')).resolves.toBe(null);
        pageGives(null);
        await expect(refreshProjectToken(storage, 'expired')).resolves.toBe(null);
        pageGives('fresh');
        await expect(refreshProjectToken(storage, 'expired')).resolves.toBe('fresh');
    });
});

describe('a save refused because the token expired', () => {
    let sentWith;
    const answer = res => (opts, cb) => {
        sentWith.push(opts.headers.Authorization);
        cb(null, res);
    };
    const authHeaders = () => sentWith;
    beforeEach(() => {
        sentWith = [];
    });

    test('is sent again with a fresh token and succeeds', async () => {
        pageGives('fresh');
        xhr.mockImplementationOnce(answer(unauthorized))
            .mockImplementationOnce(answer(saved));
        const result = await saveProjectToServer(7, '{}', {});
        expect(result.id).toBe(7);
        expect(authHeaders()).toEqual(['Bearer expired', 'Bearer fresh']);
        xhr.mockImplementationOnce(answer(saved));
        await saveProjectToServer(7, '{}', {});
        expect(authHeaders()[2]).toBe('Bearer fresh');
        expect(storage.loadAccessToken).toHaveBeenCalledTimes(1);
    });

    test('is sent again only once', async () => {
        pageGives('fresh');
        xhr.mockImplementation((opts, cb) => cb(null, unauthorized));
        await expect(saveProjectToServer(7, '{}', {})).rejects.toBe(401);
        expect(xhr).toHaveBeenCalledTimes(2);
    });

    test('fails as before when no fresh token can be had', async () => {
        pageGives(null);
        xhr.mockImplementation((opts, cb) => cb(null, unauthorized));
        await expect(saveProjectToServer(7, '{}', {})).rejects.toBe(401);
        expect(xhr).toHaveBeenCalledTimes(1);
    });

    test('other refusals do not ask for a token', async () => {
        xhr.mockImplementation((opts, cb) => cb(null, {statusCode: 500, body: ''}));
        await expect(saveProjectToServer(7, '{}', {})).rejects.toBe(500);
        expect(storage.loadAccessToken).not.toHaveBeenCalled();
    });
});

describe('an asset upload refused because the token expired', () => {
    const SOUND = {name: 'Sound'};
    const assetStorage = () => Object.assign(Object.create(storage), {
        webHelper: {
            stores: [{
                types: ['Sound'],
                update: asset => ({
                    method: 'post',
                    headers: {Authorization: `Bearer ${storage.projectToken}`},
                    url: `https://assets.example/${asset.assetId}.${asset.dataFormat}`,
                    withCredentials: true
                })
            }]
        },
        builtinHelper: {_store: jest.fn()}
    });
    const asset = id => ({assetType: SOUND, dataFormat: 'wav', data: new Uint8Array([1]), assetId: id, clean: false});
    const response = status => ({
        ok: status === 200,
        status,
        text: () => Promise.resolve(JSON.stringify(status === 200 ? {status: 'ok'} : {message: 'token expired'}))
    });
    test('is sent again with a fresh token', async () => {
        pageGives('fresh');
        const fetchFn = jest.fn((url, options) => Promise.resolve(
            response(options.headers.Authorization === 'Bearer fresh' ? 200 : 401)));
        await expect(uploadAsset(assetStorage(), asset('a'), fetchFn)).resolves.toEqual({status: 'ok'});
        expect(fetchFn.mock.calls.map(c => c[1].headers.Authorization)).toEqual(['Bearer expired', 'Bearer fresh']);
    });

    test('a whole save\'s uploads share one ask for a token', async () => {
        pageGives('fresh');
        const fetchFn = jest.fn((url, options) => Promise.resolve(
            response(options.headers.Authorization === 'Bearer fresh' ? 200 : 401)));
        const upload = (s, a) => uploadAsset(s, a, fetchFn);
        await uploadDirtyAssets(assetStorage(), [asset('a'), asset('b'), asset('c')], {targets: []}, upload);
        expect(storage.loadAccessToken).toHaveBeenCalledTimes(1);
    });

    test('still fails with the 401 when the fresh token is refused too', async () => {
        pageGives('fresh');
        const fetchFn = jest.fn(() => Promise.resolve(response(401)));
        const err = await uploadAsset(assetStorage(), asset('a'), fetchFn).catch(e => e);
        expect(err).toBeInstanceOf(AssetUploadError);
        expect(err.status).toBe(401);
        expect(fetchFn).toHaveBeenCalledTimes(2);
    });
});
