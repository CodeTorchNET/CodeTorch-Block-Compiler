jest.mock('../../../src/addons/generated/addon-manifests', () => ({
    'editor-theme3': {settings: [{id: 'accent', type: 'color', default: '#000000'}]},
    'ai-integration': {settings: [
        {id: 'apiKey', type: 'long_password', default: ''},
        {id: 'model', type: 'string', default: 'x'}
    ]},
    'pause': {}
}));
import {
    createEditorSettingsSync,
    markEditorSettingsChanged,
    setActiveSync,
    collectLocal,
    applyRemote,
    META_KEY
} from '../../../src/lib/ct-editor-settings-sync';

const HOST = 'https://api.example';
const URL = `${HOST}/v1/users/me/editor-settings`;

class FakeStorage {
    constructor (entries = {}) {
        this.map = new Map(Object.entries(entries));
    }
    get length () {
        return this.map.size;
    }
    key (i) {
        return Array.from(this.map.keys())[i];
    }
    getItem (k) {
        return this.map.has(k) ? this.map.get(k) : null;
    }
    setItem (k, v) {
        this.map.set(k, String(v));
    }
    removeItem (k) {
        this.map.delete(k);
    }
    json (k) {
        return JSON.parse(this.getItem(k));
    }
}

const reply = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
});

const manualTimers = () => {
    let next = 1;
    const pending = new Map();
    return {
        setTimeout (f) {
            const id = next++;
            pending.set(id, f);
            return id;
        },
        clearTimeout (id) {
            pending.delete(id);
        },
        async runAll () {
            const fns = Array.from(pending.values());
            pending.clear();
            for (const f of fns) await f();
            await new Promise(r => setTimeout(r, 0));
        },
        get size () {
            return pending.size;
        }
    };
};

const setup = ({store, responses, token = 'tok', username = 'kid'}) => {
    const calls = [];
    const timers = manualTimers();
    const storage = {
        projectToken: null,
        loadAccessToken: jest.fn(() => {
            storage.projectToken = token;
            return Promise.resolve({token, username});
        })
    };
    const onAddonsChanged = jest.fn();
    const sync = createEditorSettingsSync({
        store,
        host: HOST,
        storage,
        timers,
        onAddonsChanged,
        fetch: (url, opts) => {
            calls.push({url, opts, body: opts.body ? JSON.parse(opts.body) : null});
            const next = responses.shift();
            if (!next) throw new Error(`unexpected ${opts.method} ${url}`);
            return Promise.resolve(next);
        }
    });
    return {sync, calls, timers, storage, onAddonsChanged};
};

const ADDONS = {
    '_': 5,
    'editor-theme3': {enabled: true, accent: '#ff0000'},
    'ai-integration': {enabled: true, apiKey: 'sk-secret', model: 'm1'}
};

const localWith = (extra = {}) => new FakeStorage(Object.assign({
    'tw:addons': JSON.stringify(ADDONS),
    'tw:library-favorites:costumeLibrary': JSON.stringify(['Abby-a', 'Cat 2']),
    'tw:library-favorites:extensionLibrary': JSON.stringify(['pen']),
    'unrelated': 'x'
}, extra));

afterEach(() => setActiveSync(null));

describe('collectLocal', () => {
    test('takes addon settings and every library\'s favourites, never password settings', () => {
        const doc = collectLocal(localWith());
        expect(doc).toEqual({
            v: 1,
            addons: {
                '_': 5,
                'editor-theme3': {enabled: true, accent: '#ff0000'},
                'ai-integration': {enabled: true, model: 'm1'}
            },
            favorites: {costumeLibrary: ['Abby-a', 'Cat 2'], extensionLibrary: ['pen']}
        });
    });

    test('an empty or broken browser gives an empty document', () => {
        expect(collectLocal(new FakeStorage({'tw:addons': '{broken'}))).toEqual({v: 1, addons: {}, favorites: {}});
    });
});

describe('applyRemote', () => {
    test('replaces settings and favourites but keeps this browser\'s password settings', () => {
        const store = localWith();
        const changed = applyRemote(store, {
            v: 1,
            addons: {'_': 5, 'pause': {enabled: false}, 'ai-integration': {enabled: false}},
            favorites: {soundLibrary: ['Meow']}
        });
        expect(changed).toBe(true);
        expect(store.json('tw:addons')).toEqual({
            '_': 5,
            'pause': {enabled: false},
            'ai-integration': {enabled: false, apiKey: 'sk-secret'}
        });
        expect(store.getItem('tw:library-favorites:costumeLibrary')).toBeNull();
        expect(store.getItem('tw:library-favorites:extensionLibrary')).toBeNull();
        expect(store.json('tw:library-favorites:soundLibrary')).toEqual(['Meow']);
        expect(store.getItem('unrelated')).toBe('x');
    });
});

