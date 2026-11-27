import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import VM from 'scratch-vm';
import AudioEngine from 'scratch-audio';

import {setProjectUnchanged} from '../reducers/project-changed';
import {setUsername} from '../reducers/tw';
import {
    LoadingStates,
    getIsLoadingWithId,
    manualUpdateProject,
    onLoadedProject,
    projectError
} from '../reducers/project-state';
import log from './log';
import storage from './storage';
import * as collabSnapshot from './collab-snapshot';
import rewindController from './rewind/controller';
import {loadRecoveredState, peekPendingRecovery} from './rewind/recover';
import * as safeOpen from './ct-safe-open';
import keepAudioRunning from './ct-audio-resume';
import {showStandardAlert} from '../reducers/alerts';

const {API_HOST, TRUSTED_IFRAME_HOST} = require('../lib/brand');

const SECURITY_CRITICAL_FONTS = [
    'Helvetica Neue',
    'Helvetica',
    'Arial'
];

const vmManagerHOC = function (WrappedComponent) {
    class VMManager extends React.Component {
        constructor (props) {
            super(props);
            this.state = {
                canUseCloud: false
            };
            bindAll(this, [
                'loadProject'
            ]);
        }
        componentDidMount () {
            if (!this.props.vm.initialized) {
                window.vm = this.props.vm;
                try {
                    this.audioEngine = new AudioEngine();
                    this.props.vm.attachAudioEngine(this.audioEngine);
                    keepAudioRunning(this.audioEngine.audioContext);
                } catch (e) {
                    log.error('could not create scratch-audio', e);
                }
                for (const font of SECURITY_CRITICAL_FONTS) {
                    this.props.vm.runtime.fontManager.restrictFont(font);
                }
                this.props.vm.initialized = true;
                this.props.vm.setLocale(this.props.locale, this.props.messages);
            }
            if (!this.props.isPlayerOnly && !this.props.isStarted && !safeOpen.isHeld()) {
                this.props.vm.start();
            }
        }
        componentDidUpdate (prevProps) {
            if (this.props.isLoadingWithId && this.props.fontsLoaded &&
                (!prevProps.isLoadingWithId || !prevProps.fontsLoaded)) {
                this.loadProject();
            }
            if (!this.props.isPlayerOnly && !this.props.isStarted && !safeOpen.isHeld()) {
                this.props.vm.start();
            }
            if (this.props.isStarted && !prevProps.isStarted && safeOpen.isHeld()) {
                safeOpen.runtimeStarted(this.props.projectId);
            }
        }
        loadProject () {
 
            rewindController.projectUnloaded();
            const held = !this.props.isPlayerOnly && safeOpen.beginLoad(this.props.projectId);
            if (held) this.props.onShowSafeOpenAlert();
            this.props.vm.quit();
            return storage.loadCustomAchievementData()
                .then(({accessToken, customAchievements}) => {
                    const additionalData = {
                        projectId: this.props.projectId,
                        authToken: accessToken,
                        API_HOST: API_HOST,
                        TRUSTED_IFRAME_HOST: TRUSTED_IFRAME_HOST,
                        customAchievements: customAchievements,
                        canRecieveAchievement: !this.props.hasEverEnteredEditor,
                        canSave: this.props.canSave
                    };
                    const username = storage.username || '';
                    this.props.onSetUsername(username);

                    if (username !== ''){
                        this.setState({canUseCloud: true});
                    }

                    const recovering = !!(this.props.projectData && this.props.projectData.ctRewindRecovery);
                    const recovery = recovering ? peekPendingRecovery(this.props.projectId) : null;
                    const loading = recovering ?
                        (recovery ?
                            loadRecoveredState(this.props.vm, recovery.state, additionalData) :
                            Promise.reject(new Error('rewind: no recovered version to load'))) :
                        this.props.vm.loadProject(this.props.projectData, additionalData);
                    loading
                        .then(() => {
                            if (!recovering) collabSnapshot.applySnapshotIds(this.props.vm);
                            collabSnapshot.markReady();
                            rewindController.projectLoaded(this.props.vm, this.props.projectId);

                            this.props.onLoadedProject(this.props.loadingState, this.props.canSave);
                            setTimeout(() => this.props.onSetProjectUnchanged());
                            if (recovering && this.props.canSave) setTimeout(() => this.props.onSaveProject());

                            if (!this.props.isStarted) {
                                setTimeout(() => this.props.vm.renderer.draw());
                            }
                            if (!this.props.isPlayerOnly && !safeOpen.isHeld()) {
                                safeOpen.runtimeStarted(this.props.projectId);
                            }
                        })
                        .catch(e => {
                            if (recovery) recovery.failed = true;
                            collabSnapshot.markReady();
                            this.props.onError(e);
                        });
                })
                .catch(e => {
                    collabSnapshot.markReady();
                    this.props.onError(e);
                });
        }
        render () {
            const {
                fontsLoaded,
                loadingState,
                locale,
                messages,
                isStarted,
                onError: onErrorProp,
                onLoadedProject: onLoadedProjectProp,
                onSaveProject,
                onSetProjectUnchanged,
                onShowSafeOpenAlert: _onShowSafeOpenAlert,
                projectData,
                isLoadingWithId: isLoadingWithIdProp,
                vm,
                ...componentProps
            } = this.props;
            return (
                <WrappedComponent
                    isLoading={isLoadingWithIdProp}
                    vm={vm}
                    canUseCloud={this.state.canUseCloud}
                    {...componentProps}
                />
            );
        }
    }

    VMManager.propTypes = {
        canSave: PropTypes.bool,
        cloudHost: PropTypes.string,
        fontsLoaded: PropTypes.bool,
        isLoadingWithId: PropTypes.bool,
        isPlayerOnly: PropTypes.bool,
        isStarted: PropTypes.bool,
        loadingState: PropTypes.oneOf(LoadingStates),
        locale: PropTypes.string,
        messages: PropTypes.objectOf(PropTypes.string),
        onError: PropTypes.func,
        onLoadedProject: PropTypes.func,
        onSaveProject: PropTypes.func,
        onShowSafeOpenAlert: PropTypes.func,
        onSetProjectUnchanged: PropTypes.func,
        projectData: PropTypes.oneOfType([PropTypes.object, PropTypes.string]),
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        username: PropTypes.string,
        vm: PropTypes.instanceOf(VM).isRequired,
        hasEverEnteredEditor: PropTypes.bool,
        onSetUsername: PropTypes.func
    };

    const mapStateToProps = state => {
        const loadingState = state.scratchGui.projectState.loadingState;
        return {
            fontsLoaded: state.scratchGui.fontsLoaded,
            isLoadingWithId: getIsLoadingWithId(loadingState),
            locale: state.locales.locale,
            messages: state.locales.messages,
            projectData: state.scratchGui.projectState.projectData,
            projectId: state.scratchGui.projectState.projectId,
            loadingState: loadingState,
            isPlayerOnly: state.scratchGui.mode.isPlayerOnly,
            isStarted: state.scratchGui.vmStatus.started,
            hasEverEnteredEditor: state.scratchGui.mode.hasEverEnteredEditor
        };
    };

    const mapDispatchToProps = dispatch => ({
        onError: error => dispatch(projectError(error)),
        onLoadedProject: (loadingState, canSave) =>
            dispatch(onLoadedProject(loadingState, canSave, true)),
        onSetProjectUnchanged: () => dispatch(setProjectUnchanged()),
        onSaveProject: () => dispatch(manualUpdateProject()),
        onSetUsername: username => dispatch(setUsername(username)),
        onShowSafeOpenAlert: () => dispatch(showStandardAlert('ctSafeOpen'))
    });

    const mergeProps = (stateProps, dispatchProps, ownProps) => Object.assign(
        {}, stateProps, dispatchProps, ownProps
    );

    return connect(
        mapStateToProps,
        mapDispatchToProps,
        mergeProps
    )(VMManager);
};

export default vmManagerHOC;
