import React from 'react';
import {FormattedMessage} from 'react-intl';

import styles from './ct-broken-costume.css';

/**
 * Shown instead of the paint editor when the selected costume's file couldn't load.
 * @returns {React.ReactElement} The notice
 */
const BrokenCostumeNotice = () => (
    <div className={styles.notice}>
        <div className={styles.title}>
            <FormattedMessage
                defaultMessage="This costume couldn't load"
                description="Shown in place of the paint editor when a costume's file could not be loaded"
                id="ct.paintEditor.brokenTitle"
            />
        </div>
        <div className={styles.detail}>
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Your project keeps the original file, so reloading the page may bring it back. Editing is turned off until then so the original doesn't get replaced."
                description="Explains why a costume that could not load cannot be edited"
                id="ct.paintEditor.brokenDetail"
            />
        </div>
    </div>
);

export default BrokenCostumeNotice;
