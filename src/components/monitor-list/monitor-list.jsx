import React from 'react';
import classNames from 'classnames';
import Box from '../box/box.jsx';
import Monitor from '../../containers/monitor.jsx';
import PropTypes from 'prop-types';
import {stageSizeToTransform} from '../../lib/screen-utils';

import styles from './monitor-list.css';

const MonitorList = props => (
    <Box
        // Use static `monitor-overlay` class for bounds of draggables
        className={classNames(styles.monitorList, 'monitor-overlay', styles.monitorListScaler)}
        style={{
            width: props.stageSize.widthDefault,
            height: props.stageSize.heightDefault,
            ...stageSizeToTransform(props.stageSize)
        }}
    >
        {props.monitors && props.monitors.valueSeq().filter(m => m.visible)
            .map(monitorData => (
                <Monitor
                    draggable={props.draggable}
                    height={monitorData.height}
                    id={monitorData.id}
                    isDiscrete={monitorData.isDiscrete}
                    keepOnStage={props.keepOnStage}
                    key={monitorData.id}
                    max={monitorData.sliderMax}
                    min={monitorData.sliderMin}
                    mode={monitorData.mode}
                    opcode={monitorData.opcode}
                    params={monitorData.params}
                    spriteName={monitorData.spriteName}
                    stageScale={props.stageSize.width / props.stageSize.widthDefault}
                    targetId={monitorData.targetId}
                    value={monitorData.value}
                    width={monitorData.width}
                    x={monitorData.x}
                    y={monitorData.y}
                    onDragEnd={props.onMonitorChange}
                />
            ))}
    </Box>
);

MonitorList.propTypes = {
    draggable: PropTypes.bool.isRequired,
    keepOnStage: PropTypes.bool,
    monitors: PropTypes.shape({
        valueSeq: PropTypes.func
    }),
    onMonitorChange: PropTypes.func.isRequired,
    stageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number,
        widthDefault: PropTypes.number,
        heightDefault: PropTypes.number
    }).isRequired
};

export default MonitorList;
