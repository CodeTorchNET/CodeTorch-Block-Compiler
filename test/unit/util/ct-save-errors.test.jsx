import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {IntlProvider} from 'react-intl';
import {
    AssetUploadError,
    buildAssetFailureSummary,
    classifyUploadFailure,
    findAssetUses,
    formatBytes,
    isSizeRefusal,
    parseSizeLimit
} from '../../../src/lib/ct-save-errors';
import {AssetSaveErrorContent, ProjectTooBigContent} from '../../../src/lib/alerts/ct-save-errors.jsx';
import alertsReducer, {showStandardAlert} from '../../../src/reducers/alerts';

const costume = (name, assetId) => ({name, assetId, asset: {assetId}});
const sound = (name, assetId) => ({name, assetId, asset: {assetId}});

const makeRuntime = () => {
    const bossSprite = {
        name: 'Boss',
        costumes: [costume('boss1', 'c1')],
        sounds: [sound('theme song', 'big'), sound('roar', 's2')]
    };
    return {
        targets: [
            {isOriginal: true, isStage: false, sprite: bossSprite},
            {isOriginal: false, isStage: false, sprite: bossSprite},
            {
                isOriginal: true,
                isStage: false,
                sprite: {name: 'Hero', costumes: [costume('hero1', 'c2')], sounds: [sound('theme', 'big')]}
            },
            {
                isOriginal: true,
                isStage: true,
                sprite: {name: 'Stage', costumes: [costume('sky', 'bd1')], sounds: [sound('music', 'big')]}
            },
            {
                isOriginal: true,
                isStage: false,
                sprite: {name: 'Cat', costumes: [], sounds: [sound('meow again', 'big')]}
            }
        ],
        fontManager: {fonts: [{system: false, family: 'Comic', asset: {assetId: 'f1'}}]}
    };
};

const sizeError = () => new AssetUploadError(400, 'Asset size exceeds 25MB limit.');

describe('findAssetUses', () => {
    test('finds a sprite sound', () => {
        expect(findAssetUses(makeRuntime(), 's2')).toEqual([
            {kind: 'sound', isStage: false, targetName: 'Boss', assetName: 'roar'}
        ]);
    });
    test('finds a backdrop on the stage', () => {
        expect(findAssetUses(makeRuntime(), 'bd1')).toEqual([
            {kind: 'costume', isStage: true, targetName: null, assetName: 'sky'}
        ]);
    });
    test('finds a font', () => {
        expect(findAssetUses(makeRuntime(), 'f1')).toEqual([
            {kind: 'font', isStage: false, targetName: null, assetName: 'Comic'}
        ]);
    });
    test('a shared asset lists every use once, stage first, skipping clones', () => {
        const uses = findAssetUses(makeRuntime(), 'big');
        expect(uses.map(u => `${u.isStage ? 'Stage' : u.targetName}/${u.assetName}`)).toEqual([
            'Stage/music', 'Boss/theme song', 'Hero/theme', 'Cat/meow again'
        ]);
    });
    test('unknown asset has no uses', () => {
        expect(findAssetUses(makeRuntime(), 'nope')).toEqual([]);
        expect(findAssetUses(null, 'nope')).toEqual([]);
    });
});

describe('size refusals', () => {
    test('parseSizeLimit', () => {
        expect(parseSizeLimit('Asset size exceeds 25MB limit.')).toBe('25 MB');
        expect(parseSizeLimit('Asset size exceeds 10 MB limit.')).toBe('10 MB');
        expect(parseSizeLimit('max 26214400 bytes')).toBe('25 MB');
        expect(parseSizeLimit('Request body is too large.')).toBe(null);
        expect(parseSizeLimit(null)).toBe(null);
    });
    test('isSizeRefusal', () => {
        expect(isSizeRefusal(413, null)).toBe(true);
        expect(isSizeRefusal(400, 'Asset size exceeds 25MB limit.')).toBe(true);
        expect(isSizeRefusal(400, 'Invalid asset')).toBe(false);
        expect(isSizeRefusal(400, 'Probationary users are limited to 5MB per project file.')).toBe(true);
        expect(isSizeRefusal(500, 'too large')).toBe(false);
        expect(isSizeRefusal(null, null)).toBe(false);
    });
    test('classifyUploadFailure', () => {
        expect(classifyUploadFailure(sizeError())).toEqual({reason: 'tooBig', limit: '25 MB'});
        expect(classifyUploadFailure(new AssetUploadError(413, null))).toEqual({reason: 'tooBig', limit: null});
        expect(classifyUploadFailure(new AssetUploadError(500, 'oops'))).toEqual({reason: 'other', limit: null});
        expect(classifyUploadFailure(new AssetUploadError(null, null))).toEqual({reason: 'other', limit: null});
        expect(classifyUploadFailure(403)).toEqual({reason: 'other', limit: null});
    });
    test('formatBytes', () => {
        expect(formatBytes(31.7 * 1024 * 1024)).toBe('32 MB');
        expect(formatBytes(5.25 * 1024 * 1024)).toBe('5.3 MB');
        expect(formatBytes(2048)).toBe('2 KB');
    });
});

