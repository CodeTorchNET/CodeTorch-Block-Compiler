import shouldMarkShownProjectUnchanged from '../../../src/lib/ct-project-shown';
import {LoadingState} from '../../../src/reducers/project-state';

describe('marking the project on screen as having no unsaved changes', () => {
    test('a project that has just loaded has none', () => {
        expect(shouldMarkShownProjectUnchanged(LoadingState.LOADING_VM_WITH_ID, LoadingState.SHOWING_WITH_ID))
            .toBe(true);
        expect(shouldMarkShownProjectUnchanged(LoadingState.LOADING_VM_NEW_DEFAULT, LoadingState.SHOWING_WITHOUT_ID))
            .toBe(true);
        expect(shouldMarkShownProjectUnchanged(LoadingState.LOADING_VM_FILE_UPLOAD, LoadingState.SHOWING_WITH_ID))
            .toBe(true);
    });

    test('the end of a save keeps them: a failed save must leave the changes unsaved', () => {
        for (const saving of [
            LoadingState.AUTO_UPDATING,
            LoadingState.MANUAL_UPDATING,
            LoadingState.UPDATING_BEFORE_COPY,
            LoadingState.UPDATING_BEFORE_NEW
        ]) {
            expect(shouldMarkShownProjectUnchanged(saving, LoadingState.SHOWING_WITH_ID)).toBe(false);
        }
    });

    test('staying on screen changes nothing', () => {
        expect(shouldMarkShownProjectUnchanged(LoadingState.SHOWING_WITH_ID, LoadingState.SHOWING_WITH_ID))
            .toBe(false);
        expect(shouldMarkShownProjectUnchanged(LoadingState.SHOWING_WITH_ID, LoadingState.AUTO_UPDATING))
            .toBe(false);
    });
});
