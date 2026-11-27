import computedStyleToInlineStyle from 'computed-style-to-inline-style';
import Blocks from 'scratch-vm/src/engine/blocks';
import xmlEscape from 'scratch-vm/src/util/xml-escape';

import RewindDisplay from '../display';
import {blockSnapshot, diffBlocks} from '../changes';
import {cloneState, findTarget} from '../../../lib/rewind/state';
import {planMoments} from './plan';

const PIXEL_RATIO = 2;
const MAX_BITMAP = 4096;
const PAD = 8;
export const STAGE_PIXELS = {width: 960, height: 720};

const INLINE = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity',
    'font-family', 'font-size', 'font-weight', 'display'];

const blobToDataUri = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

const loadImage = src => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed to load'));
    img.src = src;
});

/**
 * The blocks of one script, in a stable order, for telling versions apart.
 * @param {object} blocks the target's blocks
 * @param {string} topId the script's top block
 * @returns {string} signature
 */
const scriptSignature = (blocks, topId) => {
    const out = [];
    const seen = new Set();
    const walk = id => {
        if (!id || seen.has(id) || !blocks[id]) return;
        seen.add(id);
        const b = blocks[id];
        out.push([id, b.opcode, b.fields, b.mutation, b.shadow,
            Object.keys(b.inputs || {}).map(k => [k, b.inputs[k].block, b.inputs[k].shadow])]);
        for (const k of Object.keys(b.inputs || {})) {
            walk(b.inputs[k].block);
            walk(b.inputs[k].shadow);
        }
        walk(b.next);
    };
    walk(topId);
    return JSON.stringify(out);
};

const variableXml = (v, isLocal) => `<variable type="${xmlEscape(v.type || '')}" id="${xmlEscape(v.id)}" ` +
    `islocal="${isLocal}" iscloud="${!!v.isCloud}">${xmlEscape(String(v.name))}</variable>`;

export class ScriptImager {
    constructor ({ScratchBlocks, theme, media, displayVm}) {
        this.SB = ScratchBlocks;
        this.displayVm = displayVm;
        this.images = new Map();
        this.div = document.createElement('div');
        Object.assign(this.div.style, {position: 'fixed',
            left: '-20000px',
            top: '0',
            width: '1600px',
            height: '1200px',
            visibility: 'hidden',
            pointerEvents: 'none'});
        document.body.appendChild(this.div);
        const previousMain = this.SB.mainWorkspace;
        try {
            this.workspace = this.SB.inject(this.div, {
                readOnly: true,
                media,
                zoom: {startScale: 1},
                colours: theme ? theme.getBlockColors() : undefined, // eslint-disable-line no-undefined
                comments: false,
                collapse: false,
                sounds: false,
                scrollbars: false
            });
        } finally {
            this.SB.mainWorkspace = previousMain;
        }
    }

    ensureDefinitions (blocks) {
        const em = this.displayVm && this.displayVm.extensionManager;
        if (!em) return;
        for (const id of Object.keys(blocks)) {
            const opcode = blocks[id].opcode;
            if (!opcode || this.SB.Blocks[opcode]) continue;
            const ext = opcode.split('_')[0];
            try {
                if (em.isBuiltinExtension(ext) && !em.isExtensionLoaded(ext)) em.loadExtensionIdSync(ext);
            } catch (e) {
                // ignore
            }
        }
    }

    async inlineImages (svg) {
        if (!this.imageUris) this.imageUris = new Map();
        await Promise.all(Array.from(svg.querySelectorAll('image')).map(async image => {
            const href = image.getAttribute('xlink:href') || image.getAttribute('href');
            if (!href || href.startsWith('data:')) return;
            if (!this.imageUris.has(href)) {
                this.imageUris.set(href, fetch(href).then(r => r.blob())
                    .then(blobToDataUri)
                    .catch(() => null));
            }
            const uri = await this.imageUris.get(href);
            if (uri) image.setAttributeNS('http://www.w3.org/1999/xlink', 'href', uri);
            else image.remove();
        }));
    }

