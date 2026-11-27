import addonManifests from '../addons/generated/addon-manifests';
import {refreshProjectToken} from './ct-token-refresh';

const ADDONS_KEY = 'tw:addons';
const FAVORITES_PREFIX = 'tw:library-favorites:';
const META_KEY = 'ct:editor-settings-sync';
const VERSION = 1;
const MAX_BYTES = 64 * 1024;
const PUSH_DELAY_MS = 2000;
const SECRET_TYPES = ['password', 'long_password'];

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {object} [manifests] Addon manifests by id
 * @returns {object} The ids of each addon's password settings, by addon id
 */
const secretSettings = (manifests = addonManifests) => {
    const result = {};
    for (const [addonId, manifest] of Object.entries(manifests)) {
        const ids = (manifest.settings || [])
            .filter(setting => SECRET_TYPES.includes(setting.type))
            .map(setting => setting.id);
        if (ids.length) result[addonId] = ids;
    }
    return result;
};

const readJSON = (store, key) => {
    try {
        const raw = store.getItem(key);
        return raw === null ? null : JSON.parse(raw);
    } catch (e) {
        return null;
    }
};

const writeJSON = (store, key, value) => {
    try {
        store.setItem(key, JSON.stringify(value));
    } catch (e) {
        // ignore
    }
};

const storageKeys = store => {
    const keys = [];
    try {
        for (let i = 0; i < store.length; i++) keys.push(store.key(i));
    } catch (e) {
        // ignore
    }
    return keys;
};

/**
 * @param {string} key A localStorage key
 * @returns {boolean} Whether it holds something this module syncs
 */
const isSyncedKey = key => key === ADDONS_KEY || (typeof key === 'string' && key.startsWith(FAVORITES_PREFIX));

/**
 * The browser's settings as the document the account keeps.
 * @param {Storage} store localStorage
 * @param {object} [manifests] Addon manifests by id
 * @returns {object} The document
 */
const collectLocal = (store, manifests) => {
    const addons = readJSON(store, ADDONS_KEY);
    const doc = {v: VERSION, addons: isObject(addons) ? addons : {}, favorites: {}};
    for (const [addonId, ids] of Object.entries(secretSettings(manifests))) {
        const settings = doc.addons[addonId];
        if (!isObject(settings)) continue;
        for (const id of ids) delete settings[id];
    }
    for (const key of storageKeys(store)) {
        if (!key || !key.startsWith(FAVORITES_PREFIX)) continue;
        const list = readJSON(store, key);
        if (Array.isArray(list)) doc.favorites[key.slice(FAVORITES_PREFIX.length)] = list;
    }
    return doc;
};

/**
 * Replace the browser's settings with the account's, keeping the browser's.
 * @param {Storage} store localStorage
 * @param {object} doc The account's document
 * @param {object} [manifests] Addon manifests by id
 * @returns {boolean} Whether the addon settings changed
 */
const applyRemote = (store, doc, manifests) => {
    const before = store.getItem(ADDONS_KEY);
    const local = readJSON(store, ADDONS_KEY);
    const addons = isObject(doc.addons) ? JSON.parse(JSON.stringify(doc.addons)) : {};
    if (isObject(local)) {
        for (const [addonId, ids] of Object.entries(secretSettings(manifests))) {
            const kept = local[addonId];
            if (!isObject(kept)) continue;
            for (const id of ids) {
                if (!Object.prototype.hasOwnProperty.call(kept, id)) continue;
                if (!isObject(addons[addonId])) addons[addonId] = {};
                addons[addonId][id] = kept[id];
            }
        }
    }
    writeJSON(store, ADDONS_KEY, addons);

    const favorites = isObject(doc.favorites) ? doc.favorites : {};
    for (const key of storageKeys(store)) {
        if (key && key.startsWith(FAVORITES_PREFIX) &&
            !Object.prototype.hasOwnProperty.call(favorites, key.slice(FAVORITES_PREFIX.length))) {
            try {
                store.removeItem(key);
            } catch (e) {
                // ignore
            }
        }
    }
    for (const [library, list] of Object.entries(favorites)) {
        if (Array.isArray(list)) writeJSON(store, FAVORITES_PREFIX + library, list);
    }
    return store.getItem(ADDONS_KEY) !== before;
};

const isSignedOut = token => !token || token === 'anonymous';

/**
 * @param {object} deps What the sync talks to
 * @param {Storage} deps.store localStorage
 * @param {string} deps.host The API's origin
 * @param {object} deps.storage The editor's storage (loadAccessToken, projectToken, username)
 * @param {Function} deps.fetch fetch
 * @param {Function} [deps.onAddonsChanged] Called after the account's addon settings replaced the browser's
 * @param {object} [deps.manifests] Addon manifests by id
 * @param {object} [deps.timers] {setTimeout, clearTimeout}
 * @returns {object} The sync
 */
