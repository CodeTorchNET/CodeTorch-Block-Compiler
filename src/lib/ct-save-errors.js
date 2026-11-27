const MAX_FAILURE_LINES = 5;
const MAX_USES_SHOWN = 2;

/**
 * @param {number} bytes A byte count
 * @returns {string} e.g.
 */
const formatBytes = bytes => {
    if (!(bytes >= 0)) return '';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) {
        const rounded = mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10;
        return `${rounded} MB`;
    }
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/**
 * Pull a size such as "25MB" or "10 MB" out of a server message.
 * @param {?string} message Server message, e.g.
 * @returns {?string} The size, formatted like "25 MB", or null if the message names none
 */
const parseSizeLimit = message => {
    if (typeof message !== 'string') return null;
    const match = message.match(/(\d+(?:\.\d+)?)\s*(bytes?|[KMG]i?B)\b/i);
    if (!match) return null;
    const unit = match[2].toUpperCase();
    if (unit.startsWith('BYTE')) return formatBytes(Number(match[1]));
    return `${match[1]} ${unit.replace('I', '')}`;
};

class AssetUploadError extends Error {
    /**
     * @param {?number} status HTTP status, or null when the request itself failed (offline etc.)
     * @param {?string} serverMessage The `message` from the server's JSON error body, if any
     */
    constructor (status, serverMessage) {
        super(serverMessage || (status ? `Asset upload failed with status ${status}` : 'Asset upload failed'));
        this.name = 'AssetUploadError';
        this.status = status;
        this.serverMessage = serverMessage || null;
    }
}

class AssetsNotSavedError extends Error {
    /**
     * @param {object} summary From buildAssetFailureSummary
     */
    constructor (summary) {
        super(`${summary.total} asset(s) could not be saved`);
        this.name = 'AssetsNotSavedError';
        this.summary = summary;
    }
}

class ProjectTooBigError extends Error {
    /**
     * @param {number} status HTTP status of the refusal
     * @param {?string} serverMessage The server's message, if any
     * @param {?number} sizeBytes Size of the project data that was sent
     */
    constructor (status, serverMessage, sizeBytes) {
        super(serverMessage || 'Project is too big to save');
        this.name = 'ProjectTooBigError';
        this.status = status;
        this.serverMessage = serverMessage || null;
        this.sizeBytes = typeof sizeBytes === 'number' ? sizeBytes : null;
        this.limit = parseSizeLimit(serverMessage);
    }
}

/**
 * @param {?string} message Server message
 * @returns {boolean} Whether the message is about something being too big
 */
const isSizeMessage = message => (
    typeof message === 'string' && /too (large|big)|exceeds|size limit|maximum size|limited to \d/i.test(message)
);

/**
 * Whether a refusal means "too big".
 * @param {?number} status HTTP status
 * @param {?string} message Server message
 * @returns {boolean} true for a size refusal
 */
const isSizeRefusal = (status, message) => status === 413 || (status === 400 && isSizeMessage(message));

/**
 * @param {string} str A string
 * @returns {number} Its size in bytes as UTF-8
 */
const utf8ByteLength = str => {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
    return unescape(encodeURIComponent(str)).length;
};

/**
 * @param {?object} asset A storage asset, or a costume/sound that may carry one
 * @returns {?string} Its asset id (md5)
 */
const idOf = asset => {
    if (!asset) return null;
    if (asset.asset && asset.asset.assetId) return asset.asset.assetId;
    return asset.assetId || null;
};

/**
 * Find every place an asset is used: the stage's backdrops and sounds, each sprite's costumes and sounds, and custom fonts.
 * @param {object} runtime The VM runtime
 * @param {string} assetId The asset id (md5) to look for
 * @returns {Array<{kind: string, isStage: boolean, targetName: ?string, assetName: string}>} kind is 'costume', 'sound' or 'font'
 */
const findAssetUses = (runtime, assetId) => {
    const uses = [];
    if (!runtime || !assetId) return uses;
    const targets = (runtime.targets || []).filter(t => t && t.sprite && t.isOriginal !== false);
    const ordered = targets.filter(t => t.isStage).concat(targets.filter(t => !t.isStage));
    for (const target of ordered) {
        const isStage = !!target.isStage;
        const targetName = isStage ? null : target.sprite.name;
        for (const costume of target.sprite.costumes || []) {
            if (idOf(costume) === assetId) {
                uses.push({kind: 'costume', isStage, targetName, assetName: costume.name});
            }
        }
        for (const sound of target.sprite.sounds || []) {
            if (idOf(sound) === assetId) {
                uses.push({kind: 'sound', isStage, targetName, assetName: sound.name});
            }
        }
    }
    const fonts = (runtime.fontManager && runtime.fontManager.fonts) || [];
    for (const font of fonts) {
        if (font && !font.system && idOf(font.asset) === assetId) {
            uses.push({kind: 'font', isStage: false, targetName: null, assetName: font.family});
        }
    }
    return uses;
};

/**
 * @param {*} error What an asset upload rejected with
 * @returns {{reason: string, limit: ?string}} reason is 'tooBig' or 'other'
 */
const classifyUploadFailure = error => {
    const status = error && typeof error.status === 'number' ? error.status : null;
    const message = error && error.serverMessage;
    if (isSizeRefusal(status, message)) {
        return {reason: 'tooBig', limit: parseSizeLimit(message)};
    }
    return {reason: 'other', limit: null};
};

/**
 * Turn failed uploads into the lines of the save-error alert.
 * @param {object} runtime The VM runtime, to find where each asset is used
 * @param {Array<{asset: object, error: *}>} failures Each asset that failed and what it failed with
 * @param {object} [options] Options
 * @param {number} [options.maxLines] Most failures to list
 * @param {number} [options.maxUses] Most places to list per failure
 * @returns {{lines: Array<object>, moreFailures: number, total: number, anyTooBig: boolean}} Each line is {assetId, reason, limit, uses, moreUses}; uses has at most maxUses entries and moreUses counts the rest.
 */
const buildAssetFailureSummary = (runtime, failures, options) => {
    const maxLines = (options && options.maxLines) || MAX_FAILURE_LINES;
    const maxUses = (options && options.maxUses) || MAX_USES_SHOWN;
    const seen = new Set();
    const all = [];
    for (const failure of failures || []) {
        const assetId = idOf(failure.asset);
        const key = assetId || `#${all.length}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const {reason, limit} = classifyUploadFailure(failure.error);
        const uses = findAssetUses(runtime, assetId);
        all.push({
            assetId,
            reason,
            limit,
            uses: uses.slice(0, maxUses),
            moreUses: Math.max(0, uses.length - maxUses)
        });
    }
    all.sort((a, b) => (a.reason === b.reason ? 0 : (a.reason === 'tooBig' ? -1 : 1)));
    return {
        lines: all.slice(0, maxLines),
        moreFailures: Math.max(0, all.length - maxLines),
        total: all.length,
        anyTooBig: all.some(line => line.reason === 'tooBig')
    };
};

export {
    AssetUploadError,
    AssetsNotSavedError,
    ProjectTooBigError,
    MAX_FAILURE_LINES,
    MAX_USES_SHOWN,
    buildAssetFailureSummary,
    classifyUploadFailure,
    findAssetUses,
    formatBytes,
    isSizeMessage,
    isSizeRefusal,
    parseSizeLimit,
    utf8ByteLength
};
