import {AssetUploadError, AssetsNotSavedError, buildAssetFailureSummary} from './ct-save-errors';
import log from './log';
import {markUploaded, needsUpload} from './ct-backpack-assets';
import {bearerToken, refreshProjectToken} from './ct-token-refresh';

const MAX_CONCURRENT = 16;
const NETWORK_RETRIES = 2;
const RETRY_DELAY_MS = 3000;

let running = 0;
const waiting = [];

const runLimited = task => new Promise((resolve, reject) => {
    const start = () => {
        running++;
        Promise.resolve()
            .then(task)
            .then(resolve, reject)
            .finally(() => {
                running--;
                if (waiting.length > 0) waiting.shift()();
            });
    };
    if (running < MAX_CONCURRENT) start();
    else waiting.push(start);
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The request config the storage's web store would use for this asset, or null if there is no.
 * @param {object} storage The ScratchStorage instance
 * @param {object} asset The storage asset
 * @returns {?object} result
 */
const getUploadConfig = (storage, asset) => {
    const stores = (storage.webHelper && storage.webHelper.stores) || [];
    const store = stores.find(s => s.types.indexOf(asset.assetType.name) !== -1 && s.update);
    if (!store) return null;
    const config = store.update(asset);
    return typeof config === 'string' ? {url: config} : config;
};

/**
 * Read the `message` of a JSON error body.
 * @param {Response} response A non-2xx fetch response
 * @returns {Promise<?string>} The message, or null
 */
const readServerMessage = response => response.text()
    .then(text => {
        try {
            const body = JSON.parse(text);
            const message = body && (body.message || body.error);
            return typeof message === 'string' ? message : null;
        } catch (e) {
            return null;
        }
    }, () => null);

/**
 * @param {object} config From getUploadConfig
 * @param {Uint8Array} data The asset's bytes
 * @param {Function} fetchFn fetch()
 * @returns {Promise<Response>} The response; rejects only when the request never got one
 */
const sendWithRetry = (config, data, fetchFn) => {
    const {url, withCredentials, method, headers, keepalive} = config;
    const options = {
        method: method || 'put',
        headers: headers || {},
        body: data,
        credentials: withCredentials ? 'include' : 'omit'
    };
    if (keepalive) options.keepalive = true;
    let attempts = 0;
    const attempt = () => fetchFn(url, options).catch(err => {
        if (attempts >= NETWORK_RETRIES) throw err;
        attempts++;
        return sleep(RETRY_DELAY_MS * attempts).then(attempt);
    });
    return attempt();
};

/**
 * Send an asset's bytes with a request config and check the answer.
 * @param {object} config {url, method, headers, withCredentials, keepalive}
 * @param {object} asset The storage asset (its data is sent)
 * @param {Function} [fetchFn] fetch(), for tests
 * @returns {Promise<object>} The server's JSON body; rejects with an AssetUploadError
 */
const sendAsset = (config, asset, fetchFn) => {
    const doFetch = fetchFn || ((url, options) => fetch(url, options));
    return runLimited(() => sendWithRetry(config, asset.data, doFetch))
        .catch(() => {
            throw new AssetUploadError(null, null);
        })
        .then(response => {
            if (!response.ok) {
                return readServerMessage(response).then(message => {
                    throw new AssetUploadError(response.status, message);
                });
            }
            return response.text().then(text => {
                let body;
                try {
                    body = JSON.parse(text);
                } catch (e) {
                    body = null;
                }
                if (!body || body.status !== 'ok') {
                    throw new AssetUploadError(response.status, body && (body.message || body.code));
                }
                return body;
            });
        });
};

/**
 * Upload an asset, the way storage.store() would, but reject with the server's reason.
 * @param {object} storage The ScratchStorage instance
 * @param {object} asset The storage asset (assetType, dataFormat, data, assetId)
 * @param {Function} [fetchFn] fetch(), for tests
 * @returns {Promise<object>} The server's JSON body; rejects with an AssetUploadError
 */
const uploadAsset = (storage, asset, fetchFn) => {
    const config = getUploadConfig(storage, asset);
    if (!config) {
        return storage.store(asset.assetType, asset.dataFormat, asset.data, asset.assetId);
    }
    return sendAsset(config, asset, fetchFn)
        .catch(err => {
            if (!err || err.status !== 401) throw err;
            return refreshProjectToken(storage, bearerToken(config)).then(fresh => {
                if (!fresh) throw err;
                return sendAsset(getUploadConfig(storage, asset), asset, fetchFn);
            });
        })
        .then(body => {
            if (storage.builtinHelper && storage.builtinHelper._store) {
                storage.builtinHelper._store(asset.assetType, asset.dataFormat, asset.data, asset.assetId);
            }
            return body;
        });
};

/**
 * Upload every asset that isn't known to be on the server.
 * @param {object} storage The ScratchStorage instance
 * @param {Array<object>} assets The project's assets (vm.assets)
 * @param {object} runtime The VM runtime, to name where failed assets are used
 * @param {Function} [upload] uploadAsset, for tests
 * @returns {Promise} Resolves when all uploaded; else rejects with an AssetsNotSavedError
 */
const uploadDirtyAssets = (storage, assets, runtime, upload = uploadAsset) => {
    const dirty = assets.filter(needsUpload);
    const attempt = asset => Promise.resolve()
        .then(() => upload(storage, asset))
        .then(() => {
            markUploaded(asset);
            return null;
        }, error => ({asset, error}));
    return Promise.all(dirty.map(attempt))
        .then(results => {
            const failures = results.filter(Boolean);
            if (failures.length > 0) {
                failures.forEach(f => log.error('Asset upload failed', f.asset.assetId, f.error));
                throw new AssetsNotSavedError(buildAssetFailureSummary(runtime, failures));
            }
        });
};

export {
    getUploadConfig,
    sendAsset,
    uploadAsset,
    uploadDirtyAssets
};
