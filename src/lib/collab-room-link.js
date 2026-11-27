let inRoom = false;
const waiters = new Set();

/**
 * Report whether this tab is connected to its room and has applied the room's state.
 * @param {boolean} value true once synced; false as soon as the connection is gone or paused.
 */
const setInRoom = value => {
    inRoom = !!value;
    if (!inRoom) return;
    for (const resolve of [...waiters]) resolve(true);
};

/**
 * @returns {boolean} whether this tab is connected to its room and caught up with it.
 */
const isInRoom = () => inRoom;

/**
 * Wait for the tab to be back in its room.
 * @param {number} timeoutMs how long to wait.
 * @returns {Promise<boolean>} true once in the room; false if the wait timed out.
 */
const whenInRoom = timeoutMs => {
    if (inRoom) return Promise.resolve(true);
    return new Promise(resolve => {
        let timer = null;
        const done = value => {
            clearTimeout(timer);
            waiters.delete(done);
            resolve(value);
        };
        timer = setTimeout(() => done(false), timeoutMs);
        waiters.add(done);
    });
};

export {
    setInRoom,
    isInRoom,
    whenInRoom
};
