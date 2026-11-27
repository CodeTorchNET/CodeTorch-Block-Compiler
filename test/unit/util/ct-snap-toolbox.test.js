import {hideCategoriesLoadedForSnap, projectUsesExtension} from '../../../src/lib/ct-snap-toolbox';

const runtimeWith = (...opcodes) => ({
    targets: [
        {isOriginal: true, blocks: {_blocks: {}}},
        {
            isOriginal: true,
            blocks: {_blocks: Object.fromEntries(opcodes.map((opcode, i) => [`b${i}`, {opcode}]))}
        },
        {isOriginal: false, blocks: {_blocks: {c: {opcode: 'ctFunctions_call'}}}}
    ]
});

const categories = [
    {id: 'pen', xml: '<category id="pen"></category>'},
    {id: 'ctFunctions', xml: '<category id="ctFunctions"></category>'},
    {id: 'jwArray', xml: '<category id="jwArray"></category>'}
];

describe('categories left behind by turning Snap off', () => {
    test('extensions only Snap loaded are hidden once it is off', () => {
        const shown = hideCategoriesLoadedForSnap(categories, new Set(['ctFunctions', 'jwArray']), runtimeWith());
        expect(shown.map(c => c.id)).toEqual(['pen']);
    });

    test('an extension the project or the library loaded stays', () => {
        const shown = hideCategoriesLoadedForSnap(categories, new Set(['ctFunctions']), runtimeWith());
        expect(shown.map(c => c.id)).toEqual(['pen', 'jwArray']);
        expect(hideCategoriesLoadedForSnap(categories, new Set(), runtimeWith())).toBe(categories);
    });

    test('a category whose blocks are in the project stays, so they can still be found', () => {
        const runtime = runtimeWith('motion_movesteps', 'jwArray_blank');
        const shown = hideCategoriesLoadedForSnap(categories, new Set(['ctFunctions', 'jwArray']), runtime);
        expect(shown.map(c => c.id)).toEqual(['pen', 'jwArray']);
    });

    test('projectUsesExtension matches the opcode prefix, not a lookalike', () => {
        expect(projectUsesExtension(runtimeWith('jwArray_get'), 'jwArray')).toBe(true);
        expect(projectUsesExtension(runtimeWith('jwArrayX_get'), 'jwArray')).toBe(false);
        expect(projectUsesExtension(runtimeWith(), 'ctFunctions')).toBe(false);
    });
});
