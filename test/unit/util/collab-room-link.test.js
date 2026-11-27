import {setInRoom, isInRoom, whenInRoom} from '../../../src/lib/collab-room-link';

describe('collab-room-link', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        setInRoom(false);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    test('starts outside the room and follows what the addon reports', () => {
        expect(isInRoom()).toBe(false);
        setInRoom(true);
        expect(isInRoom()).toBe(true);
        setInRoom(false);
        expect(isInRoom()).toBe(false);
    });

    test('whenInRoom resolves at once when already in the room', async () => {
        setInRoom(true);
        await expect(whenInRoom(1000)).resolves.toBe(true);
    });

    test('whenInRoom resolves true when the tab gets back in before the timeout', async () => {
        const waiting = whenInRoom(1000);
        jest.advanceTimersByTime(400);
        setInRoom(true);
        await expect(waiting).resolves.toBe(true);
    });

    test('whenInRoom resolves false when the tab is still away at the timeout', async () => {
        const waiting = whenInRoom(1000);
        jest.advanceTimersByTime(1000);
        await expect(waiting).resolves.toBe(false);
        setInRoom(true);
        expect(isInRoom()).toBe(true);
    });

    test('leaving the room does not release anybody waiting to get in', async () => {
        const waiting = whenInRoom(1000);
        setInRoom(false);
        let settled = false;
        waiting.then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        jest.advanceTimersByTime(1000);
        await expect(waiting).resolves.toBe(false);
    });
});
