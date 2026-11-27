const KEY_PREFIX = 'ct:opening-project:';
const RESPONSIVE_MS = 8000;
const MARK_MAX_AGE_MS = 10 * 60 * 1000;

let held = false;
let clearTimer = null;

const storageOrNull = () => {
    try {
        return window.localStorage;
    } catch (e) {
        return null;
    }
};

const askedInURL = () => {
    try {
        const value = new URLSearchParams(location.search).get('safe');
        return value !== null && value !== '0' && value !== 'false';
    } catch (e) {
        return false;
    }
};

const keyFor = projectId => `${KEY_PREFIX}${projectId}`;

/**
 * @param {string|number} projectId the project being loaded
 * @returns {boolean} whether this load should keep the runtime stopped
 */
const shouldHold = projectId => {
    if (askedInURL()) return true;
    const storage = storageOrNull();
    if (!storage || projectId === null || typeof projectId === 'undefined') return false;
    try {
        const at = Number(storage.getItem(keyFor(projectId)));
        return Number.isFinite(at) && at > 0 && Date.now() - at < MARK_MAX_AGE_MS;
    } catch (e) {
        return false;
    }
};

/**
 * Called before a project is loaded.
 * @param {string|number} projectId the project being loaded
 * @returns {boolean} true if the runtime is held and the person should be told why
 */
const beginLoad = projectId => {
    held = shouldHold(projectId);
    return held;
};

/**
 * @returns {boolean} whether the runtime must not be started yet
 */
const isHeld = () => held;

/**
 * Called whenever the runtime starts on a project.
 * @param {string|number} projectId the project now running
 */
const runtimeStarted = projectId => {
    held = false;
    const storage = storageOrNull();
    if (!storage || projectId === null || typeof projectId === 'undefined') return;
    try {
        storage.setItem(keyFor(projectId), String(Date.now()));
    } catch (e) {
        return;
    }
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
        try {
            storage.removeItem(keyFor(projectId));
        } catch (e) {
            // ignore
        }
    }, RESPONSIVE_MS);
};

export {
    beginLoad,
    isHeld,
    runtimeStarted,
    RESPONSIVE_MS
};
