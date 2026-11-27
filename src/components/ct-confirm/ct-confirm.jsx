import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import ReactDOM from 'react-dom';
import {defineMessages} from 'react-intl';

import Box from '../box/box.jsx';
import Modal from '../modal/modal.jsx';

import styles from './ct-confirm.css';

const messages = defineMessages({
    ok: {
        defaultMessage: 'OK',
        description: 'Button in prompt for confirming the dialog',
        id: 'gui.prompt.ok'
    },
    cancel: {
        defaultMessage: 'Cancel',
        description: 'Button in prompt for cancelling the dialog',
        id: 'gui.prompt.cancel'
    }
});

const ConfirmDialog = props => (
    <Modal
        className={styles.modalContent}
        contentLabel={props.title}
        isRtl={props.isRtl}
        onRequestClose={props.onCancel}
    >
        <Box className={styles.body}>
            <p className={styles.message}>{props.message}</p>
            <Box className={styles.buttonRow}>
                <button
                    className={classNames(styles.button, styles.cancelButton)}
                    onClick={props.onCancel}
                >
                    {props.cancelLabel}
                </button>
                <button
                    autoFocus
                    className={classNames(styles.button, props.danger ? styles.dangerButton : styles.okButton)}
                    onClick={props.onOk}
                >
                    {props.okLabel}
                </button>
            </Box>
        </Box>
    </Modal>
);

ConfirmDialog.propTypes = {
    cancelLabel: PropTypes.string.isRequired,
    danger: PropTypes.bool,
    isRtl: PropTypes.bool,
    message: PropTypes.string.isRequired,
    okLabel: PropTypes.string.isRequired,
    onCancel: PropTypes.func.isRequired,
    onOk: PropTypes.func.isRequired,
    title: PropTypes.string.isRequired
};

/**
 * Ask a yes/no question in an editor dialog instead of window.confirm.
 * @param {object} options Dialog contents.
 * @param {object} options.intl react-intl object, for the default button labels.
 * @param {string} options.title Dialog title.
 * @param {string} options.message The question.
 * @param {string} [options.okLabel] Confirm button label; defaults to "OK".
 * @param {boolean} [options.danger] Show the confirm button as destructive.
 * @param {boolean} [options.isRtl] Lay the dialog out right to left.
 * @returns {Promise<boolean>} Whether the user confirmed.
 */
const ctConfirm = ({intl, title, message, okLabel, danger = false, isRtl = false}) => new Promise(resolve => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let settled = false;
    const finish = result => {
        if (settled) return;
        settled = true;
        ReactDOM.unmountComponentAtNode(host);
        host.remove();
        resolve(result);
    };
    ReactDOM.render(
        <ConfirmDialog
            cancelLabel={intl.formatMessage(messages.cancel)}
            danger={danger}
            isRtl={isRtl}
            message={message}
            okLabel={okLabel || intl.formatMessage(messages.ok)}
            title={title}
            onCancel={() => finish(false)} // eslint-disable-line react/jsx-no-bind
            onOk={() => finish(true)} // eslint-disable-line react/jsx-no-bind
        />,
        host
    );
});

export default ctConfirm;
