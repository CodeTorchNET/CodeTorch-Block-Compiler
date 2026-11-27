const pending = new Set();

/**
 * @param {string} mime The backpack item's MIME type
 * @param {object} storage The ScratchStorage instance (for DataFormat)
 * @returns {?string} The storage data format for it, or null if it isn't a costume or sound format
 */
const formatForMime = (mime, storage) => {
    switch (mime) {
    case 'image/svg+xml': return storage.DataFormat.SVG;
    case 'image/png': return storage.DataFormat.PNG;
    case 'image/jpeg': return storage.DataFormat.JPG;
    case 'audio/mp3':
    case 'audio/mpeg': return storage.DataFormat.MP3;
    case 'audio/wav':
    case 'audio/wave':
    case 'audio/x-wav': return storage.DataFormat.WAV;
    default: return null;
    }
};

/**
 * Cache a backpack costume/sound so the project can load it, and remember to upload it.
 * @param {object} storage The ScratchStorage instance
 * @param {object} assetType storage.AssetType of the item
 * @param {string} mime The item's MIME type
 * @param {Uint8Array} data The file
 * @param {string} assetId Its md5
 * @returns {string} The md5ext to load it by
 */
const cacheBackpackAsset = (storage, assetType, mime, data, assetId) => {
    const dataFormat = formatForMime(mime, storage) || assetType.runtimeFormat;
    storage.builtinHelper._store(assetType, dataFormat, data, assetId);
    const md5ext = `${assetId}.${dataFormat}`;
    pending.add(md5ext);
    return md5ext;
};

/**
 * @param {?object} asset A storage asset
 * @returns {string} Its md5ext
 */
const md5extOf = asset => `${asset.assetId}.${asset.dataFormat}`;

/**
 * Whether a save has to upload this asset.
 * @param {?object} asset A storage asset
 * @returns {boolean} true if it isn't known to be on the server
 */
const needsUpload = asset => !!asset && (!asset.clean || pending.has(md5extOf(asset)));

/**
 * Note that an asset is now on the server.
 * @param {object} asset A storage asset
 */
const markUploaded = asset => {
    asset.clean = true;
    pending.delete(md5extOf(asset));
};

/**
 * Forget every pending upload.
 */
const resetPending = () => {
    pending.clear();
};

export {
    cacheBackpackAsset,
    formatForMime,
    markUploaded,
    needsUpload,
    resetPending
};
