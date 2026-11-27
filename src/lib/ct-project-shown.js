import {getIsShowingProject, getIsUpdating} from '../reducers/project-state';

/**
 * @param {string} prevLoadingState The loading state before this update
 * @param {string} loadingState The loading state now
 * @returns {boolean} True when the project has just come on screen from loading, not from a save
 */
const shouldMarkShownProjectUnchanged = (prevLoadingState, loadingState) => (
    getIsShowingProject(loadingState) &&
    !getIsShowingProject(prevLoadingState) &&
    !getIsUpdating(prevLoadingState)
);

export default shouldMarkShownProjectUnchanged;
