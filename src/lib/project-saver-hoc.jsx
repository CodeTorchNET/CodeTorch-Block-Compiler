import bindAll from 'lodash.bindall';
import React from 'react';
import PropTypes from 'prop-types';
import {connect} from 'react-redux';
import VM from 'scratch-vm';

import collectMetadata from '../lib/collect-metadata';
import log from '../lib/log';
import storage from '../lib/storage';
import dataURItoBlob from '../lib/data-uri-to-blob';
import saveProjectToServer from '../lib/save-project-to-server';
import {reportLessonSaveResult} from '../lib/ct-lesson-messages';
import {getLessonId} from '../lib/ct-url-flags';
import {uploadDirtyAssets} from '../lib/ct-asset-upload';
import {applyNewProjectDefaults} from '../lib/ct-pm-gui';

import {
    showAlertWithTimeout,
    showStandardAlert
} from '../reducers/alerts';
import {setAutoSaveTimeoutId} from '../reducers/timeout';
import {setProjectUnchanged} from '../reducers/project-changed';
import {setCloudSaveable} from '../reducers/tw';
import rewindHooks from './rewind/hooks';
import {COPY_CHANGED, noteDraftState} from './draft';
import {setDraftState} from '../reducers/draft';
import {fetchProjectMeta} from './tw-project-meta-fetcher-hoc';
import rewindController from './rewind/controller';
import {isInRoom, whenInRoom} from './collab-room-link';
import {
    LoadingStates,
    autoUpdateProject,
    createProject,
    doneCreatingProject,
    doneUpdatingProject,
    getIsAnyCreatingNewState,
    getIsCreatingCopy,
    getIsCreatingNew,
    getIsLoading,
    getIsManualUpdating,
    getIsRemixing,
    getIsShowingWithId,
    getIsShowingWithoutId,
    getIsUpdating,
    projectError
} from '../reducers/project-state';

/**
 * Higher Order Component to provide behavior for saving projects.
 * @param {React.Component} WrappedComponent the component to add project saving functionality to
 * @returns {React.Component} WrappedComponent with project saving functionality added
 *
 * <ProjectSaverHOC>
 *     <WrappedComponent />
 * </ProjectSaverHOC>
 */
const ROOM_REJOIN_WAIT_MS = 10000;

