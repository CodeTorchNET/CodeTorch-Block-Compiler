import storage from './storage';
import {soundThumbnail} from './backpack/sound-payload';

// eslint-disable-next-line import/no-commonjs
const {API_HOST} = require('./brand');

export class BackpackHttpError extends Error {
    constructor (status, message) {
        super(message || `backpack request failed with ${status}`);
        this.name = 'BackpackHttpError';
        this.status = status;
    }
}

const EMPTY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const thumbnailUrlFor = item => {
    if (item.type === 'sound') return `data:image/png;base64,${soundThumbnail}`;
    if (item.thumbnail) return `data:;base64,${item.thumbnail}`;
    return `data:image/png;base64,${EMPTY_PNG}`;
};

/**
 * @param {object} [deps] Overrides for tests
 * @returns {object} The server backpack API
 */
export const createServerBackpackApi = (deps = {}) => {
    const host = deps.host || API_HOST;
    const getToken = deps.getToken || (() => storage.getProjectToken());
    const doFetch = deps.fetch || ((...args) => fetch(...args));
    const base = `${host}/v1/backpack`;

    const request = async (method, path, opts = {}) => {
        const token = await getToken();
        const headers = Object.assign({}, opts.headers || {});
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await doFetch(`${base}${path}`, {
            method,
            headers,
            body: opts.body,
            credentials: 'include'
        });
        if (!res.ok) {
            let message = '';
            try {
                const body = await res.json();
                message = body.message || body.detail || '';
            } catch (e) {
                // ignore
            }
            throw new BackpackHttpError(res.status, message);
        }
        return res;
    };

    const toItem = item => ({
        id: item.id,
        type: item.type,
        mime: item.mime,
        name: item.name,
        body: item.body,
        size: item.size,
        thumbnailUrl: thumbnailUrlFor(item),
        bodyUrl: `${base}/${encodeURIComponent(item.id)}/body`
    });

    return {
        isBodyUrl (url) {
            return typeof url === 'string' && url.startsWith(`${base}/`);
        },
        async getBackpackContents ({limit, offset}) {
            const res = await request('GET', `?limit=${limit}&offset=${offset}`);
            const body = await res.json();
            return body.items.map(toItem);
        },
        async saveBackpackObject ({type, mime, name, body, thumbnail}) {
            const res = await request('POST', '', {
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({type, mime, name, body, thumbnail})
            });
            return toItem(await res.json());
        },
        async deleteBackpackObject ({id}) {
            await request('DELETE', `/${encodeURIComponent(id)}`);
        },
        async updateBackpackObject ({id, name, thumbnailUrl}) {
            const res = await request('PATCH', `/${encodeURIComponent(id)}`, {
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({name})
            });
            const item = toItem(await res.json());
            if (thumbnailUrl) item.thumbnailUrl = thumbnailUrl;
            return item;
        },
        /**
         * Read a script or sprite body.
         * @param {string} url The item's bodyUrl
         * @param {'json'|'arraybuffer'} responseType How to return it
         * @returns {Promise<object|ArrayBuffer>} The body
         */
        async fetchBody (url, responseType) {
            const path = url.slice(base.length);
            const res = await request('GET', path);
            return responseType === 'json' ? res.json() : res.arrayBuffer();
        }
    };
};

export default createServerBackpackApi();
