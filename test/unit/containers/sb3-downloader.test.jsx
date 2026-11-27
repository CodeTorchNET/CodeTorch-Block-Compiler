import React from 'react';
import configureStore from 'redux-mock-store';
import {shallowWithIntl} from '../../helpers/intl-helpers.jsx';
import SB3Downloader from '../../../src/containers/sb3-downloader.jsx';
import {LoadingState} from '../../../src/reducers/project-state';

jest.mock('../../../src/lib/tw-filesystem-api', () => ({available: () => false}));

describe('SB3Downloader', () => {
    const mockStore = configureStore();

    const finishDownload = cloudSaveable => {
        const store = mockStore({
            scratchGui: {
                tw: {fileHandle: null, cloudSaveable},
                projectState: {loadingState: LoadingState.SHOWING_WITH_ID},
                projectTitle: 'game',
                vm: {
                    saveProjectSb3: () => Promise.resolve(null),
                    saveProjectSb3Stream: () => null
                }
            }
        });
        const instance = shallowWithIntl(
            <SB3Downloader showSaveFilePicker={null}>{() => null}</SB3Downloader>,
            {context: {store}}
        ).dive().instance();
        instance.finishedSaving();
        return store.getActions().filter(a => a.type === 'scratch-gui/project-changed/SET_PROJECT_CHANGED');
    };

    test('a project saved to CodeTorch stays changed after a download', () => {
        expect(finishDownload(true)).toEqual([]);
    });

    test('a project only saved as files is marked saved by the download', () => {
        expect(finishDownload(false)).toEqual([
            {type: 'scratch-gui/project-changed/SET_PROJECT_CHANGED', changed: false}
        ]);
    });
});
