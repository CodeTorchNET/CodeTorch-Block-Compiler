import React from 'react';
import PropTypes from 'prop-types';
import {FormattedMessage} from 'react-intl';

import {formatBytes} from '../ct-save-errors';

const Name = ({children}) => <b>{children}</b>;
Name.propTypes = {children: PropTypes.node};

/**
 * One place a file is used, e.g.
 * @param {object} props Props
 * @param {object} props.use From findAssetUses
 * @returns {React.ReactElement} The text
 */
const AssetUse = ({use}) => {
    const name = <Name>{use.assetName}</Name>;
    const target = <Name>{use.targetName}</Name>;
    if (use.kind === 'font') {
        return (
            <FormattedMessage
                defaultMessage="The font “{name}”"
                description="Names a custom font in the list of files that didn't save. {name} is the font's name."
                id="ct.alerts.saveErrorWhereFont"
                values={{name}}
            />
        );
    }
    if (use.isStage) {
        return use.kind === 'sound' ? (
            <FormattedMessage
                defaultMessage="The sound “{name}” on the Stage"
                description="Names a sound of the stage in the list of files that didn't save"
                id="ct.alerts.saveErrorWhereStageSound"
                values={{name}}
            />
        ) : (
            <FormattedMessage
                defaultMessage="The backdrop “{name}”"
                description="Names a backdrop in the list of files that didn't save"
                id="ct.alerts.saveErrorWhereBackdrop"
                values={{name}}
            />
        );
    }
    return use.kind === 'sound' ? (
        <FormattedMessage
            defaultMessage="The sound “{name}” in the sprite “{target}”"
            description="Names a sprite's sound in the list of files that didn't save. {target} is the sprite's name."
            id="ct.alerts.saveErrorWhereSpriteSound"
            values={{target, name}}
        />
    ) : (
        <FormattedMessage
            defaultMessage="The costume “{name}” in the sprite “{target}”"
            description="Names a sprite's costume in the list of files that didn't save. {target} is the sprite's name."
            id="ct.alerts.saveErrorWhereSpriteCostume"
            values={{target, name}}
        />
    );
};
AssetUse.propTypes = {use: PropTypes.object.isRequired};

/**
 * Where a failed file is used.
 * @param {object} props Props
 * @param {object} props.line A line from buildAssetFailureSummary
 * @returns {React.ReactElement} The text
 */
const AssetWhere = ({line}) => {
    const [first] = line.uses;
    if (!first) {
        return (
            <FormattedMessage
                defaultMessage="A file in your project"
                description="Stands for a file that didn't save when it isn't used by any sprite or the stage"
                id="ct.alerts.saveErrorWhereUnknown"
            />
        );
    }
    const others = line.uses.length - 1 + line.moreUses;
    if (others <= 0) return <AssetUse use={first} />;
    return (
        <FormattedMessage
            defaultMessage="{first} (also used in {count, plural, one {# other place} other {# other places}})"
            description="A file that didn't save is used in several places. {first} names one of them."
            id="ct.alerts.saveErrorWhereAlso"
            values={{
                first: <AssetUse use={first} />,
                count: others
            }}
        />
    );
};
AssetWhere.propTypes = {line: PropTypes.object.isRequired};

const AssetFailureLine = ({line}) => {
    const where = <AssetWhere line={line} />;
    if (line.reason === 'tooBig' && line.limit) {
        return (
            <FormattedMessage
                defaultMessage="{where} didn't save because it's too big. The limit is {limit}."
                description="One file that the server refused because it is over the size limit, e.g. 25 MB"
                id="ct.alerts.saveErrorTooBigLimit"
                values={{where, limit: line.limit}}
            />
        );
    }
    if (line.reason === 'tooBig') {
        return (
            <FormattedMessage
                defaultMessage="{where} didn't save because it's too big."
                description="One file that the server refused because it is too big"
                id="ct.alerts.saveErrorTooBig"
                values={{where}}
            />
        );
    }
    return (
        <FormattedMessage
            defaultMessage="{where} couldn't be uploaded. Try saving again."
            description="One file that didn't upload for a reason other than its size"
            id="ct.alerts.saveErrorUploadFailed"
            values={{where}}
        />
    );
};
AssetFailureLine.propTypes = {line: PropTypes.object.isRequired};

/**
 * The whole "files didn't save" alert.
 * @param {object} props Props
 * @param {object} props.summary From buildAssetFailureSummary
 * @returns {React.ReactElement} The alert's text
 */
const AssetSaveErrorContent = ({summary}) => (
    <div>
        <div>
            <FormattedMessage
                defaultMessage="Your project didn't save."
                description="First line of the alert listing the files that didn't save"
                id="ct.alerts.saveErrorTitle"
            />
        </div>
        {summary.lines.map((line, i) => (
            <div key={line.assetId || i}>
                <AssetFailureLine line={line} />
            </div>
        ))}
        {summary.moreFailures > 0 && (
            <div>
                <FormattedMessage
                    defaultMessage="…and {count, plural, one {# more file} other {# more files}}."
                    description="After the list of files that didn't save, how many more there are"
                    id="ct.alerts.saveErrorMoreFiles"
                    values={{count: summary.moreFailures}}
                />
            </div>
        )}
        {summary.anyTooBig && (
            <div>
                <FormattedMessage
                    defaultMessage="Try a shorter sound or a smaller picture, then save again."
                    description="Tip shown when a costume or sound didn't save because it is too big"
                    id="ct.alerts.saveErrorTooBigTip"
                />
            </div>
        )}
    </div>
);
AssetSaveErrorContent.propTypes = {summary: PropTypes.object.isRequired};

/**
 * The "project is too big" alert.
 * @param {object} props Props
 * @param {?number} props.sizeBytes Size of the project that was sent
 * @param {?string} props.limit The limit, if the server said
 * @returns {React.ReactElement} The alert's text
 */
const ProjectTooBigContent = ({sizeBytes, limit}) => {
    const size = typeof sizeBytes === 'number' ? formatBytes(sizeBytes) : null;
    let title;
    if (size && limit) {
        title = (
            <FormattedMessage
                defaultMessage="This project is too big to save. It is {size} and the limit is {limit}."
                description="The project is over the server's size limit. {size} and {limit} are like '52 MB'."
                id="ct.alerts.projectTooBigSizeLimit"
                values={{size, limit}}
            />
        );
    } else if (size) {
        title = (
            <FormattedMessage
                defaultMessage="This project is too big to save. It is {size}."
                description="The project is over the server's size limit. {size} is like '52 MB'."
                id="ct.alerts.projectTooBigSize"
                values={{size}}
            />
        );
    } else {
        title = (
            <FormattedMessage
                defaultMessage="This project is too big to save."
                description="The project is over the server's size limit"
                id="ct.alerts.projectTooBig"
            />
        );
    }
    return (
        <div>
            <div>{title}</div>
            <div>
                <FormattedMessage
                    // eslint-disable-next-line max-len
                    defaultMessage="Long lists, huge variables and lots of copied scripts make a project big. Try removing some, then save again."
                    description="Tip shown when the project is too big to save"
                    id="ct.alerts.projectTooBigTip"
                />
            </div>
        </div>
    );
};
ProjectTooBigContent.propTypes = {
    limit: PropTypes.string,
    sizeBytes: PropTypes.number
};

export {
    AssetSaveErrorContent,
    ProjectTooBigContent
};