const createEditorSettingsSync = deps => {
    const {store, host, storage, manifests} = deps;
    const doFetch = deps.fetch;
    const timers = deps.timers || {setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: id => clearTimeout(id)};
    const url = `${host}/v1/users/me/editor-settings`;

    let user = null;
    let started = null;
    let timer = null;
    let changes = 0;
    let lastSent = null;

    const readMeta = () => {
        const meta = readJSON(store, META_KEY);
        return isObject(meta) ? meta : {};
    };

    const request = async (method, body, keepalive) => {
        const send = token => doFetch(url, {
            method,
            headers: Object.assign(
                {Authorization: `Bearer ${token}`},
                body ? {'Content-Type': 'application/json'} : {}
            ),
            body,
            keepalive: !!keepalive,
            credentials: 'include'
        });
        const token = storage.projectToken;
        let res = await send(token);
        if (res.status === 401) {
            const fresh = await refreshProjectToken(storage, token);
            if (fresh) res = await send(fresh);
        }
        if (!res.ok) throw new Error(`editor settings ${method} failed with ${res.status}`);
        return res.json();
    };

    const push = async keepalive => {
        if (!user) return;
        timers.clearTimeout(timer);
        timer = null;
        const doc = collectLocal(store, manifests);
        const body = JSON.stringify({settings: doc});
        const seen = changes;
        if (body === lastSent) {
            if (seen === changes) writeJSON(store, META_KEY, {user, dirty: false});
            return;
        }
        if (body.length > MAX_BYTES) {
            // eslint-disable-next-line no-console
            console.warn('Editor settings are too large to keep on the account; they stay in this browser.');
            return;
        }
        await request('PUT', body, keepalive).then(() => {
            lastSent = body;
            if (seen === changes) writeJSON(store, META_KEY, {user, dirty: false});
        });
    };

    const pushSoon = () => {
        if (!user) return;
        timers.clearTimeout(timer);
        timer = timers.setTimeout(() => {
            push().catch(e => {
                // eslint-disable-next-line no-console
                console.warn(e);
            });
        }, PUSH_DELAY_MS);
    };

    /**
     * Something in this browser changed the settings or favourites.
     */
    const markChanged = () => {
        changes++;
        const meta = readMeta();
        if (!meta.dirty) writeJSON(store, META_KEY, Object.assign({}, meta, {dirty: true}));
        pushSoon();
    };

    /**
     * Upload straight away a change still waiting, e.g. the tab is being hidden or closed.
     * @returns {Promise} Settles when sent (or failed; never rejects)
     */
    const flush = () => {
        if (timer === null) return Promise.resolve();
        return push(true).catch(() => {});
    };

    const load = async () => {
        const creds = await storage.loadAccessToken({acceptSignedOut: true, timeoutMs: 5000});
        if (!creds || isSignedOut(creds.token)) return 'signed-out';
        const username = creds.username || '';
        const {settings} = await request('GET');
        const meta = readMeta();
        user = username;
        if (!isObject(settings) || (meta.user === username && meta.dirty)) {
            await push();
            return 'uploaded';
        }
        const changed = applyRemote(store, settings, manifests);
        lastSent = JSON.stringify({settings: collectLocal(store, manifests)});
        writeJSON(store, META_KEY, {user, dirty: false});
        if (changed && deps.onAddonsChanged) deps.onAddonsChanged();
        return 'downloaded';
    };

    /**
     * Load the account's copy, once per page.
     * @returns {Promise<string>} What happened: signed-out, uploaded, downloaded or failed
     */
    const start = () => {
        if (!started) {
            started = load().catch(e => {
                // eslint-disable-next-line no-console
                console.warn('Could not load editor settings from the account', e);
                return 'failed';
            });
        }
        return started;
    };

    return {start, markChanged, flush, pushSoon, isSyncedKey};
};

let active = null;

/**
 * @param {?object} sync The sync this page runs, or null
 */
const setActiveSync = sync => {
    active = sync;
};

/**
 * The hook every writer of the synced settings calls after writing them.
 * @param {Storage} [store] localStorage
 */
const markEditorSettingsChanged = store => {
    if (active) {
        active.markChanged();
        return;
    }
    try {
        const target = store || localStorage;
        const meta = readJSON(target, META_KEY);
        const base = isObject(meta) ? meta : {};
        if (!base.dirty) writeJSON(target, META_KEY, Object.assign({}, base, {dirty: true}));
    } catch (e) {
        // ignore
    }
};

export {
    createEditorSettingsSync,
    markEditorSettingsChanged,
    setActiveSync,
    collectLocal,
    applyRemote,
    secretSettings,
    isSyncedKey,
    ADDONS_KEY,
    FAVORITES_PREFIX,
    META_KEY,
    MAX_BYTES
};
