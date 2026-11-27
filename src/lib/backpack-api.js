import xhr from 'xhr';
import costumePayload from './backpack/costume-payload';
import soundPayload from './backpack/sound-payload';
import spritePayload from './backpack/sprite-payload';
import codePayload from './backpack/code-payload';
import localBackpackAPI from './tw-local-backpack-api';
import serverBackpackAPI from './ct-server-backpack-api';
import storage from './storage';

export const LOCAL_API = '_local_';

const isStandAlone = process.env.IS_STANDALONE === 'true';

let modePromise = null;
export const getBackpackMode = () => {
    if (isStandAlone) return Promise.resolve('local');
    if (!modePromise) {
        modePromise = storage.getProjectToken({acceptSignedOut: true, timeoutMs: 5000})
            .then(token => (token ? 'server' : 'local'))
            .catch(() => {
                modePromise = null;
                return 'local';
            });
    }
    return modePromise;
};

const ownBackpack = async () => ((await getBackpackMode()) === 'server' ? serverBackpackAPI : localBackpackAPI);

/**
 * How many items are still only in this browser while the account's backpack.
 * @returns {Promise<number>} The count
 */
export const countLocalOnlyItems = async () => {
    if ((await getBackpackMode()) !== 'server') return 0;
    try {
        return await localBackpackAPI.countBackpackItems();
    } catch (e) {
        return 0;
    }
};

/**
 * Move every item of this browser's backpack to the account, oldest first so.
 * @returns {Promise<number>} How many items moved
 */
export const moveLocalBackpackToAccount = async () => {
    if ((await getBackpackMode()) !== 'server') return 0;
    const payloads = await localBackpackAPI.getBackpackPayloads();
    let moved = 0;
    for (const {id, ...payload} of payloads) {
        await serverBackpackAPI.saveBackpackObject(payload);
        await localBackpackAPI.deleteBackpackObject({id});
        moved++;
    }
    return moved;
};

// Add a new property for the full thumbnail url, which includes the host.
// Also include a full body url for loading sprite zips
// TODO retreiving the images through storage would allow us to remove this.
const includeFullUrls = (item, host) => Object.assign({}, item, {
    thumbnailUrl: `${host}/${item.thumbnail}`,
    bodyUrl: `${host}/${item.body}`
});

const getBackpackContents = ({
    host,
    username,
    token,
    limit,
    offset
}) => new Promise((resolve, reject) => {
    if (host === LOCAL_API) {
        return resolve(ownBackpack().then(api => api.getBackpackContents({
            limit,
            offset
        })));
    }
    xhr({
        method: 'GET',
        uri: `${host}/${username}?limit=${limit}&offset=${offset}`,
        headers: {'x-token': token},
        json: true
    }, (error, response) => {
        if (error || response.statusCode !== 200) {
            return reject(new Error(response.status));
        }
        return resolve(response.body.map(item => includeFullUrls(item, host)));
    });
});

const saveBackpackObject = ({
    host,
    username,
    token,
    type, // Type of object being saved to the backpack
    mime, // Mime-type of the object being saved
    name, // User-facing name of the object being saved
    body, // Base64-encoded body of the object being saved
    thumbnail // Base64-encoded JPEG thumbnail of the object being saved
}) => new Promise((resolve, reject) => {
    if (host === LOCAL_API) {
        return resolve(ownBackpack().then(api => api.saveBackpackObject({
            type,
            mime,
            name,
            body,
            thumbnail
        })));
    }
    xhr({
        method: 'POST',
        uri: `${host}/${username}`,
        headers: {'x-token': token},
        json: {type, mime, name, body, thumbnail}
    }, (error, response) => {
        if (error || response.statusCode !== 200) {
            return reject(new Error(response.status));
        }
        return resolve(includeFullUrls(response.body, host));
    });
});

const deleteBackpackObject = ({
    host,
    username,
    token,
    id
}) => new Promise((resolve, reject) => {
    if (host === LOCAL_API) {
        return resolve(ownBackpack().then(api => api.deleteBackpackObject({
            id
        })));
    }
    xhr({
        method: 'DELETE',
        uri: `${host}/${username}/${id}`,
        headers: {'x-token': token}
    }, (error, response) => {
        if (error || response.statusCode !== 200) {
            return reject(new Error(response.status));
        }
        return resolve(response.body);
    });
});

const updateBackpackObject = ({
    host,
    id,
    name,
    thumbnailUrl
}) => new Promise((resolve, reject) => {
    if (host === LOCAL_API) {
        return resolve(ownBackpack().then(api => api.updateBackpackObject({
            id,
            name,
            thumbnailUrl
        })));
    }
    reject(new Error('updateBackpackObject not supported'));
});

// Two types of backpack items are not retreivable through storage
// code, as json and sprite3 as arraybuffer zips.
const fetchAs = (responseType, uri) => new Promise((resolve, reject) => {
    if (serverBackpackAPI.isBodyUrl(uri)) {
        return resolve(serverBackpackAPI.fetchBody(uri, responseType));
    }
    xhr({uri, responseType}, (error, response) => {
        if (error || response.statusCode !== 200) {
            return reject(new Error(response.status));
        }
        return resolve(response.body);
    });
});

// These two helpers allow easy fetching of backpack code and sprite zips
// Use the curried fetchAs here so the consumer does not worry about XHR responseTypes
const fetchCode = fetchAs.bind(null, 'json');
const fetchSprite = fetchAs.bind(null, 'arraybuffer');

export {
    getBackpackContents,
    saveBackpackObject,
    deleteBackpackObject,
    updateBackpackObject,
    costumePayload,
    soundPayload,
    spritePayload,
    codePayload,
    fetchCode,
    fetchSprite
};
