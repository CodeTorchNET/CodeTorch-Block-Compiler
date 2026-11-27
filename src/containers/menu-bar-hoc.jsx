import {connect} from 'react-redux';
import PropTypes from 'prop-types';
import bindAll from 'lodash.bindall';
import React from 'react';
import SB3Downloader from './sb3-downloader.jsx';

const MenuBarHOC = function (WrappedComponent) {
    class MenuBarContainer extends React.PureComponent {
        constructor (props) {
            super(props);

            bindAll(this, [
                'confirmReadyToReplaceProject',
                'shouldSaveBeforeTransition'
            ]);
        }
        /**
         * Ask before replacing an unsaved project, when that would lose work.
         * @param {string} message The question to ask.
         * @param {function(string): (boolean|Promise<boolean>)} ask Shows the question; used unless a confirmWithMessage prop was given.
         * @returns {Promise<boolean>} Whether to go ahead.
         */
        confirmReadyToReplaceProject (message, ask) {
            if (!this.props.projectChanged || this.props.canCreateNew) return Promise.resolve(true);
            const confirmWith = this.props.confirmWithMessage || ask;
            return Promise.resolve(confirmWith(message));
        }
        shouldSaveBeforeTransition () {
            return (this.props.canSave && this.props.projectChanged);
        }
        render () {
            const {
                /* eslint-disable no-unused-vars */
                projectChanged,
                /* eslint-enable no-unused-vars */
                ...props
            } = this.props;
            return (
                <SB3Downloader
                    showSaveFilePicker={this.props.showSaveFilePicker}
                >
                    {(_className, _downloadProject, extended) => (
                        <WrappedComponent
                            confirmReadyToReplaceProject={this.confirmReadyToReplaceProject}
                            shouldSaveBeforeTransition={this.shouldSaveBeforeTransition}
                            handleSaveProject={extended.smartSave}
                            {...props}
                        />
                    )}
                </SB3Downloader>
            );
        }
    }

    MenuBarContainer.propTypes = {
        canCreateNew: PropTypes.bool,
        canSave: PropTypes.bool,
        confirmWithMessage: PropTypes.func,
        projectChanged: PropTypes.bool,
        showSaveFilePicker: PropTypes.func
    };
    const mapStateToProps = state => ({
        projectChanged: state.scratchGui.projectChanged
    });
    const mapDispatchToProps = () => ({});
    // Allow incoming props to override redux-provided props. Used to mock in tests.
    const mergeProps = (stateProps, dispatchProps, ownProps) => Object.assign(
        {}, stateProps, dispatchProps, ownProps
    );
    return connect(
        mapStateToProps,
        mapDispatchToProps,
        mergeProps
    )(MenuBarContainer);
};

export default MenuBarHOC;
