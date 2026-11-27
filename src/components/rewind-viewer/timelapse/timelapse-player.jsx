import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';
import classNames from 'classnames';
import {injectIntl, intlShape} from 'react-intl';

import LazyScratchBlocks from '../../../lib/tw-lazy-scratch-blocks';
import Modal from '../../../containers/modal.jsx';
import log from '../../../lib/log';
import messages from '../messages';
import {formatMoment} from '../time-format';
import {ScriptImager, StageImager, prepareBlocksTimelapse} from './blocks-prepare';
import {drawBlocksFrame, makeBlocksModel} from './blocks-draw';
import {DEFAULT_SETTINGS, LAYOUTS} from './chrome';
import {encodeVideo, ExportCancelled} from './encode';
import {FPS, timing} from './plan';
import styles from './timelapse.css';

export const LENGTHS = [15, 30, 60];

const SETTINGS_KEY = 'ct:rewind-timelapse-settings';
const loadSettings = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
        const out = Object.assign({}, DEFAULT_SETTINGS);
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
            if (typeof saved[key] === typeof DEFAULT_SETTINGS[key]) out[key] = saved[key];
        }
        return out;
    } catch (e) {
        return Object.assign({}, DEFAULT_SETTINGS);
    }
};
const storeSettings = settings => {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
        // ignore
    }
};

const loadLogo = src => new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
});

