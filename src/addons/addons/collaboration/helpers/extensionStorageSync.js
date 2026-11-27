import * as constants from './constants.js';

const KEY = 'extensionStorage';
const PROJECT = '';
const DEBOUNCE_MS = 1500;
const POLL_MS = 15000;

let active = false;
let debounce = null;
let poll = null;
const known = new Map();

const runtime = () => constants.mutableRefs.vm && constants.mutableRefs.vm.runtime;
const meta = () => constants.mutableRefs.ydoc && constants.mutableRefs.ydoc.getMap('meta');
const spriteData = () => constants.mutableRefs.sharedSpriteData;

/**
 * @param {?object} storage an extensionStorage object
 * @returns {?string} its JSON, '' for nothing to keep, null if it can't be encoded
 */
export const encodeStorage = storage => {
    if (!storage || typeof storage !== 'object' || Object.keys(storage).length === 0) return '';
    try {
        return JSON.stringify(storage);
    } catch (e) {
        return null;
    }
};

const decode = json => {
    if (typeof json !== 'string' || json === '') return {};
    try {
        const value = JSON.parse(json);
        return value && typeof value === 'object' ? value : {};
    } catch (e) {
        return {};
    }
};

const replaceContents = (target, value) => {
    Object.keys(target).forEach(key => delete target[key]);
    Object.assign(target, value);
};

const roomValue = scope => {
    const map = scope === PROJECT ? meta() : spriteData() && spriteData().get(scope);
    const value = map && map.get(KEY);
    return typeof value === 'string' ? value : '';
};

const localScopes = () => {
    const rt = runtime();
    if (!rt) return [];
    const scopes = [[PROJECT, rt.extensionStorage]];
    rt.targets.forEach(target => {
        if (target.isOriginal && !target.isStage) scopes.push([target.id, target.extensionStorage]);
    });
    return scopes;
};

export function publishNow () {
    if (!active || constants.mutableRefs.isViewer || constants.mutableRefs.isInitialRoomSync) return;
    if (!constants.mutableRefs.ydoc || constants.isApplyingRemote()) return;
    const writes = [];
    for (const [scope, storage] of localScopes()) {
        const json = encodeStorage(storage);
        const room = roomValue(scope);
        if (json === null) continue;
        if (json === room) {
            known.set(scope, json);
        } else if (json === '' || json === known.get(scope)) {
            if (room !== '') applyScope(scope);
        } else {
            const map = scope === PROJECT ? meta() : spriteData() && spriteData().get(scope);
            if (map) writes.push([scope, map, json]);
        }
    }
    if (writes.length === 0) return;
    constants.mutableRefs.ydoc.transact(() => {
        for (const [scope, map, json] of writes) {
            map.set(KEY, json);
            known.set(scope, json);
        }
    }, constants.LOCAL_EVENT_SYNC_ORIGIN);
}

const schedule = () => {
    if (!active) return;
    clearTimeout(debounce);
    debounce = setTimeout(publishNow, DEBOUNCE_MS);
};

const applyScope = scope => {
    const rt = runtime();
    if (!rt) return;
    const json = roomValue(scope);
    known.set(scope, json);
    if (scope === PROJECT) {
        if (encodeStorage(rt.extensionStorage) === json) return;
        if (!rt.extensionStorage) rt.extensionStorage = {};
        replaceContents(rt.extensionStorage, decode(json));
        return;
    }
    const target = rt.getTargetById(scope);
    if (!target || encodeStorage(target.extensionStorage) === json) return;
    if (!target.extensionStorage) target.extensionStorage = {};
    replaceContents(target.extensionStorage, decode(json));
};

const handleMeta = event => {
    if (event.transaction.origin === constants.LOCAL_EVENT_SYNC_ORIGIN) return;
    if (event.keysChanged && event.keysChanged.has(KEY)) applyScope(PROJECT);
};

const handleSpriteData = events => {
    events.forEach(event => {
        if (event.transaction.origin === constants.LOCAL_EVENT_SYNC_ORIGIN) return;
        if (event.path.length === 1 && event.keysChanged && event.keysChanged.has(KEY)) {
            applyScope(String(event.path[0]));
        }
    });
};

/**
 * Starts once the room is joined.
 */
export function start () {
    const rt = runtime();
    if (active || !constants.mutableRefs.ydoc || !rt) return;
    active = true;
    known.clear();
    for (const [scope] of localScopes()) {
        if (roomValue(scope) !== '') applyScope(scope);
    }
    meta().observe(handleMeta);
    if (spriteData()) spriteData().observeDeep(handleSpriteData);
    rt.on('PROJECT_CHANGED', schedule);
    rt.on('BLOCKSINFO_UPDATE', schedule);
    poll = setInterval(publishNow, POLL_MS);
    publishNow();
}

export function stop () {
    if (!active) return;
    try {
        publishNow();
    } catch (e) {
        console.warn('[collaboration] could not publish extension storage on the way out', e);
    }
    active = false;
    clearTimeout(debounce);
    clearInterval(poll);
    const rt = runtime();
    if (rt) {
        rt.removeListener('PROJECT_CHANGED', schedule);
        rt.removeListener('BLOCKSINFO_UPDATE', schedule);
    }
    const m = meta();
    if (m) m.unobserve(handleMeta);
    if (spriteData()) spriteData().unobserveDeep(handleSpriteData);
    known.clear();
}
