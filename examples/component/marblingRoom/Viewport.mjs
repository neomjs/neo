import Button            from '../../../src/button/Base.mjs';
import ThemeSwitcher     from '../../../src/button/ThemeSwitcher.mjs';
import Component         from '../../../src/component/Base.mjs';
import Image             from '../../../src/component/Image.mjs';
import Container         from '../../../src/container/Base.mjs';
import BaseViewport      from '../../../src/container/Viewport.mjs';
import StateProvider     from '../../../src/state/Provider.mjs';
import Gallery           from './Gallery.mjs';
import Helix             from './Helix.mjs';
import {edition, number} from './paper.mjs';

/**
 * @class Neo.examples.component.marblingRoom.Viewport
 * @extends Neo.container.Viewport
 * @summary A print cabinet with two native arrangements. The active paper belongs to the desk,
 * so a visitor can carry the same selection between the wall, the helix and the close-up.
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.component.marblingRoom.Viewport' */
        className: 'Neo.examples.component.marblingRoom.Viewport',
        /**
         * @member {String[]} cls=['marbling-room']
         */
        cls: ['marbling-room'],
        /** @member {Object[]} items Work surface and the selected print's registration details. */
        items: [{
            module: Container, cls: ['marbling-mast'], layout: 'base', items: [
                {module: Component, tag: 'h1', text: 'Marbling Room'},
                {module: Component, cls: ['marbling-edition'], text: '240 papers · 12 comb patterns · 5 ink sets'},
                {module: ThemeSwitcher, showText: false}
            ]
        }, {
            module: Container, cls: ['marbling-workspace'], layout: 'base', items: [{
                module: Container, cls: ['marbling-wall'], layout: 'base', items: [
                    {module: Container, cls: ['marbling-toolbar'], layout: 'base', items: [
                        {module: Button, text: 'Gallery', handler: 'up.showGallery',
                            bind: {pressed: data => data.mode === 'gallery', disabled: data => !data.ready}},
                        {module: Button, text: 'Helix', handler: 'up.showHelix',
                            bind: {pressed: data => data.mode === 'helix', disabled: data => !data.ready}}
                    ]},
                    {module: Container, reference: 'stage', cls: ['marbling-stage'], layout: 'base'},
                    {module: Component, cls: ['marbling-guide'], bind: {text: data => data.mode === 'helix' ?
                        'Drag to rotate. Pinch to zoom. Select a paper for a closer look.' :
                        'Swipe across the wall or use the arrow keys. Pinch to zoom.'}}
                ]
            }, {
                module: Container, cls: ['marbling-detail'], layout: 'base', items: [
                    {module: Component, cls: ['marbling-register'], bind: {text: 'plateLabel'}},
                    {module: Image, cls: ['marbling-proof'], bind: {alt: 'description', src: 'imageUrl', hidden: data => !data.ready}},
                    {module: Component, tag: 'h2', bind: {text: 'series'}},
                    {module: Component, cls: ['marbling-ink'], bind: {text: 'ink'}},
                    {module: Component, cls: ['marbling-ink-strip'], bind: {style: 'inkStyle'}, ariaLabel: 'Five printing inks'},
                    {module: Component, cls: ['marbling-note'], bind: {text: 'note'}},
                    {module: Container, cls: ['marbling-paging'], layout: 'base', items: [
                        {module: Button, text: 'Previous paper', handler: 'up.previousPaper', bind: {disabled: data => !data.ready}},
                        {module: Button, text: 'Next paper', handler: 'up.nextPaper', bind: {disabled: data => !data.ready}}
                    ]},
                    {module: Component, role: 'status', bind: {text: 'status'}},
                    {module: Button, text: 'Retry collection', handler: 'up.loadEdition', bind: {hidden: data => !data.failed}}
                ]
            }]
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {String} openingMode='gallery' Arrangement requested by the entry URL. */
        openingMode: 'gallery',
        /** @member {Number} openingPaper=83 Initial accession number. */
        openingPaper: 83,
        /** @member {Object} stateProvider Owns the reading desk independently in each open window. */
        stateProvider: {module: StateProvider, data: {
            failed    : false, imageUrl: null, ink: '', inkStyle: {}, mode: '', note: '', description: '',
            plateLabel: '', ready: false, series: '', status: 'Loading the paper collection…'
        }}
    }

    /** @summary Loads the Pages edition when the desk opens. */
    onConstructed() {
        super.onConstructed();
        this.loadEdition()
    }

    /** @summary Loads immutable print metadata and permits a retry following a network failure. */
    async loadEdition() {
        const me = this, provider = me.getStateProvider();
        provider.setData({failed: false, status: 'Loading the paper collection…'});
        try {
            const response = await fetch(edition + 'catalog.json');
            if (!response.ok) throw Error('Edition unavailable');
            const papers = await response.json();
            if (me.isDestroyed || me.isDestroying) return;
            me.papers = papers;
            me.paperId = papers.find(paper => paper.id === me.openingPaper)?.id || papers[0].id;
            me.setArrangement(me.openingMode);
            provider.setData({ready: true, status: ''})
        } catch (error) {
            if (!me.isDestroyed && !me.isDestroying) {
                provider.setData({failed: true, status: 'The print collection could not be opened.'})
            }
        }
    }

    /** @summary Opens the wall of paper slips. */
    showGallery() {this.setArrangement('gallery')}

    /** @summary Opens the paper spindle. */
    showHelix() {this.setArrangement('helix')}

    /**
     * @summary Each native view keeps its own projection records and camera. Instantiate a view
     * only on its first visit, then restore the desk's paper whenever the visitor returns to it.
     * @param {String} mode
     */
    setArrangement(mode) {
        const me = this, provider = me.getStateProvider(), stage = me.getReference('stage');
        if (!me.papers || mode === provider.getData('mode')) return;
        if (me.scene) me.scene.hidden = true;
        provider.setData('mode', mode);
        let scene = stage.items.find(view => view.reference === mode);
        if (!scene) {
            const gallery = mode === 'gallery';
            scene = stage.add({
                module        : gallery ? Gallery : Helix, reference: mode, useInternalId: false, hideMode: 'visibility',
                selectionModel: {}, store: {data: me.papers.map(({id, series, ink, sheet, row, column}) =>
                    ({id, series, ink, sheet, row, column})), model: {fields: [
                    {name: 'id', type: 'Integer'}, {name: 'series'}, {name: 'ink'}, {name: 'sheet'},
                    {name: 'row', type: 'Integer'}, {name: 'column', type: 'Integer'}
                ]}},
                listeners: {select: 'up.onPaperSelect'},
                ...(gallery ? {amountRows: 4, selectOnMount: false, focusOnMount: false,
                    swipeNavigation: true, pinchZoom: {minimumZ: -2200, maximumZ: 200}, translateZ: -220} :
                    {deltaY: .72, itemAngle: 10, radius: 1120, translateZ: -1420, followSelection: true,
                        gestureBounds: {translateZ: [-3000, -580]}})
            });
            scene.vdom.tabIndex = 0;
            if (!gallery) scene.on('itemsMounted', () => {
                if (scene === me.scene) scene.selectionModel.select(me.paperId)
            }, me, {once: true});
        } else {
            scene.hidden = false
        }
        me.scene = scene;
        me.showPaper(me.paperId)
    }

    /**
     * @summary Updates the close-up when the native Gallery or Helix selects a record.
     * @param {Object} data
     */
    onPaperSelect({record}) {
        if (record) this.showPaper(record.id)
    }

    /** @summary Advances within the print register, wrapping across its last leaf. */
    nextPaper() {this.stepPaper(1)}

    /** @summary Turns back one paper in the register. */
    previousPaper() {this.stepPaper(-1)}

    /**
     * @summary Converts a relative step to an accession number.
     * @param {Number} step
     */
    stepPaper(step) {
        const count = this.papers.length;
        this.showPaper((this.paperId - 1 + step + count) % count + 1)
    }

    /**
     * @summary Reconciles the selected physical card and its proof. Only this paper needs its large image.
     * @param {Number} id
     */
    showPaper(id) {
        const me = this, paper = me.papers[id-1], code = number(id);
        if (!paper) return;
        me.paperId = id;
        if (me.scene.selectionModel.items[0] !== id) me.scene.selectionModel.select(id);
        me.getStateProvider().setData({
            description: `${paper.series} in ${paper.ink}, pull ${paper.pull}`,
            imageUrl   : edition + 'paper-' + code + '.webp', series: paper.series, ink: paper.ink,
            plateLabel : 'Paper ' + code + ' / ' + me.papers.length + '   ·   Pull ' + paper.pull + ' of 4',
            note       : paper.note, inkStyle: {backgroundImage: 'linear-gradient(90deg, ' +
                paper.colors.map((color, i) => color + ' ' + i*20 + '% ' + (i+1)*20 + '%').join(', ') + ')'}
        })
    }
}

export default Neo.setupClass(Viewport);
