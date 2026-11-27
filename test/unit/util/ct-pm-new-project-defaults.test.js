jest.mock('scratch-vm/src/ct-pm', () => ({classifyExtension: () => null, unsafeOpcodesUsed: () => []}));
jest.mock('../../../src/lib/ct-extension-restrictions.js', () => ({noteRefusedExtension: () => {}}));

import {applyNewProjectDefaults} from '../../../src/lib/ct-pm-gui';

const vmWith = calls => ({runtime: {ctPm: {setSetting: (name, value) => calls.push([name, value])}}});

describe('applyNewProjectDefaults', () => {
    test('turns on what the server named, Advanced blocks first', () => {
        const calls = [];
        applyNewProjectDefaults(vmWith(calls), ['snap', 'advanced']);
        expect(calls).toEqual([['advanced', true], ['snap', true]]);
    });

    test('ignores names it does not know', () => {
        const calls = [];
        applyNewProjectDefaults(vmWith(calls), ['advanced', 'quirks', 'extensions']);
        expect(calls).toEqual([['advanced', true]]);
    });

    test('does nothing without an answer to act on', () => {
        const calls = [];
        applyNewProjectDefaults(vmWith(calls), null);
        applyNewProjectDefaults(vmWith(calls), 'advanced');
        applyNewProjectDefaults({runtime: {}}, ['advanced']);
        applyNewProjectDefaults(null, ['advanced']);
        expect(calls).toEqual([]);
    });
});
