import {sendAsset} from '../../../../lib/ct-asset-upload.js';
import {AssetUploadError, buildAssetFailureSummary} from '../../../../lib/ct-save-errors.js';
import {showStandardAlert} from '../../../../reducers/alerts.js';
import {needsUpload} from '../../../../lib/ct-backpack-assets.js';
import {refreshProjectToken} from '../../../../lib/ct-token-refresh.js';

const KEEPALIVE_MAX_BYTES = 60 * 1024;

/**
 * @param {object} runtime The VM runtime (for its storage's project token)
 * @param {object} asset The storage asset to upload
 * @param {object} options How to reach the room's asset upload
 * @param {string} options.apiHostURL The API's base URL
 * @param {?string} options.roomUUID The room, if known
 * @param {boolean} [options.urgent] The page is closing: use the cached token and keepalive
 * @param {Function} [fetchFn] fetch(), for tests
 * @returns {Promise<{ok: boolean, error: ?Error}>} Never rejects; error is usually an AssetUploadError with the HTTP status and the server's message
 */
const uploadRoomAsset = async (runtime, asset, options, fetchFn) => {
    if (!asset || !runtime || !runtime.storage) {
        return {ok: false, error: new AssetUploadError(null, null)};
    }
    try {
        const md5ext = `${asset.assetId}.${asset.dataFormat}`;
        let url = `${options.apiHostURL}/v1/projects/blocks/assets/${md5ext}?collaboration=true`;
        if (options.roomUUID) url += `&room=${options.roomUUID}`;
        const token = (options.urgent && runtime.storage.projectToken) ?
            runtime.storage.projectToken :
            await runtime.storage.getProjectToken();
        if (!token) throw new AssetUploadError(null, null);
        const config = {
            url,
            method: 'POST',
            headers: {
                'Content-Type': asset.assetType.contentType,
                'Authorization': `Bearer ${token}`
            },
            keepalive: !!(options.urgent && asset.data && asset.data.byteLength <= KEEPALIVE_MAX_BYTES)
        };
        try {
            await sendAsset(config, asset, fetchFn);
        } catch (error) {
            if (!error || error.status !== 401 || options.urgent) throw error;
            const fresh = await refreshProjectToken(runtime.storage, token);
            if (!fresh) throw error;
            config.headers.Authorization = `Bearer ${fresh}`;
            await sendAsset(config, asset, fetchFn);
        }
        return {ok: true, error: null};
    } catch (error) {
        // eslint-disable-next-line no-console
        console.error(`Collaboration asset upload failed: ${error && error.message}`);
        return {ok: false, error};
    }
};

/**
 * Whether a costume/sound may be put in the room after its upload.
 * @param {{ok: boolean}} result From uploadRoomAsset
 * @param {?object} asset The storage asset
 * @returns {boolean} true when the room's record would point at a stored file
 */
const isStored = (result, asset) => !!(result && result.ok) || (!!asset && !needsUpload(asset));

/**
 * Tell the person which files didn't reach the room and why, with the save-error alert.
 * @param {object} runtime The VM runtime, to name where the files are used
 * @param {Array<{asset: object, error: Error}>} failures Files that didn't upload
 * @param {?Function} dispatch The redux dispatch, if there is one
 */
const reportUnstoredAssets = (runtime, failures, dispatch) => {
    if (!failures || failures.length === 0 || typeof dispatch !== 'function') return;
    try {
        const summary = buildAssetFailureSummary(runtime, failures);
        dispatch(showStandardAlert('ctAssetSaveError', {summary}));
    } catch (e) {
        // eslint-disable-next-line no-console
        console.error('Could not show the upload failure', e);
    }
};

export {
    KEEPALIVE_MAX_BYTES,
    isStored,
    reportUnstoredAssets,
    uploadRoomAsset
};