const ProjectSaverHOC = function (WrappedComponent) {
    class ProjectSaverComponent extends React.Component {
        constructor (props) {
            super(props);
            bindAll(this, [
                'getProjectThumbnail',
                'leavePageConfirm',
                'tryToAutoSave',
                'isOutsideItsRoom',
                'rescheduleAutoSave',
                'countChange',
                'handleOnline'
            ]);
            this.changeCount = 0;
        }
        componentWillMount () {
            if (typeof window === 'object') {
                // Note: it might be better to use a listener instead of assigning onbeforeunload;
                // but then it'd be hard to turn this listening off in our tests
                window.onbeforeunload = e => this.leavePageConfirm(e);
            }

            // Allow the GUI consumer to pass in a function to receive a trigger
            // for triggering thumbnail or whole project saves.
            // These functions are called with null on unmount to prevent stale references.
            this.props.onSetProjectThumbnailer(this.getProjectThumbnail);
            this.props.onSetProjectSaver(this.tryToAutoSave);
        }
        componentDidMount () {
            this.props.vm.on('PROJECT_CHANGED', this.countChange);
            this.props.onSetCloudSaveable(!!this.props.isShowingSaveable);
            if (typeof window === 'object') window.addEventListener('online', this.handleOnline);
        }
        componentDidUpdate (prevProps) {
            if (!!this.props.isShowingSaveable !== !!prevProps.isShowingSaveable) {
                this.props.onSetCloudSaveable(!!this.props.isShowingSaveable);
            }
            if (!this.props.isAnyCreatingNewState && prevProps.isAnyCreatingNewState) {
                this.reportTelemetryEvent('projectWasCreated');
            }
            if (!this.props.isLoading && prevProps.isLoading) {
                this.reportTelemetryEvent('projectDidLoad');
            }

            if (this.props.projectChanged && !prevProps.projectChanged) {
                this.scheduleAutoSave();
            }
            if (this.props.isUpdating && !prevProps.isUpdating) {
                this.updateProjectToStorage();
            }
            if (!this.props.isUpdating && prevProps.isUpdating && this.props.projectChanged) {
                this.scheduleAutoSave();
            }
            if (this.props.isCreatingNew && !prevProps.isCreatingNew) {
                this.createNewProjectToStorage();
            }
            if (this.props.isCreatingCopy && !prevProps.isCreatingCopy) {
                this.createCopyToStorage();
            }
            if (this.props.isRemixing && !prevProps.isRemixing) {
                this.props.onRemixing(true);
                this.createRemixToStorage();
            } else if (!this.props.isRemixing && prevProps.isRemixing) {
                this.props.onRemixing(false);
            }

            // see if we should "create" the current project on the server
            //
            // don't try to create or save immediately after trying to create
            if (prevProps.isCreatingNew) return;
            // if we're newly able to create this project, create it!
            if (this.isShowingCreatable(this.props) && !this.isShowingCreatable(prevProps)) {
                this.props.onCreateProject();
            }

            // see if we should save/update the current project on the server
            //
            // don't try to save immediately after trying to save
            if (prevProps.isUpdating) return;
            // if we're newly able to save this project, save it!
            const becameAbleToSave = this.props.canSave && !prevProps.canSave;
            const becameShared = this.props.isShared && !prevProps.isShared;
            if (this.props.isShowingSaveable && (becameAbleToSave || becameShared) && !this.isOutsideItsRoom()) {
                this.props.onAutoUpdateProject();
            }
        }
        componentWillUnmount () {
            this.props.vm.off('PROJECT_CHANGED', this.countChange);
            this.props.onSetCloudSaveable(false);
            if (typeof window === 'object') window.removeEventListener('online', this.handleOnline);
            this.clearAutoSaveTimeout();
            // Cant unset the beforeunload because it might no longer belong to this component
            // i.e. if another of this component has been mounted before this one gets unmounted
            // which happens when going from project to editor view.
            // window.onbeforeunload = undefined; // eslint-disable-line no-undefined
            // Remove project thumbnailer function since the components are unmounting
            this.props.onSetProjectThumbnailer(null);
            this.props.onSetProjectSaver(null);
        }
        countChange () {
            this.changeCount++;
        }
        /**
         * The connection is back.
         */
        handleOnline () {
            if (this.props.isUpdating) return;
            this.tryToAutoSave();
        }
        leavePageConfirm (e) {
            if (this.props.projectChanged) {
                // both methods of returning a value may be necessary for browser compatibility
                (e || window.event).returnValue = true;
                return true;
            }
            return; // Returning undefined prevents the prompt from coming up
        }
        clearAutoSaveTimeout () {
            if (this.props.autoSaveTimeoutId !== null) {
                clearTimeout(this.props.autoSaveTimeoutId);
                this.props.setAutoSaveTimeoutId(null);
            }
        }
        scheduleAutoSave () {
            if (this.props.isShowingSaveable && this.props.autoSaveTimeoutId === null) {
                const timeoutId = setTimeout(this.tryToAutoSave,
                    this.props.autoSaveIntervalSecs * 1000);
                this.props.setAutoSaveTimeoutId(timeoutId);
            }
        }
        /**
         * A tab that has a collaboration room but is not in it right now (paused, disconnected, still catching up) holds an older project than the room does.
         * @returns {boolean} whether a save now would write a copy the room has moved past.
         */
        isOutsideItsRoom () {
            return !!this.props.isCollabActive && !isInRoom();
        }
        /**
         * Start the autosave timer again whatever its state.
         */
        rescheduleAutoSave () {
            if (this.props.autoSaveTimeoutId !== null) clearTimeout(this.props.autoSaveTimeoutId);
            if (!this.props.isShowingSaveable) {
                this.props.setAutoSaveTimeoutId(null);
                return;
            }
            this.props.setAutoSaveTimeoutId(setTimeout(this.tryToAutoSave, this.props.autoSaveIntervalSecs * 1000));
        }
        tryToAutoSave () {
            if (this.isOutsideItsRoom()) {
                this.rescheduleAutoSave();
                return;
            }
            if (this.props.projectChanged && this.props.isShowingSaveable) {
                this.props.onAutoUpdateProject();
            }
        }
        isShowingCreatable (props) {
            return props.canCreateNew && props.isShowingWithoutId;
        }
        updateProjectToStorage () {
            const projectId = this.props.reduxProjectId;
            if (this.isOutsideItsRoom() && !this.props.isManualUpdating) {
                this.props.onUpdatedProject(this.props.loadingState);
                this.rescheduleAutoSave();
                return Promise.resolve();
            }
            this.props.onShowSavingAlert();
            const ready = this.isOutsideItsRoom() ? whenInRoom(ROOM_REJOIN_WAIT_MS) : Promise.resolve(true);
            return ready.then(() => this.storeProject(projectId))
                .catch(err => {
                    if (err !== COPY_CHANGED) throw err;
                    return this.adoptRoomCopy(projectId).then(adopted => {
                        if (!adopted) throw err;
                        return this.storeProject(projectId);
                    });
                })
                .then(() => {
                    // there's an http response object available here, but we don't need to examine
                    // it, because there are no values contained in it that we care about
                    this.props.onUpdatedProject(this.props.loadingState);
                    this.props.onShowSaveSuccessAlert();
                    reportLessonSaveResult({kind: 'update', ok: true, projectId: this.props.reduxProjectId});
                })
                .catch(err => {
                    if (err === COPY_CHANGED) {
                        this.props.onShowAlert('draftCopyChanged');
                        this.props.onProjectError(err);
                        return;
                    }
                    // user the chance to download or retry the save manually.
                    this.showSaveFailure(err, 'savingError');
                    this.props.onProjectError(err);
                    reportLessonSaveResult({kind: 'update', ok: false, error: err});
                });
        }
        /**
         * A save refused as naming the wrong copy.
         * @param {string} projectId project being saved
         * @returns {Promise<boolean>} whether the new copy was adopted
         */
        adoptRoomCopy (projectId) {
            const room = this.props.collabRoom;
            if (!this.props.isCollabActive || !room) return Promise.resolve(false);
            return fetchProjectMeta(projectId, false)
                .then(data => {
                    if (this.props.reduxProjectId !== projectId || data.collaboratorRoom !== room) return false;
                    noteDraftState(projectId, data.draft || null);
                    this.props.onSetDraftState(data.draft || null);
                    return true;
                })
                .catch(() => false);
        }
        createNewProjectToStorage () {
            // In a lesson the project already has its lesson title, which the server should keep.
            const requestParams = {};
            if (this.props.lessonMode) {
                if (this.props.reduxProjectTitle) requestParams.title = this.props.reduxProjectTitle;
                if (getLessonId()) requestParams.lesson = getLessonId();
                const classId = new URLSearchParams(location.search).get('classId');
                if (classId) requestParams.classId = classId;
            }
            return this.storeProject(null, requestParams)
                .then(response => {
                    const projectId = response.id.toString();
                    applyNewProjectDefaults(this.props.vm, response.new_project_defaults);
                    this.props.onCreatedProject(projectId, this.props.loadingState);
                    rewindController.projectCreated(this.props.vm, projectId);
                    reportLessonSaveResult({kind: 'create', ok: true, projectId: projectId});
                })
                .catch(err => {
                    this.showSaveFailure(err, 'creatingError');
                    this.props.onProjectError(err);
                    reportLessonSaveResult({kind: 'create', ok: false, error: err});
                });
        }
        createCopyToStorage () {
            this.props.onShowCreatingCopyAlert();
            return this.storeProject(null, {
                originalId: this.props.reduxProjectId,
                isCopy: 1,
                title: this.props.reduxProjectTitle
            })
                .then(response => {
                    this.props.onCreatedProject(response.id.toString(), this.props.loadingState);
                    this.props.onShowCopySuccessAlert();
                    reportLessonSaveResult({kind: 'copy', ok: true, projectId: response.id.toString()});
                })
                .catch(err => {
                    this.showSaveFailure(err, 'creatingError');
                    this.props.onProjectError(err);
                    reportLessonSaveResult({kind: 'copy', ok: false, error: err});
                });
        }
        createRemixToStorage () {
            this.props.onShowCreatingRemixAlert();
            const requestParams = {
                originalId: this.props.reduxProjectId,
                isRemix: 1,
                title: this.props.reduxProjectTitle
            };
            if (this.props.isScratchProject) {
                requestParams.source = 'scratch';
                
                // Mark all assets as dirty so storeProject() will upload them
                // to the CodeTorch S3/Backend instead of relying on Scratch CDNs
                // originally we were going to optimize and load from Scratch CDN until user modifies
                // but with how bad Scratch has been this is safer
                this.props.vm.assets.forEach(asset => {
                    asset.clean = false;
                });
            }

            return this.storeProject(null, requestParams)
                .then(response => {
                    this.props.onCreatedProject(response.id.toString(), this.props.loadingState);
                    this.props.onShowRemixSuccessAlert();
                    reportLessonSaveResult({kind: 'remix', ok: true, projectId: response.id.toString()});
                })
                .catch(err => {
                    this.showSaveFailure(err, 'creatingError');
                    this.props.onProjectError(err);
                    reportLessonSaveResult({kind: 'remix', ok: false, error: err});
                });
        }
        /**
         * Show why a save or create failed.
         * @param {*} err What the save rejected with
         * @param {string} fallbackAlertId Alert for any other failure
         */
        showSaveFailure (err, fallbackAlertId) {
            if (err && err.name === 'AssetsNotSavedError') {
                this.props.onShowAlert('ctAssetSaveError', {summary: err.summary});
            } else if (err && err.name === 'ProjectTooBigError') {
                this.props.onShowAlert('ctProjectTooBig', {sizeBytes: err.sizeBytes, limit: err.limit});
            } else {
                this.props.onShowAlert(fallbackAlertId);
            }
        }
        /**
         * storeProject:
         * @param  {number|string|undefined} projectId - defined value will PUT/update; undefined/null will POST/create
         * @return {Promise} - resolves with json object containing project's existing or new id
         * @param {?object} requestParams - object of params to add to request body
         */
        storeProject (projectId, requestParams) {
            requestParams = requestParams || {};
            this.clearAutoSaveTimeout();
            // Serialize VM state now before embarking on
            // the asynchronous journey of storing assets to
            // the server. This ensures that assets don't update
            // while in the process of saving a project (e.g. the
            // serialized project refers to a newer asset than what
            // we just finished saving).
            let savedVMState;
            try {
                savedVMState = this.props.vm.toJSON();
            } catch (err) {
                log.error(err);
                return Promise.reject(err);
            }
            const changesAtSnapshot = this.changeCount;
            return uploadDirtyAssets(storage, this.props.vm.assets, this.props.vm.runtime)
                .then(() => this.props.onUpdateProjectData(projectId, savedVMState, requestParams))
                .then(response => {
                    if (this.changeCount === changesAtSnapshot) {
                        this.props.onSetProjectUnchanged();
                    }
                    const id = response.id.toString();
                    rewindHooks.afterSave({projectId: id, revision: response.contentRevision});
                    if (id && this.props.onUpdateProjectThumbnail) {
                        this.storeProjectThumbnail(id);
                    }
                    this.reportTelemetryEvent('projectDidSave');
                    return response;
                })
                .catch(err => {
                    log.error(err);
                    throw err; // pass the error up the chain
                });
        }

        /**
         * Store a snapshot of the project once it has been saved/created.
         * Needs to happen _after_ save because the project must have an ID.
         * @param {!string} projectId - id of the project, must be defined.
         */
        storeProjectThumbnail (projectId) {
            try {
                this.getProjectThumbnail(dataURI => {
                    this.props.onUpdateProjectThumbnail(projectId, dataURItoBlob(dataURI));
                });
            } catch (e) {
                log.error('Project thumbnail save error', e);
                // This is intentionally fire/forget because a failure
                // to save the thumbnail is not vitally important to the user.
            }
        }

        getProjectThumbnail (callback) {
            this.props.vm.postIOData('video', {forceTransparentPreview: true});
            this.props.vm.renderer.requestSnapshot(dataURI => {
                this.props.vm.postIOData('video', {forceTransparentPreview: false});
                callback(dataURI);
            });
            this.props.vm.renderer.draw();
        }

        /**
         * Report a telemetry event.
         * @param {string} event - one of `projectWasCreated`, `projectDidLoad`, `projectDidSave`, `projectWasUploaded`
         */
        // TODO make a telemetry HOC and move this stuff there
        reportTelemetryEvent (event) {
            try {
                if (this.props.onProjectTelemetryEvent) {
                    const metadata = collectMetadata(this.props.vm, this.props.reduxProjectTitle, this.props.locale);
                    this.props.onProjectTelemetryEvent(event, metadata);
                }
            } catch (e) {
                log.error('Telemetry error', event, e);
                // This is intentionally fire/forget because a failure
                // to report telemetry should not block saving
            }
        }

        render () {
            const {
                /* eslint-disable no-unused-vars */
                autoSaveTimeoutId,
                autoSaveIntervalSecs,
                isCreatingCopy,
                isCreatingNew,
                projectChanged,
                isAnyCreatingNewState,
                isLoading,
                isManualUpdating,
                isRemixing,
                isShowingSaveable,
                isShowingWithId,
                isShowingWithoutId,
                isUpdating,
                loadingState,
                onAutoUpdateProject,
                onCreatedProject,
                onCreateProject,
                onProjectError,
                onRemixing,
                onSetProjectUnchanged,
                onSetCloudSaveable,
                onSetDraftState,
                isCollabActive,
                collabRoom,
                onSetProjectThumbnailer,
                onSetProjectSaver,
                onShowAlert,
                onShowCopySuccessAlert,
                onShowRemixSuccessAlert,
                onShowCreatingCopyAlert,
                onShowCreatingRemixAlert,
                onShowSaveSuccessAlert,
                onShowSavingAlert,
                onUpdatedProject,
                onUpdateProjectData,
                onUpdateProjectThumbnail,
                reduxProjectId,
                reduxProjectTitle,
                setAutoSaveTimeoutId: setAutoSaveTimeoutIdProp,
                /* eslint-enable no-unused-vars */
                ...componentProps
            } = this.props;
            return (
                <WrappedComponent
                    isCreating={isAnyCreatingNewState}
                    {...componentProps}
                />
            );
        }
    }

    ProjectSaverComponent.propTypes = {
        autoSaveIntervalSecs: PropTypes.number.isRequired,
        autoSaveTimeoutId: PropTypes.number,
        canCreateNew: PropTypes.bool,
        canSave: PropTypes.bool,
        isAnyCreatingNewState: PropTypes.bool,
        isCreatingCopy: PropTypes.bool,
        isCreatingNew: PropTypes.bool,
        isLoading: PropTypes.bool,
        isManualUpdating: PropTypes.bool,
        isRemixing: PropTypes.bool,
        isShared: PropTypes.bool,
        isShowingSaveable: PropTypes.bool,
        isScratchProject: PropTypes.bool,
        isShowingWithId: PropTypes.bool,
        isShowingWithoutId: PropTypes.bool,
        isUpdating: PropTypes.bool,
        lessonMode: PropTypes.bool,
        loadingState: PropTypes.oneOf(LoadingStates),
        locale: PropTypes.string.isRequired,
        onAutoUpdateProject: PropTypes.func,
        onCreateProject: PropTypes.func,
        onCreatedProject: PropTypes.func,
        onProjectError: PropTypes.func,
        onProjectTelemetryEvent: PropTypes.func,
        onRemixing: PropTypes.func,
        onSetCloudSaveable: PropTypes.func,
        onSetProjectSaver: PropTypes.func.isRequired,
        onSetProjectThumbnailer: PropTypes.func.isRequired,
        onSetProjectUnchanged: PropTypes.func.isRequired,
        onSetDraftState: PropTypes.func,
        isCollabActive: PropTypes.bool,
        collabRoom: PropTypes.string,
        onShowAlert: PropTypes.func,
        onShowCopySuccessAlert: PropTypes.func,
        onShowCreatingCopyAlert: PropTypes.func,
        onShowCreatingRemixAlert: PropTypes.func,
        onShowRemixSuccessAlert: PropTypes.func,
        onShowSaveSuccessAlert: PropTypes.func,
        onShowSavingAlert: PropTypes.func,
        onUpdateProjectData: PropTypes.func.isRequired,
        onUpdateProjectThumbnail: PropTypes.func,
        onUpdatedProject: PropTypes.func,
        projectChanged: PropTypes.bool,
        reduxProjectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        reduxProjectTitle: PropTypes.string,
        setAutoSaveTimeoutId: PropTypes.func.isRequired,
        vm: PropTypes.instanceOf(VM).isRequired
    };
    ProjectSaverComponent.defaultProps = {
        autoSaveIntervalSecs: 120, // 2 minutes = 120 seconds
        onRemixing: () => {},
        onSetProjectThumbnailer: () => {},
        onSetProjectSaver: () => {},
        onSetCloudSaveable: () => {},
        onUpdateProjectData: saveProjectToServer
    };
    const mapStateToProps = (state, ownProps) => {
        const loadingState = state.scratchGui.projectState.loadingState;
        const isShowingWithId = getIsShowingWithId(loadingState);
        return {
            autoSaveTimeoutId: state.scratchGui.timeout.autoSaveTimeoutId,
            isAnyCreatingNewState: getIsAnyCreatingNewState(loadingState),
            isLoading: getIsLoading(loadingState),
            isCreatingCopy: getIsCreatingCopy(loadingState),
            isCreatingNew: getIsCreatingNew(loadingState),
            isRemixing: getIsRemixing(loadingState),
            isShowingSaveable: ownProps.canSave && isShowingWithId,
            isShowingWithId: isShowingWithId,
            isShowingWithoutId: getIsShowingWithoutId(loadingState),
            isUpdating: getIsUpdating(loadingState),
            isManualUpdating: getIsManualUpdating(loadingState),
            loadingState: loadingState,
            locale: state.locales.locale,
            projectChanged: state.scratchGui.projectChanged,
            isCollabActive: state.scratchGui.collaboration.isCollabActive,
            collabRoom: state.scratchGui.collaboration.session.room,
            reduxProjectId: state.scratchGui.projectState.projectId,
            reduxProjectTitle: state.scratchGui.projectTitle,
            vm: state.scratchGui.vm,
            isScratchProject: state.scratchGui.projectState.isScratchProject
        };
    };
    const mapDispatchToProps = dispatch => ({
        onAutoUpdateProject: () => dispatch(autoUpdateProject()),
        onCreatedProject: (projectId, loadingState) => dispatch(doneCreatingProject(projectId, loadingState)),
        onCreateProject: () => dispatch(createProject()),
        onProjectError: error => dispatch(projectError(error)),
        onSetProjectUnchanged: () => dispatch(setProjectUnchanged()),
        onSetCloudSaveable: cloudSaveable => dispatch(setCloudSaveable(cloudSaveable)),
        onSetDraftState: draftState => dispatch(setDraftState(draftState)),
        onShowAlert: (alertType, data) => dispatch(showStandardAlert(alertType, data)),
        onShowCopySuccessAlert: () => showAlertWithTimeout(dispatch, 'createCopySuccess'),
        onShowRemixSuccessAlert: () => showAlertWithTimeout(dispatch, 'createRemixSuccess'),
        onShowCreatingCopyAlert: () => showAlertWithTimeout(dispatch, 'creatingCopy'),
        onShowCreatingRemixAlert: () => showAlertWithTimeout(dispatch, 'creatingRemix'),
        onShowSaveSuccessAlert: () => showAlertWithTimeout(dispatch, 'saveSuccess'),
        onShowSavingAlert: () => showAlertWithTimeout(dispatch, 'saving'),
        onUpdatedProject: loadingState => dispatch(doneUpdatingProject(loadingState)),
        setAutoSaveTimeoutId: id => dispatch(setAutoSaveTimeoutId(id))
    });
    // Allow incoming props to override redux-provided props. Used to mock in tests.
    const mergeProps = (stateProps, dispatchProps, ownProps) => Object.assign(
        {}, stateProps, dispatchProps, ownProps
    );
    return connect(
        mapStateToProps,
        mapDispatchToProps,
        mergeProps
    )(ProjectSaverComponent);
};

export {
    ProjectSaverHOC as default
};