describe('editor settings sync', () => {
    test('signed out: nothing is sent and the browser is left alone', async () => {
        const store = localWith();
        const before = Array.from(store.map.entries());
        const {sync, calls} = setup({store, responses: [], token: 'anonymous', username: ''});
        expect(await sync.start()).toBe('signed-out');
        sync.markChanged();
        expect(calls).toEqual([]);
        expect(Array.from(store.map.entries()).filter(([k]) => k !== META_KEY)).toEqual(before);
    });

    test('an account with nothing saved gets this browser\'s settings', async () => {
        const store = localWith();
        const {sync, calls} = setup({store, responses: [
            reply(200, {settings: null}),
            reply(200, {settings: {}})
        ]});
        expect(await sync.start()).toBe('uploaded');
        expect(calls.map(c => [c.opts.method, c.url])).toEqual([['GET', URL], ['PUT', URL]]);
        expect(calls[0].opts.headers.Authorization).toBe('Bearer tok');
        expect(calls[1].body.settings).toEqual(collectLocal(store));
        expect(JSON.stringify(calls[1].body)).not.toContain('sk-secret');
        expect(store.json(META_KEY)).toEqual({user: 'kid', dirty: false});
    });

    test('a wiped browser gets the account\'s settings and favourites back', async () => {
        const store = new FakeStorage();
        const remote = {
            v: 1,
            addons: {'_': 5, 'editor-theme3': {enabled: true, accent: '#00ff00'}},
            favorites: {costumeLibrary: ['Abby-a']}
        };
        const {sync, calls, onAddonsChanged} = setup({store, responses: [reply(200, {settings: remote})]});
        expect(await sync.start()).toBe('downloaded');
        expect(calls).toHaveLength(1);
        expect(store.json('tw:addons')).toEqual(remote.addons);
        expect(store.json('tw:library-favorites:costumeLibrary')).toEqual(['Abby-a']);
        expect(onAddonsChanged).toHaveBeenCalledTimes(1);
        expect(store.json(META_KEY)).toEqual({user: 'kid', dirty: false});
    });

    test('the account wins over a browser with nothing new', async () => {
        const store = localWith({[META_KEY]: JSON.stringify({user: 'kid', dirty: false})});
        const remote = {v: 1, addons: {'pause': {enabled: false}}, favorites: {}};
        const {sync, calls} = setup({store, responses: [reply(200, {settings: remote})]});
        expect(await sync.start()).toBe('downloaded');
        expect(calls).toHaveLength(1);
        expect(store.json('tw:addons')).toEqual({'pause': {enabled: false}, 'ai-integration': {apiKey: 'sk-secret'}});
    });

    test('changes this browser made since its last sync win, for the same account only', async () => {
        const dirty = {[META_KEY]: JSON.stringify({user: 'kid', dirty: true})};
        const remote = {v: 1, addons: {'pause': {enabled: false}}, favorites: {}};

        let store = localWith(dirty);
        let s = setup({store, responses: [reply(200, {settings: remote}), reply(200, {})]});
        expect(await s.sync.start()).toBe('uploaded');
        expect(s.calls[1].body.settings).toEqual(collectLocal(store));
        expect(store.json(META_KEY)).toEqual({user: 'kid', dirty: false});

        store = localWith(dirty);
        s = setup({store, responses: [reply(200, {settings: remote})], username: 'sibling'});
        expect(await s.sync.start()).toBe('downloaded');
        expect(s.calls).toHaveLength(1);
        expect(store.json(META_KEY)).toEqual({user: 'sibling', dirty: false});
    });

    test('a change is uploaded a moment later, once for a burst of changes', async () => {
        const store = localWith({[META_KEY]: JSON.stringify({user: 'kid', dirty: false})});
        const remote = collectLocal(store);
        const {sync, calls, timers} = setup({store, responses: [
            reply(200, {settings: remote}),
            reply(200, {})
        ]});
        await sync.start();
        expect(calls).toHaveLength(1);

        store.setItem('tw:library-favorites:soundLibrary', JSON.stringify(['Meow']));
        markEditorSettingsChanged(store);
        expect(store.json(META_KEY).dirty).toBe(true);
        setActiveSync(sync);
        markEditorSettingsChanged();
        sync.markChanged();
        expect(timers.size).toBe(1);
        await timers.runAll();
        expect(calls).toHaveLength(2);
        expect(calls[1].opts.method).toBe('PUT');
        expect(calls[1].body.settings.favorites.soundLibrary).toEqual(['Meow']);
        expect(store.json(META_KEY)).toEqual({user: 'kid', dirty: false});
    });

    test('nothing is sent when nothing differs from what the account has', async () => {
        const store = localWith({[META_KEY]: JSON.stringify({user: 'kid', dirty: false})});
        const {sync, calls, timers} = setup({store, responses: [reply(200, {settings: collectLocal(store)})]});
        await sync.start();
        sync.markChanged();
        await timers.runAll();
        expect(calls).toHaveLength(1);
        expect(store.json(META_KEY).dirty).toBe(false);
    });

    test('a failed upload leaves the change marked for next time', async () => {
        const store = localWith({[META_KEY]: JSON.stringify({user: 'kid', dirty: false})});
        const {sync, calls, timers} = setup({store, responses: [
            reply(200, {settings: {v: 1, addons: {}, favorites: {}}}),
            reply(503, {})
        ]});
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        await sync.start();
        store.setItem('tw:library-favorites:soundLibrary', JSON.stringify(['Meow']));
        sync.markChanged();
        await timers.runAll();
        expect(calls).toHaveLength(2);
        expect(store.json(META_KEY)).toEqual({user: 'kid', dirty: true});
        warn.mockRestore();
    });

    test('flush sends a waiting change straight away with keepalive', async () => {
        const store = localWith({[META_KEY]: JSON.stringify({user: 'kid', dirty: false})});
        const {sync, calls} = setup({store, responses: [
            reply(200, {settings: {v: 1, addons: {}, favorites: {}}}),
            reply(200, {})
        ]});
        await sync.start();
        await sync.flush();
        expect(calls).toHaveLength(1);
        store.setItem('tw:library-favorites:soundLibrary', JSON.stringify(['Meow']));
        sync.markChanged();
        await sync.flush();
        expect(calls).toHaveLength(2);
        expect(calls[1].opts.keepalive).toBe(true);
    });

    test('a failed load leaves the browser\'s settings in use', async () => {
        const store = localWith();
        const before = store.getItem('tw:addons');
        const {sync} = setup({store, responses: [reply(500, {})]});
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await sync.start()).toBe('failed');
        expect(store.getItem('tw:addons')).toBe(before);
        warn.mockRestore();
    });
});
