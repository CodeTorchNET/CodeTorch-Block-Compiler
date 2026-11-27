const GESTURES = ['mousedown', 'touchend', 'keydown'];

/**
 * @param {AudioContext} context The project's audio context
 * @returns {Function} Removes the listeners
 */
const keepAudioRunning = context => {
    if (!context || typeof document === 'undefined') return () => {};
    const resume = () => {
        if (context.state === 'running' || context.state === 'closed') return;
        try {
            const result = context.resume();
            if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch (e) {
            // ignore
        }
    };
    const onVisibility = () => {
        if (document.visibilityState === 'visible') resume();
    };
    for (const event of GESTURES) document.addEventListener(event, resume, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
        for (const event of GESTURES) document.removeEventListener(event, resume, true);
        document.removeEventListener('visibilitychange', onVisibility);
    };
};

export default keepAudioRunning;
