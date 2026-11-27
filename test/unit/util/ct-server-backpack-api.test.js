jest.mock('../../../src/lib/storage', () => ({}));
jest.mock('../../../src/lib/backpack/sound-payload', () => ({soundThumbnail: 'SOUNDICON'}));
import {createServerBackpackApi, BackpackHttpError} from '../../../src/lib/ct-server-backpack-api';

const HOST = 'https://api.example';

const reply = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer)
});

const setup = responses => {
    const calls = [];
    const api = createServerBackpackApi({
        host: HOST,
        getToken: () => Promise.resolve('tok'),
        fetch: (url, opts) => {
            calls.push({url, opts});
            return Promise.resolve(responses.shift());
        }
    });
    return {api, calls};
};

const serverItem = o => Object.assign({
    id: 'a1', type: 'script', mime: 'application/json', name: 'code', body: '', size: 2,
    thumbnail: 'VEhVTUI=', created_at: '2026-11-11T00:00:00Z'
}, o);

describe('server backpack api', () => {
    test('lists with the token and maps to the editor item shape', async () => {
        const {api, calls} = setup([reply(200, {
            items: [
                serverItem(),
                serverItem({id: 'c1', type: 'costume', mime: 'image/png', body: 'abc.png'}),
                serverItem({id: 's1', type: 'sound', mime: 'audio/x-wav', body: 'def.wav', thumbnail: ''}),
                serverItem({id: 'n1', type: 'sprite', mime: 'application/zip', thumbnail: ''})
            ],
            usage: {items: 4, bytes: 8, max_items: 500, max_bytes: 1}
        })]);
        const items = await api.getBackpackContents({limit: 20, offset: 40});

        expect(calls[0].url).toBe(`${HOST}/v1/backpack?limit=20&offset=40`);
        expect(calls[0].opts.method).toBe('GET');
        expect(calls[0].opts.headers.Authorization).toBe('Bearer tok');

        expect(items[0]).toMatchObject({
            id: 'a1', type: 'script', name: 'code',
            thumbnailUrl: 'data:;base64,VEhVTUI=',
            bodyUrl: `${HOST}/v1/backpack/a1/body`
        });
        expect(items[1].body).toBe('abc.png');
        expect(items[2].thumbnailUrl).toBe('data:image/png;base64,SOUNDICON');
        expect(items[3].thumbnailUrl).toMatch(/^data:image\/png;base64,iVBOR/);
    });

    test('saves the payload as JSON', async () => {
        const {api, calls} = setup([reply(200, serverItem({id: 'new'}))]);
        const item = await api.saveBackpackObject({
            type: 'script', mime: 'application/json', name: 'code', body: 'W10=', thumbnail: 'VEhVTUI='
        });
        expect(calls[0].opts.method).toBe('POST');
        expect(JSON.parse(calls[0].opts.body)).toEqual({
            type: 'script', mime: 'application/json', name: 'code', body: 'W10=', thumbnail: 'VEhVTUI='
        });
        expect(item.id).toBe('new');
    });

    test('rename keeps the thumbnail already shown', async () => {
        const {api, calls} = setup([reply(200, serverItem({name: 'jump', thumbnail: ''}))]);
        const item = await api.updateBackpackObject({id: 'a1', name: 'jump', thumbnailUrl: 'data:shown'});
        expect(calls[0].url).toBe(`${HOST}/v1/backpack/a1`);
        expect(calls[0].opts.method).toBe('PATCH');
        expect(item).toMatchObject({name: 'jump', thumbnailUrl: 'data:shown'});
    });

    test('the server message becomes the error message', async () => {
        const {api} = setup([reply(409, {message: 'Your backpack is full.'})]);
        const failure = api.saveBackpackObject({type: 'script'});
        await expect(failure).rejects.toBeInstanceOf(BackpackHttpError);
        await expect(failure).rejects.toMatchObject({status: 409, message: 'Your backpack is full.'});
    });

    test('bodies are read with the token, as JSON or bytes', async () => {
        const {api, calls} = setup([reply(200, [{opcode: 'x'}]), reply(200, null)]);
        const url = `${HOST}/v1/backpack/a1/body`;
        expect(api.isBodyUrl(url)).toBe(true);
        expect(api.isBodyUrl('data:application/json;base64,W10=')).toBe(false);
        expect(api.isBodyUrl(`${HOST}/v1/backpackx/a1`)).toBe(false);

        await expect(api.fetchBody(url, 'json')).resolves.toEqual([{opcode: 'x'}]);
        const bytes = await api.fetchBody(url, 'arraybuffer');
        expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
        expect(calls[0].url).toBe(url);
        expect(calls[1].opts.headers.Authorization).toBe('Bearer tok');
    });
});