const fileName = (title, extension) => {
    const safe = String(title || 'project').replace(/[\\/:*?"<>|]+/g, '')
        .trim()
        .slice(0, 60) || 'project';
    return `${safe} timelapse.${extension}`;
};

const download = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
};

class TimelapsePlayer extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, ['setCanvas', 'tick', 'handleTogglePlay', 'handleRestart', 'handleLength', 'handleShape',
            'handleExport', 'handleCancelExport', 'handleClose', 'handleKeyDown', 'handleSetting', 'handleText',
            'handleResetSettings']);
        this.state = {
            status: 'preparing',
            progress: 0,
            playing: false,
            length: 30,
            shape: 'vertical',
            exportProgress: null,
            saved: null,
            settings: loadSettings(),
            titleText: null,
            subtitleText: null
        };
        this.ms = 0;
        this.model = null;
    }
    componentDidMount () {
        this.mounted = true;
        this.abort = new AbortController();
        document.addEventListener('keydown', this.handleKeyDown);
        if (typeof window !== 'undefined') window.__ctTimelapse = this;
        this.prepare();
    }
    componentWillUnmount () {
        this.mounted = false;
        document.removeEventListener('keydown', this.handleKeyDown);
        if (typeof window !== 'undefined' && window.__ctTimelapse === this) window.__ctTimelapse = null;
        this.abort.abort();
        if (this.exportAbort) this.exportAbort.abort();
        cancelAnimationFrame(this.frame);
        if (this.scripts) this.scripts.dispose();
        if (this.stage) this.stage.dispose();
        if (this.prepared) {
            for (const bitmap of this.prepared.stages) {
                if (bitmap && bitmap.close) bitmap.close();
            }
        }
    }
    async prepare () {
        const {timeline, theme, media, displayVm} = this.props;
        try {
            await LazyScratchBlocks.load();
            if (!this.mounted) return;
            this.logo = await loadLogo(`${this.props.basePath || ''}images/192.png`);
            this.scripts = new ScriptImager({ScratchBlocks: LazyScratchBlocks.get(), theme, media, displayVm});
            this.stage = new StageImager({storage: this.props.storage});
            this.prepared = await prepareBlocksTimelapse({
                timeline,
                scripts: this.scripts,
                stage: this.stage,
                signal: this.abort.signal,
                onProgress: progress => {
                    if (this.mounted) this.setState({progress});
                }
            });
            if (!this.mounted) return;
            this.stage.dispose();
            this.stage = null;
            if (!this.prepared.moments.length) {
                this.setState({status: 'empty'});
                return;
            }
            this.rebuild();
            this.setState({status: 'ready', playing: true}, () => this.play());
        } catch (e) {
            if (!this.mounted || (e && e.name === 'AbortError')) return;
            log.error('[timelapse] could not prepare', e);
            this.setState({status: 'error'});
        }
    }
    defaultTitle () {
        return this.props.title || this.props.intl.formatMessage(messages.timelapseUntitled);
    }
    defaultSubtitle () {
        const {intl, author} = this.props;
        return author ? intl.formatMessage(messages.timelapseSubtitle, {author}) :
            intl.formatMessage(messages.timelapseTitle);
    }
    titleText () {
        return this.state.titleText === null ? this.defaultTitle() : this.state.titleText;
    }
    subtitleText () {
        return this.state.subtitleText === null ? this.defaultSubtitle() : this.state.subtitleText;
    }
    labels () {
        const {intl, locale, author, laneLabel, timeline} = this.props;
        const lanes = new Map(timeline.lanes.map(l => [l.key, l]));
        return {
            title: this.titleText().trim(),
            subtitle: this.subtitleText().trim(),
            untitled: this.defaultTitle(),
            byline: author ? intl.formatMessage(messages.timelapseByline, {author}) : '',
            cardTag: intl.formatMessage(messages.timelapseEdits, {count: timeline.events.length}),
            madeWith: intl.formatMessage(messages.timelapseMadeWith),
            site: 'codetorch.net',
            noCode: intl.formatMessage(messages.timelapseNoCode),
            when: t => formatMoment(t, locale),
            editing: m => {
                const lane = lanes.get(m.lane);
                const who = lane ? laneLabel(lane) : '';
                const what = m.isStage ? intl.formatMessage(messages.timelapseStage) : m.targetName;
                return who ? intl.formatMessage(messages.timelapseEditing, {who, what}) : what;
            }
        };
    }
    buildModel (shape) {
        const {settings} = this.state;
        const labels = this.labels();
        const tm = timing(this.prepared.moments.length, this.state.length * 1000, {intro: settings.intro});
        return makeBlocksModel(this.prepared, tm, {
            shape,
            settings: Object.assign({}, settings, {header: !!(labels.title || labels.subtitle)}),
            panelColor: this.props.theme && this.props.theme.getBlockColors ?
                this.props.theme.getBlockColors().workspace : '#f9f9f9',
            labels,
            logo: this.logo
        });
    }
    rebuild () {
        const fraction = this.model ? this.ms / this.model.tm.totalMs : 0;
        this.model = this.buildModel(this.state.shape);
        this.ms = Math.min(this.model.tm.totalMs, fraction * this.model.tm.totalMs);
        if (this.canvas) {
            const layout = LAYOUTS[this.state.shape];
            this.canvas.width = layout.width;
            this.canvas.height = layout.height;
        }
        this.draw();
    }
    setCanvas (el) {
        this.canvas = el;
        if (el && this.model) this.rebuild();
    }
    /**
     * Show one video time.
     * @param {number} ms video time
     */
    seek (ms) {
        this.setState({playing: false});
        this.ms = Math.max(0, Math.min(ms, this.model ? this.model.tm.totalMs : 0));
        this.draw();
    }
    draw () {
        if (!this.canvas || !this.model) return;
        drawBlocksFrame(this.canvas.getContext('2d'), this.model, this.ms);
        if (this.progressBar) this.progressBar.style.width = `${(this.ms / this.model.tm.totalMs) * 100}%`;
    }
    play () {
        cancelAnimationFrame(this.frame);
        this.last = performance.now();
        this.frame = requestAnimationFrame(this.tick);
    }
    tick (now) {
        if (!this.mounted || !this.state.playing) return;
        this.ms += Math.min(100, now - this.last);
        this.last = now;
        if (this.ms >= this.model.tm.totalMs) {
            this.ms = this.model.tm.totalMs;
            this.draw();
            this.setState({playing: false});
            return;
        }
        this.draw();
        this.frame = requestAnimationFrame(this.tick);
    }
    handleTogglePlay () {
        if (this.state.status !== 'ready') return;
        const playing = !this.state.playing;
        if (playing && this.ms >= this.model.tm.totalMs) this.ms = 0;
        this.setState({playing}, () => {
            if (playing) this.play();
        });
    }
    handleRestart () {
        this.ms = 0;
        this.setState({playing: true}, () => this.play());
    }
    handleLength (e) {
        this.setState({length: Number(e.target.value)}, () => this.rebuild());
    }
    handleShape (e) {
        this.setState({shape: e.currentTarget.value}, () => this.rebuild());
    }
    handleSetting (e) {
        const {name, type, checked, value} = e.currentTarget;
        const settings = Object.assign({}, this.state.settings, {[name]: type === 'checkbox' ? checked : value});
        storeSettings(settings);
        this.setState({settings}, () => this.rebuild());
    }
    handleText (e) {
        const {name, value} = e.currentTarget;
        this.setState({[name]: value}, () => this.rebuild());
    }
    handleResetSettings () {
        const settings = Object.assign({}, DEFAULT_SETTINGS);
        storeSettings(settings);
        this.setState({settings, titleText: null, subtitleText: null}, () => this.rebuild());
    }
    async handleExport () {
        if (this.state.status !== 'ready' || this.state.exportProgress !== null) return;
        this.setState({playing: false, exportProgress: 0, saved: null});
        const model = this.buildModel(this.state.shape);
        const layout = LAYOUTS[this.state.shape];
        const canvas = document.createElement('canvas');
        canvas.width = layout.width;
        canvas.height = layout.height;
        const ctx = canvas.getContext('2d');
        this.exportAbort = new AbortController();
        try {
            const {blob, extension} = await encodeVideo({
                canvas,
                fps: FPS,
                frames: model.tm.frames,
                drawFrame: i => drawBlocksFrame(ctx, model, i * 1000 / FPS),
                signal: this.exportAbort.signal,
                onProgress: exportProgress => {
                    if (this.mounted) this.setState({exportProgress});
                }
            });
            if (!this.mounted) return;
            const name = fileName(this.props.title, extension);
            download(blob, name);
            this.setState({exportProgress: null, saved: name});
        } catch (e) {
            if (!this.mounted) return;
            if (!(e instanceof ExportCancelled)) {
                log.error('[timelapse] export failed', e);
                this.setState({exportProgress: null, saved: false});
                return;
            }
            this.setState({exportProgress: null});
        } finally {
            this.exportAbort = null;
        }
    }
    handleCancelExport () {
        if (this.exportAbort) this.exportAbort.abort();
    }
    handleClose () {
        this.props.onClose();
    }
    handleKeyDown (e) {
        if (e.key === ' ' && (e.target === document.body || e.target === this.canvas)) {
            e.preventDefault();
            e.stopPropagation();
            this.handleTogglePlay();
        }
    }
    renderBody () {
        const {intl} = this.props;
        const {status, progress} = this.state;
        if (status === 'preparing') {
            return (
                <div className={styles.status}>
                    {intl.formatMessage(messages.timelapsePreparing, {percent: Math.round(progress * 100)})}
                    <div className={styles.bar}>
                        <div
                            className={styles.barFill}
                            style={{width: `${progress * 100}%`}}
                        />
                    </div>
                </div>
            );
        }
        if (status === 'error' || status === 'empty') {
            return (
                <div className={styles.status}>
                    {intl.formatMessage(status === 'error' ? messages.timelapseError : messages.empty)}
                </div>
            );
        }
        return (
            <div className={classNames(styles.stageWrap, styles[this.state.shape])}>
                <canvas
                    className={styles.canvas}
                    data-testid="timelapse-canvas"
                    ref={this.setCanvas}
                    onClick={this.handleTogglePlay}
                />
                <div className={styles.scrub}>
                    <div
                        className={styles.scrubFill}
                        ref={el => { // eslint-disable-line react/jsx-no-bind
                            this.progressBar = el;
                        }}
                    />
                </div>
            </div>
        );
    }
    renderSettings () {
        const {intl} = this.props;
        const {settings, length, shape, exportProgress, saved, status} = this.state;
        const ready = status === 'ready';
        const exporting = exportProgress !== null;
        const disabled = !ready || exporting;
        const check = (name, label) => (
            <label className={styles.check}>
                <input
                    checked={settings[name]}
                    disabled={disabled}
                    name={name}
                    type="checkbox"
                    onChange={this.handleSetting}
                />
                {intl.formatMessage(label)}
            </label>
        );
        return (
            <div
                className={styles.sidebar}
                data-testid="timelapse-settings"
            >
                <div className={styles.fields}>
                    <label className={styles.field}>
                        <span>{intl.formatMessage(messages.timelapseLength)}</span>
                        <select
                            className={styles.select}
                            data-testid="timelapse-length"
                            disabled={disabled}
                            value={length}
                            onChange={this.handleLength}
                        >
                            {LENGTHS.map(n => (
                                <option
                                    key={n}
                                    value={n}
                                >
                                    {intl.formatMessage(messages.timelapseSeconds, {count: n})}
                                </option>
                            ))}
                        </select>
                    </label>
                    <div
                        className={styles.field}
                        role="group"
                        aria-label={intl.formatMessage(messages.timelapseShape)}
                    >
                        <span>{intl.formatMessage(messages.timelapseShape)}</span>
                        <div className={styles.shapes}>
                            {['vertical', 'landscape'].map(n => (
                                <button
                                    key={n}
                                    aria-pressed={shape === n}
                                    className={classNames(styles.shapeButton, {[styles.shapeOn]: shape === n})}
                                    data-testid={`timelapse-shape-${n}`}
                                    disabled={disabled}
                                    value={n}
                                    onClick={this.handleShape}
                                >
                                    {intl.formatMessage(n === 'vertical' ? messages.timelapseVertical :
                                        messages.timelapseLandscape)}
                                </button>
                            ))}
                        </div>
                    </div>
                    <label className={styles.field}>
                        <span>{intl.formatMessage(messages.timelapseShow)}</span>
                        <select
                            className={styles.select}
                            disabled={disabled}
                            name="show"
                            value={settings.show}
                            onChange={this.handleSetting}
                        >
                            <option value="both">{intl.formatMessage(messages.timelapseShowBoth)}</option>
                            <option value="code">{intl.formatMessage(messages.timelapseShowCode)}</option>
                            <option value="stage">{intl.formatMessage(messages.timelapseShowStage)}</option>
                        </select>
                    </label>
                    <label className={styles.field}>
                        <span>{intl.formatMessage(messages.timelapseLook)}</span>
                        <select
                            className={styles.select}
                            disabled={disabled}
                            name="look"
                            value={settings.look}
                            onChange={this.handleSetting}
                        >
                            <option value="dark">{intl.formatMessage(messages.timelapseLookDark)}</option>
                            <option value="light">{intl.formatMessage(messages.timelapseLookLight)}</option>
                        </select>
                    </label>
                    <label className={styles.field}>
                        <span>{intl.formatMessage(messages.timelapseTitleField)}</span>
                        <input
                            className={styles.input}
                            disabled={disabled}
                            maxLength={80}
                            name="titleText"
                            value={this.titleText()}
                            onChange={this.handleText}
                        />
                    </label>
                    <label className={styles.field}>
                        <span>{intl.formatMessage(messages.timelapseSubtitleField)}</span>
                        <input
                            className={styles.input}
                            disabled={disabled}
                            maxLength={120}
                            name="subtitleText"
                            value={this.subtitleText()}
                            onChange={this.handleText}
                        />
                    </label>
                    <div className={styles.checks}>
                        {check('intro', messages.timelapseIntro)}
                        {check('chip', messages.timelapseChip)}
                        {check('strip', messages.timelapseStrip)}
                    </div>
                    <button
                        className={classNames(styles.link)}
                        disabled={disabled}
                        onClick={this.handleResetSettings}
                    >
                        {intl.formatMessage(messages.timelapseReset)}
                    </button>
                </div>
                <div className={styles.exportArea}>
                    {exporting ? (
                        <React.Fragment>
                            <div className={styles.bar}>
                                <div
                                    className={styles.barFill}
                                    style={{width: `${exportProgress * 100}%`}}
                                />
                            </div>
                            <div className={styles.exportRow}>
                                <span className={styles.exporting}>
                                    {intl.formatMessage(messages.timelapseExporting,
                                        {percent: Math.round(exportProgress * 100)})}
                                </span>
                                <button
                                    className={styles.button}
                                    onClick={this.handleCancelExport}
                                >
                                    {intl.formatMessage(messages.timelapseCancel)}
                                </button>
                            </div>
                        </React.Fragment>
                    ) : (
                        <button
                            className={classNames(styles.button, styles.primary, styles.wide)}
                            data-testid="timelapse-export"
                            disabled={!ready}
                            onClick={this.handleExport}
                        >
                            {intl.formatMessage(messages.timelapseExport)}
                        </button>
                    )}
                    {saved ? <div className={styles.saved}>
                        {intl.formatMessage(messages.timelapseSaved, {file: saved})}
                    </div> : null}
                    {saved === false ? <div className={styles.failed}>
                        {intl.formatMessage(messages.timelapseExportFailed)}
                    </div> : null}
                    <div className={styles.note}>{intl.formatMessage(messages.timelapseFree)}</div>
                </div>
            </div>
        );
    }
    render () {
        const {intl} = this.props;
        const {status, playing, exportProgress} = this.state;
        const ready = status === 'ready';
        const exporting = exportProgress !== null;
        return (
            <Modal
                className={styles.modalContent}
                contentLabel={intl.formatMessage(messages.timelapseTitle)}
                id="rewindTimelapse"
                overlayClassName={styles.overlay}
                onRequestClose={this.handleClose}
            >
                <div
                    className={styles.body}
                    data-testid="timelapse"
                >
                    <div className={styles.preview}>
                        {this.renderBody()}
                        <div className={styles.controls}>
                            <button
                                className={styles.button}
                                data-testid="timelapse-play"
                                disabled={!ready || exporting}
                                onClick={this.handleTogglePlay}
                            >
                                {intl.formatMessage(playing ? messages.pause : messages.play)}
                            </button>
                            <button
                                className={styles.button}
                                disabled={!ready || exporting}
                                onClick={this.handleRestart}
                            >
                                {intl.formatMessage(messages.timelapseRestart)}
                            </button>
                        </div>
                    </div>
                    {this.renderSettings()}
                </div>
            </Modal>
        );
    }
}

TimelapsePlayer.propTypes = {
    author: PropTypes.string,
    basePath: PropTypes.string,
    displayVm: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    intl: intlShape.isRequired,
    laneLabel: PropTypes.func.isRequired,
    locale: PropTypes.string,
    media: PropTypes.string,
    onClose: PropTypes.func.isRequired,
    storage: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    theme: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    timeline: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    title: PropTypes.string
};

export {TimelapsePlayer};
export default injectIntl(TimelapsePlayer);