    /**
     * The image of one script, cached by what the script contains.
     * @param {object} target serialized target (blocks, variables)
     * @param {object} stage the stage target (global variables)
     * @param {string} topId the script's top block
     * @returns {Promise<?object>} {bitmap, w, h, ox, oy, rects}; sizes in workspace units,
     *   ox/oy the image's offset from the script's position, rects each block's box
     */
    async render (target, stage, topId) {
        const sig = scriptSignature(target.blocks, topId);
        if (this.images.has(sig)) return this.images.get(sig);
        const image = await this.draw(target, stage, topId).catch(() => null);
        this.images.set(sig, image);
        return image;
    }

    async draw (target, stage, topId) {
        const SB = this.SB;
        const ws = this.workspace;
        this.ensureDefinitions(target.blocks);
        const serializer = {_blocks: target.blocks,
            blockToXML: Blocks.prototype.blockToXML,
            mutationToXML: Blocks.prototype.mutationToXML};
        const vars = Object.keys(stage.variables || {}).map(id => variableXml(stage.variables[id], false))
            .concat(target.isStage ? [] :
                Object.keys(target.variables || {}).map(id => variableXml(target.variables[id], true)));
        const xml = `<xml xmlns="http://www.w3.org/1999/xhtml"><variables>${vars.join('')}</variables>` +
            `${serializer.blockToXML(topId, {})}</xml>`;
        const previousMain = SB.mainWorkspace;
        let root;
        SB.Events.disable();
        try {
            ws.clear();
            SB.Xml.domToWorkspace(SB.Xml.textToDom(xml), ws);
            root = ws.getTopBlocks(false)[0];
        } finally {
            SB.Events.enable();
            SB.mainWorkspace = previousMain;
        }
        if (!root) return null;

        const origin = root.getRelativeToSurfaceXY();
        const rects = {};
        for (const block of root.getDescendants(false)) {
            if (block.isShadow() || !block.svgPath_) continue;
            const xy = block.getRelativeToSurfaceXY();
            const box = block.svgPath_.getBBox();
            rects[block.id] = [xy.x - origin.x + box.x, xy.y - origin.y + box.y, box.width, box.height];
        }

        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('xmlns', NS);
        svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        const group = root.getSvgRoot().cloneNode(true);
        group.style.display = '';
        group.removeAttribute('transform');
        svg.appendChild(group);
        this.div.appendChild(svg);
        let bbox;
        try {
            bbox = group.getBBox();
            computedStyleToInlineStyle(svg, {recursive: true, properties: INLINE});
            await this.inlineImages(svg);
        } finally {
            svg.remove();
        }
        const w = Math.ceil(bbox.width + (PAD * 2));
        const h = Math.ceil(bbox.height + (PAD * 2));
        const ox = bbox.x - PAD;
        const oy = bbox.y - PAD;
        group.setAttribute('transform', `translate(${-ox} ${-oy})`);
        svg.setAttribute('width', w);
        svg.setAttribute('height', h);
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        const text = new XMLSerializer().serializeToString(svg)
            .replace(/&nbsp;/g, '&#160;');
        const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
        const ratio = Math.min(PIXEL_RATIO, MAX_BITMAP / w, MAX_BITMAP / h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * ratio));
        canvas.height = Math.max(1, Math.round(h * ratio));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(canvas) : canvas;
        return {bitmap, w, h, ox, oy, rects};
    }

    dispose () {
        try {
            this.workspace.dispose();
        } catch (e) {
            // ignore
        }
        this.div.remove();
        for (const image of this.images.values()) {
            if (image && image.bitmap && image.bitmap.close) image.bitmap.close();
        }
        this.images.clear();
    }
}

/**
 * What decides how the stage looks, apart from the costumes' contents.
 * @param {object} state project state
 * @returns {string} key
 */
const stageKey = state => JSON.stringify(state.targets.map(t => [t.id, t.x, t.y, t.direction, t.size,
    t.visible, t.currentCostume, t.layerOrder, t.rotationStyle,
    (t.costumes || []).map(c => c.md5ext || c.assetId).join(',')]));

const nextFrame = () => new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
});