describe('buildAssetFailureSummary', () => {
    test('one size failure on a shared asset: two uses and "N more"', () => {
        const summary = buildAssetFailureSummary(makeRuntime(), [{asset: {assetId: 'big'}, error: sizeError()}]);
        expect(summary.total).toBe(1);
        expect(summary.moreFailures).toBe(0);
        expect(summary.anyTooBig).toBe(true);
        expect(summary.lines[0].reason).toBe('tooBig');
        expect(summary.lines[0].limit).toBe('25 MB');
        expect(summary.lines[0].uses.map(u => u.assetName)).toEqual(['music', 'theme song']);
        expect(summary.lines[0].moreUses).toBe(2);
    });
    test('size failures come before other failures; duplicates are listed once', () => {
        const summary = buildAssetFailureSummary(makeRuntime(), [
            {asset: {assetId: 's2'}, error: new AssetUploadError(500, null)},
            {asset: {assetId: 'c1'}, error: new AssetUploadError(413, null)},
            {asset: {assetId: 'c1'}, error: new AssetUploadError(413, null)}
        ]);
        expect(summary.total).toBe(2);
        expect(summary.lines.map(l => [l.assetId, l.reason])).toEqual([['c1', 'tooBig'], ['s2', 'other']]);
    });
    test('caps the list and counts the rest', () => {
        const failures = [];
        for (let i = 0; i < 8; i++) failures.push({asset: {assetId: `x${i}`}, error: new AssetUploadError(502, null)});
        const summary = buildAssetFailureSummary(makeRuntime(), failures);
        expect(summary.lines.length).toBe(5);
        expect(summary.moreFailures).toBe(3);
        expect(summary.anyTooBig).toBe(false);
        expect(summary.lines[0].uses).toEqual([]);
    });
});

const text = node => renderToStaticMarkup(<IntlProvider locale="en">{node}</IntlProvider>)
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;|&#39;/g, '\'');

describe('alert text', () => {
    test('size failure with limit, used in many places', () => {
        const summary = buildAssetFailureSummary(makeRuntime(), [{asset: {assetId: 'big'}, error: sizeError()}]);
        expect(text(<AssetSaveErrorContent summary={summary} />)).toBe(
            'Your project didn\'t save.' +
            'The sound “music” on the Stage (also used in 3 other places) didn\'t save because it\'s too big. ' +
            'The limit is 25 MB.' +
            'Try a shorter sound or a smaller picture, then save again.'
        );
    });
    test('one use, other failure, unknown file, and more files', () => {
        const failures = [{asset: {assetId: 's2'}, error: new AssetUploadError(500, null)}];
        for (let i = 0; i < 6; i++) failures.push({asset: {assetId: `x${i}`}, error: new AssetUploadError(502, null)});
        const out = text(<AssetSaveErrorContent summary={buildAssetFailureSummary(makeRuntime(), failures)} />);
        expect(out).toContain('The sound “roar” in the sprite “Boss” couldn\'t be uploaded. Try saving again.');
        expect(out).toContain('A file in your project couldn\'t be uploaded.');
        expect(out).toContain('…and 2 more files.');
        expect(out).not.toContain('Try a shorter sound');
    });
    test('backdrop, too big without a stated limit', () => {
        const summary = buildAssetFailureSummary(makeRuntime(), [
            {asset: {assetId: 'bd1'}, error: new AssetUploadError(413, null)}
        ]);
        expect(text(<AssetSaveErrorContent summary={summary} />))
            .toContain('The backdrop “sky” didn\'t save because it\'s too big.Try');
    });
    test('project too big', () => {
        expect(text(<ProjectTooBigContent
            limit="50 MB"
            sizeBytes={52 * 1024 * 1024}
        />)).toContain('This project is too big to save. It is 52 MB and the limit is 50 MB.');
        expect(text(<ProjectTooBigContent sizeBytes={52 * 1024 * 1024} />))
            .toContain('This project is too big to save. It is 52 MB.Long lists');
        expect(text(<ProjectTooBigContent />)).toContain('This project is too big to save.Long lists');
    });
    test('the alerts reducer builds the content from the data', () => {
        const summary = buildAssetFailureSummary(makeRuntime(), [{asset: {assetId: 's2'}, error: sizeError()}]);
        const state = alertsReducer(undefined, showStandardAlert('ctAssetSaveError', {summary})); // eslint-disable-line no-undefined
        expect(state.alertsList).toHaveLength(1);
        expect(state.alertsList[0].showDownload).toBe(true);
        expect(text(<div>{state.alertsList[0].content}</div>))
            .toContain('The sound “roar” in the sprite “Boss” didn\'t save because it\'s too big. The limit is 25 MB.');
        const plain = alertsReducer(undefined, showStandardAlert('savingError')); // eslint-disable-line no-undefined
        expect(text(<div>{plain.alertsList[0].content}</div>)).toBe('Project could not save.');
    });
});
