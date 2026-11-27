import storage from './storage';
import SettingsStore from '../addons/settings-store';
import settingsStore from '../addons/settings-store-singleton';
import {createEditorSettingsSync, setActiveSync, isSyncedKey} from './ct-editor-settings-sync';

// eslint-disable-next-line import/no-commonjs
const {API_HOST} = require('./brand');

let sync = null;

/**
 * The account's addon settings replaced this browser's.
 */
const reloadAddonSettings = () => {
    const fresh = new SettingsStore();
    fresh.readLocalStorage();
    settingsStore.setStore(fresh.store);
};

/**
 * @returns {?Promise<string>} The first load's outcome, or null when this editor doesn't sync
 */
const startEditorSettingsSync = () => {
    if (process.env.IS_STANDALONE === 'true' || settingsStore.remote) return null;
    if (!sync) {
        sync = createEditorSettingsSync({
            store: localStorage,
            host: API_HOST,
            storage,
            fetch: (...args) => fetch(...args),
            onAddonsChanged: reloadAddonSettings
        });
        setActiveSync(sync);
        window.addEventListener('storage', e => {
            if (isSyncedKey(e.key)) sync.markChanged();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') sync.flush();
        });
        window.addEventListener('pagehide', () => sync.flush());
    }
    return sync.start();
};

export default startEditorSettingsSync;