export class StageImager {
    constructor ({storage}) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = STAGE_PIXELS.width;
        this.canvas.height = STAGE_PIXELS.height;
        this.display = new RewindDisplay({storage, canvas: this.canvas});
        if (this.display.renderer) this.display.renderer.resize(STAGE_PIXELS.width, STAGE_PIXELS.height);
        this.copy = document.createElement('canvas');
        this.copy.width = STAGE_PIXELS.width;
        this.copy.height = STAGE_PIXELS.height;
    }

    async picture (state) {
        if (!this.display.renderer) return null;
        const how = await this.display.show(state);
        if (how === 'full') {
            for (let i = 0; i < 3; i++) await nextFrame();
            await new Promise(resolve => setTimeout(resolve, 60));
        }
        this.display.renderer.draw();
        const ctx = this.copy.getContext('2d');
        ctx.clearRect(0, 0, this.copy.width, this.copy.height);
        ctx.drawImage(this.canvas, 0, 0);
        return typeof createImageBitmap === 'function' ? createImageBitmap(this.copy) : null;
    }

    dispose () {
        this.display.dispose();
    }
}

/**
 * Prepare a timelapse of a block project.
 * @param {object} opts options
 * @param {object} opts.timeline a loaded Timeline
 * @param {ScriptImager} opts.scripts the script imager
 * @param {?StageImager} opts.stage the stage imager, or null for no stage pictures
 * @param {function(number): void} [opts.onProgress] 0..1
 * @param {AbortSignal} [opts.signal] cancels
 * @returns {Promise<object>} {moments, stages}
 */
export const prepareBlocksTimelapse = async ({timeline, scripts, stage, onProgress, signal}) => {
    await timeline.prefetch();
    const planned = planMoments(timeline.events, {end: timeline.range.end});
    const lanes = new Map(timeline.lanes.map(l => [l.key, l]));
    const snapshots = new Map();
    const stages = [];
    const moments = [];
    let lastStageKey = null;
    let focus = null;
    for (let i = 0; i < planned.length; i++) {
        if (signal && signal.aborted) throw new DOMException('cancelled', 'AbortError');
        const m = planned[i];
        const res = await timeline.stateAt(m.t);
        const state = cloneState(res.state);

        if (m.tg && findTarget(state, m.tg)) focus = m.tg;
        if (!focus || !findTarget(state, focus)) {
            const sprite = state.targets.find(t => !t.isStage) || state.targets[0];
            focus = sprite ? sprite.id : null;
        }
        const target = focus ? findTarget(state, focus) : null;
        const stageTarget = state.targets.find(t => t.isStage) || target;

        const list = [];
        let changes = [];
        if (target) {
            const blocks = target.blocks || {};
            const tops = Object.keys(blocks).filter(id => blocks[id] && blocks[id].topLevel && !blocks[id].parent);
            for (const id of tops) {
                const image = await scripts.render(target, stageTarget, id);
                if (image) list.push({id, x: Number(blocks[id].x) || 0, y: Number(blocks[id].y) || 0, image});
            }
            const now = blockSnapshot(target);
            const diff = diffBlocks(snapshots.get(target.id), now);
            if (diff) changes = [...diff.added, ...diff.moved, ...diff.fields.map(f => f.id)];
            snapshots.set(target.id, now);
        }

        let stageIndex = stages.length - 1;
        if (stage) {
            const key = stageKey(state);
            if (key !== lastStageKey) {
                const picture = await stage.picture(state);
                if (picture) {
                    stages.push(picture);
                    stageIndex = stages.length - 1;
                    lastStageKey = key;
                }
            }
        }

        const lane = lanes.get(m.lane);
        moments.push({
            t: m.t,
            lane: m.lane,
            color: lane ? lane.color : '#4C97FF',
            user: lane ? lane.user : null,
            laneKind: lane ? lane.kind : 'author',
            targetId: target ? target.id : null,
            targetName: target ? target.name : '',
            isStage: !!(target && target.isStage),
            scripts: list,
            changes,
            stage: stageIndex
        });
        if (onProgress) onProgress((i + 1) / planned.length);
    }
    return {moments, stages};
};
