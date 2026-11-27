const REFRESH_TIMEOUT_MS = 15000;

let pending = null;

/**
 * Get a token to retry a request the server refused as unauthorized.
 * @param {object} storage The editor's storage (projectToken, loadAccessToken)
 * @param {?string} staleToken The token the refused request was sent with
 * @returns {Promise<?string>} A different token to retry with, or null when there is none (the page did not answer in time, or gave back the same token).
 */
const refreshProjectToken = (storage, staleToken) => {
    if (storage.projectToken && storage.projectToken !== staleToken) {
        return Promise.resolve(storage.projectToken);
    }
    if (!pending) {
        pending = Promise.resolve()
            .then(() => storage.loadAccessToken({refresh: true, timeoutMs: REFRESH_TIMEOUT_MS}))
            .then(creds => (creds && creds.token) || null, () => null)
            .then(token => {
                pending = null;
                return token;
            });
    }
    return pending.then(token => (token && token !== staleToken ? token : null));
};

/**
 * @param {?object} config A request config with headers
 * @returns {?string} The token in its `Authorization: Bearer` header
 */
const bearerToken = config => {
    const header = config && config.headers && config.headers.Authorization;
    return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
};

export {
    REFRESH_TIMEOUT_MS,
    bearerToken,
    refreshProjectToken
};
