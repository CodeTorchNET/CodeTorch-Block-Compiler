import createThumbnail from './thumbnail';
import getCostumeUrl from '../get-costume-url';
import {arrayBufferToBase64} from '../tw-base64-utils';

const COSTUME_NOT_LOADED = 'COSTUME_NOT_LOADED';

const MIME_TYPES = {
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg'
};

/**
 * The file a costume really stands for.
 * @param {object} costume A VM costume
 * @param {object} vm The VM, which adds the rotation center to a healthy SVG
 * @returns {?{data: Uint8Array, dataFormat: string, mime: string}} The file, or null when there is no real file
 */
const costumeFile = (costume, vm) => {
    let data;
    let dataFormat;
    let asset;
    if (costume.broken) {
        asset = costume.broken.asset;
        if (!asset || !asset.data) return null;
        data = asset.data;
        dataFormat = costume.broken.dataFormat || asset.dataFormat;
    } else {
        asset = costume.asset;
        if (!asset || !asset.data) return null;
        data = vm.getExportedCostume(costume);
        dataFormat = costume.dataFormat || asset.dataFormat;
    }
    dataFormat = (dataFormat || '').toLowerCase();
    const mime = MIME_TYPES[dataFormat] || (asset.assetType && asset.assetType.contentType) || '';
    return {data, dataFormat, mime};
};

const notLoadedError = () => {
    const error = new Error('This costume couldn\'t load, so it can\'t go in the backpack.');
    error.code = COSTUME_NOT_LOADED;
    return error;
};

const costumePayload = (costume, vm) => {
    const file = costumeFile(costume, vm);
    if (!file) return Promise.reject(notLoadedError());
    if (!Object.prototype.hasOwnProperty.call(MIME_TYPES, file.dataFormat)) {
        return Promise.reject(new Error(`Cannot serialize for format: ${file.dataFormat}`));
    }
    const payload = {
        type: 'costume',
        name: costume.name,
        mime: MIME_TYPES[file.dataFormat],
        body: arrayBufferToBase64(file.data),
        thumbnail: ''
    };

    // Do not generate the thumbnail from the raw asset. Instead use the getCostumeUrl
    // utility which inlines the fonts to make the thumbnail show the right fonts.
    const inlinedFontDataUrl = getCostumeUrl(costume.asset);
    return createThumbnail(inlinedFontDataUrl).then(thumbnail => {
        payload.thumbnail = thumbnail;
        return payload;
    });
};

export {
    costumePayload as default,
    costumeFile,
    COSTUME_NOT_LOADED
};
