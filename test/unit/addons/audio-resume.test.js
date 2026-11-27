import keepAudioRunning from '../../../src/lib/ct-audio-resume.js';

beforeAll(() => {
    global.document = Object.assign(new EventTarget(), {visibilityState: 'visible'});
});
afterAll(() => {
    delete global.document;
});

const fakeContext = state => ({
    state,
    resume: jest.fn(function () {
        this.state = 'running';
        return Promise.resolve();
    })
});

describe('the project sound comes back after the browser stops it', () => {
    let stop;
    afterEach(() => stop && stop());

    test('a click restarts a suspended context', () => {
        const context = fakeContext('suspended');
        stop = keepAudioRunning(context);
        document.dispatchEvent(new Event('mousedown'));
        expect(context.resume).toHaveBeenCalledTimes(1);
        expect(context.state).toBe('running');
    });

    test('a key press restarts an interrupted (Safari) context', () => {
        const context = fakeContext('interrupted');
        stop = keepAudioRunning(context);
        document.dispatchEvent(new Event('keydown'));
        expect(context.resume).toHaveBeenCalledTimes(1);
    });

    test('showing the tab again restarts it', () => {
        const context = fakeContext('suspended');
        stop = keepAudioRunning(context);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(context.resume).toHaveBeenCalledTimes(1);
    });

    test('a running or closed context is left alone', () => {
        const running = fakeContext('running');
        const closed = fakeContext('closed');
        const stopRunning = keepAudioRunning(running);
        stop = keepAudioRunning(closed);
        document.dispatchEvent(new Event('mousedown'));
        stopRunning();
        expect(running.resume).not.toHaveBeenCalled();
        expect(closed.resume).not.toHaveBeenCalled();
    });

    test('a resume the browser refuses does not throw', () => {
        const context = {state: 'suspended', resume: jest.fn(() => Promise.reject(new Error('not allowed')))};
        stop = keepAudioRunning(context);
        expect(() => document.dispatchEvent(new Event('mousedown'))).not.toThrow();
    });
});
