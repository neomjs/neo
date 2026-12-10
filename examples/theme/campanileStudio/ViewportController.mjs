import Button              from '../../../src/button/Base.mjs';
import Component           from '../../../src/component/Base.mjs';
import Container           from '../../../src/container/Base.mjs';
import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Drives the Campanile elevation SVG, tier selection, proportion sliders and per-tier specification drafts.
 * @class Neo.examples.theme.campanileStudio.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.campanileStudio.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.campanileStudio.ViewportController'
    }

    /**
     * @member {Number} activeTier=2
     * @protected
     */
    activeTier = 2
    /**
     * @member {Map.<Number, String>} drafts
     * @protected
     */
    drafts = new Map()
    /**
     * @member {Object} overlays
     * @protected
     */
    overlays = {showDimensions: true, showKeystones: true}
    /**
     * @member {Object} proportions
     * @protected
     */
    proportions = {archRise: 45, batter: 8, baySpan: 20}
    /**
     * @member {Object} sliderMeta
     * @protected
     */
    sliderMeta = {
        archRise: {label: 'Arch rise', ref: 'archField', unit: '%'},
        batter  : {label: 'Wall batter', ref: 'batterField', unit: ' in'},
        baySpan : {label: 'Bay span', ref: 'spanField', unit: ' ft'}
    }
    /**
     * @member {Object[]} tiers
     * @protected
     */
    tiers = [
        {band: '0–22 ft',  h: 66, len: '22 ft', name: 'Plinth Arcade', y: 206, spec: 'Board-formed limestone base with three deep entrance arches and battered corners.'},
        {band: '22–54 ft', h: 96, len: '32 ft', name: 'Lantern Shaft', y: 110, spec: 'Uninterrupted reinforced-concrete masonry courses carrying tall paired lancet openings.'},
        {band: '54–72 ft', h: 54, len: '18 ft', name: 'Bell Chamber',  y: 56,  spec: 'Open Romanesque belfry framed by glazed springline keystones beneath a tiled pyramid roof.'}
    ]

    /**
     * @summary Appends an evenly spaced row of arched openings and optional keystones to `nodes`.
     * @param {Object[]} nodes Target SVG VDOM node array.
     * @param {Object}   cfg   Geometry parameters (`cx`, `offsets`, `baseY`, `springY`, `width`, `rise`, `keySize`, `showKeystones`).
     */
    addArchRow(nodes, {baseY, cx, keySize, offsets, rise, showKeystones, springY, width}) {
        let hw = width / 2,
            cy = (springY - rise * 1.35).toFixed(1);

        for (let offset of offsets) {
            let ax = cx + offset,
                lx = (ax - hw).toFixed(1),
                rx = (ax + hw).toFixed(1);

            nodes.push({tag: 'path', cls: ['campanile-arch'], d: `M ${lx} ${baseY} L ${lx} ${springY} Q ${ax.toFixed(1)} ${cy} ${rx} ${springY} L ${rx} ${baseY} Z`});
            showKeystones && nodes.push({tag: 'rect', cls: ['campanile-keystone'], x: ax - keySize / 2, y: springY - rise - keySize + 1, width: keySize, height: keySize, rx: 1})
        }
    }

    /**
     * @summary Appends an architectural witness dimension line, end ticks and monospace label to `nodes`.
     * @param {Object[]} nodes Target SVG VDOM node array.
     * @param {Object}   cfg   Line endpoints, label coordinates, anchor and text.
     */
    addDimension(nodes, {anchor, label, lx, ly, vertical, x1, x2, y1, y2}) {
        nodes.push(
            {tag: 'line', cls: ['campanile-dim-line'], x1, y1, x2, y2},
            {tag: 'line', cls: ['campanile-dim-line'], x1: vertical ? x1 - 4 : x1, y1: vertical ? y1 : y1 - 4, x2: vertical ? x1 + 4 : x1, y2: vertical ? y1 : y1 + 4},
            {tag: 'line', cls: ['campanile-dim-line'], x1: vertical ? x2 - 4 : x2, y1: vertical ? y2 : y2 - 4, x2: vertical ? x2 + 4 : x2, y2: vertical ? y2 : y2 + 4},
            {tag: 'text', cls: ['campanile-dim-text'], x: lx, y: ly, 'text-anchor': anchor, text: label}
        )
    }

    /**
     * @summary Switches the mounted viewport to the active theme family's dark scheme.
     */
    chooseDark() {
        this.chooseScheme('dark')
    }

    /**
     * @summary Switches the mounted viewport to the active theme family's light scheme.
     */
    chooseLight() {
        this.chooseScheme('light')
    }

    /**
     * @summary Updates the viewport theme scheme in place without resetting bench or editor DOM state.
     * @param {String} scheme Target scheme (`'light'` or `'dark'`).
     */
    chooseScheme(scheme) {
        let me    = this,
            theme = me.component.getTheme() || 'neo-theme-julia-light';

        me.component.theme = theme.replace(/(light|dark)$/, scheme);
        me.syncSchemeButtons()
    }

    /**
     * @summary Builds the tier selector buttons, selects the initial Bell Chamber tier and renders the elevation.
     */
    initializeStudio() {
        let me = this;

        me.getReference('tierList').add(me.tiers.map((tier, index) => ({
            module: Container,
            cls   : ['campanile-tier-row'],
            layout: 'base',
            items : [{
                module   : Button,
                ariaLabel: tier.name + ', ' + tier.band,
                cls      : ['campanile-tier-button'],
                handler  : 'onTierButtonClick',
                modelData: {tierIndex: index},
                text     : tier.name
            }, {
                module: Component,
                cls   : ['campanile-tier-band'],
                text  : tier.band
            }]
        })));

        Object.values(me.sliderMeta).forEach(({ref, unit}) => {
            let format = ({value}) => `${value}${unit}`;

            me.getReference(ref).slider.set({
                tooltipFormatter  : format,
                valueTextFormatter: format
            })
        });

        me.selectTier(me.activeTier);
        me.syncSchemeButtons()
    }

    /**
     * @summary Toggles architectural elevation overlays (`showDimensions`, `showKeystones`) and redraws.
     * @param {Object} data Switch field change event payload.
     */
    onOverlayChange(data) {
        let me   = this,
            name = data.component?.name;

        if (name && Object.hasOwn(me.overlays, name)) {
            me.overlays[name] = Boolean(data.value);
            me.renderElevation()
        }
    }

    /**
     * @summary Updates the live proportion value, slider label and SVG elevation on slider movement.
     * @param {Object} data Slider field change event payload.
     */
    onProportionChange(data) {
        let me    = this,
            name  = data.component?.name,
            value = Number(data.value),
            meta  = me.sliderMeta[name];

        if (meta && Number.isFinite(value)) {
            me.proportions[name]                = value;
            me.getReference(meta.ref).labelText = `${meta.label} (${value}${meta.unit})`;
            me.renderElevation()
        }
    }

    /**
     * @summary Stores specification text edits against the currently active tier.
     * @param {Object} data TextArea change event payload.
     */
    onSpecChange(data) {
        let me = this;

        if (typeof data.value === 'string') {
            if (data.value === me.tiers[me.activeTier].spec) {
                me.drafts.delete(me.activeTier)
            } else {
                me.drafts.set(me.activeTier, data.value)
            }
            me.syncSpecStatus()
        }
    }

    /**
     * @summary Activates the structural tier associated with the clicked selector button.
     * @param {Object} data Button click payload carrying `component.modelData.tierIndex`.
     */
    onTierButtonClick({component}) {
        this.selectTier(component.modelData.tierIndex)
    }

    /**
     * @summary Renders the deterministic SVG elevation drawing, readout and legend from live proportions.
     */
    renderElevation() {
        let me                              = this,
            {archRise, batter, baySpan}     = me.proportions,
            {showDimensions, showKeystones} = me.overlays,
            tier                            = me.tiers[me.activeTier],
            elevation                       = me.getReference('elevation'),
            legend                          = me.getReference('plateLegend'),
            cx                              = 230,
            halfShaft                       = baySpan * 2.4,
            topShaftHalf                    = halfShaft - 4,
            plinthTopHalf                   = halfShaft + 4,
            plinthBotHalf                   = plinthTopHalf + batter * 1.15,
            belfryHalf                      = halfShaft - 3,
            riseFactor                      = archRise / 45,
            plinthStep                      = (plinthTopHalf * 1.48) / 3,
            belfryStep                      = (belfryHalf * 1.48) / 3,
            nodes                           = [56, 110, 158, 206, 272].map(gy => ({tag: 'line', cls: ['campanile-grid-line'], x1: 92, y1: gy, x2: 368, y2: gy}));

        me.getReference('ratioReadout').text = `H/W ${(72 / baySpan).toFixed(2)} · ${Math.round(12 + archRise / 8)} courses · 1906 Rated`;
        legend.getVdomRoot().cn = [
            {tag: 'span', text: `Span ${baySpan} ft`},
            {tag: 'span', text: `Arch rise ${archRise}%`},
            {tag: 'span', text: `Batter ${batter} in`},
            {tag: 'span', cls: ['campanile-plate-legend-band'], text: `${tier.name} · ${tier.band}`}
        ];
        legend.update();

        nodes.push(
            {tag: 'line', cls: ['campanile-ground'], x1: 68, y1: 272, x2: 392, y2: 272},
            {tag: 'rect', cls: ['campanile-tier-highlight'], x: 96, y: tier.y, width: 268, height: tier.h, rx: 3},
            {tag: 'polygon', cls: ['campanile-wall'], points: `${cx - plinthTopHalf},206 ${cx + plinthTopHalf},206 ${cx + plinthBotHalf},272 ${cx - plinthBotHalf},272`},
            {tag: 'polygon', cls: ['campanile-wall'], points: `${cx - topShaftHalf},110 ${cx + topShaftHalf},110 ${cx + halfShaft},206 ${cx - halfShaft},206`}
        );
        for (let row = 1; row <= 5; row++) {
            let ry = 110 + row * 16,
                rh = topShaftHalf + (halfShaft - topShaftHalf) * ((ry - 110) / 96);

            nodes.push({tag: 'line', cls: ['campanile-course'], x1: cx - rh, y1: ry, x2: cx + rh, y2: ry})
        }
        nodes.push({tag: 'rect', cls: ['campanile-wall'], x: cx - belfryHalf, y: 56, width: belfryHalf * 2, height: 54});

        for (let archSpec of [
            {offsets: [-plinthStep, 0, plinthStep], baseY: 272, springY: 240, width: plinthStep * 0.68, rise: Math.min(18, plinthStep * 0.49 * riseFactor), keySize: 6},
            {offsets: [-halfShaft * 0.36, halfShaft * 0.36], baseY: 192, springY: 140, width: Math.max(8, halfShaft * 0.25), rise: Math.min(16, Math.max(8, halfShaft * 0.25) * 0.8 * riseFactor), keySize: 5},
            {offsets: [-belfryStep, 0, belfryStep], baseY: 102, springY: 78, width: belfryStep * 0.72, rise: Math.min(13, belfryStep * 0.49 * riseFactor), keySize: 5}
        ]) {
            me.addArchRow(nodes, {cx, showKeystones, ...archSpec})
        }

        nodes.push(
            {tag: 'circle', cls: ['campanile-bell'], cx, cy: 82, r: 2.5},
            {tag: 'path', cls: ['campanile-bell'], d: `M ${cx - 4} 84 Q ${cx} 80 ${cx + 4} 84 L ${cx + 6} 95 L ${cx - 6} 95 Z`},
            {tag: 'polygon', cls: ['campanile-roof'], points: `${cx - belfryHalf - 11},56 ${cx},30 ${cx + belfryHalf + 11},56`},
            {tag: 'line', cls: ['campanile-spire'], x1: cx, y1: 30, x2: cx, y2: 17},
            {tag: 'circle', cls: ['campanile-spire-tip'], cx, cy: 15, r: 2.5}
        );

        showKeystones && [56, 110, 206].forEach((sy, i) => {
            let hw = [belfryHalf, topShaftHalf, plinthTopHalf][i] + 3;

            nodes.push({tag: 'line', cls: ['campanile-seam'], x1: cx - hw, y1: sy, x2: cx + hw, y2: sy})
        });
        if (showDimensions) {
            me.addDimension(nodes, {x1: 76, y1: 56, x2: 76, y2: 272, lx: 68, ly: 168, anchor: 'end', label: '72 ft', vertical: true});
            me.addDimension(nodes, {x1: cx - halfShaft, y1: 286, x2: cx + halfShaft, y2: 286, lx: cx, ly: 302, anchor: 'middle', label: `${baySpan} ft`, vertical: false});
            me.addDimension(nodes, {x1: 384, y1: tier.y, x2: 384, y2: tier.y + tier.h, lx: 392, ly: tier.y + tier.h / 2 + 4, anchor: 'start', label: tier.len, vertical: true})
        }

        elevation.getVdomRoot().cn = [{
            tag         : 'svg',
            cls         : ['campanile-drawing'],
            viewBox     : '24 0 412 314',
            role        : 'img',
            'aria-label': `Campanile elevation drawing, ${tier.name} selected, span ${baySpan} ft, arch rise ${archRise}%, batter ${batter} in`,
            cn          : nodes
        }];
        elevation.update()
    }

    /**
     * @summary Commits the active tier's draft specification without recreating the editor DOM.
     */
    saveSpec() {
        let me    = this,
            notes = me.getReference('specNotes'),
            value = notes.value;

        me.tiers[me.activeTier].spec = value;
        me.drafts.delete(me.activeTier);
        notes.reset(value);
        me.syncSpecStatus()
    }

    /**
     * @summary Projects the chosen structural tier and its specification draft into the bench and elevation.
     * @param {Number} index Zero-based tier index (`0..2`).
     */
    selectTier(index) {
        let me    = this,
            tier  = me.tiers[index],
            notes = me.getReference('specNotes'),
            draft = me.drafts.get(index);

        me.activeTier = index;
        me.getReference('tierList').items.forEach((row, i) => {
            row.items[0].pressed = i === index
        });
        me.getReference('tierTitle').text = tier.name;
        me.getReference('tierMeta').text  = tier.band + ' · Tier ' + (index + 1) + ' of ' + me.tiers.length;
        notes.reset(tier.spec);
        if (draft !== undefined && draft !== tier.spec) {
            notes.value = draft
        }
        me.syncSpecStatus();
        me.renderElevation()
    }

    /**
     * @summary Syncs pressed state on the Light and Dark scheme switcher buttons.
     */
    syncSchemeButtons() {
        let me   = this,
            dark = me.component.getTheme()?.endsWith('-dark');

        me.getReference('lightScheme').pressed = !dark;
        me.getReference('darkScheme').pressed  = !!dark
    }

    /**
     * @summary Synchronizes the `Record spec` button and status label with the active tier's draft state.
     */
    syncSpecStatus() {
        let me    = this,
            draft = me.drafts.get(me.activeTier),
            dirty = draft !== undefined && draft !== me.tiers[me.activeTier].spec;

        me.getReference('save').disabled = !dirty;
        me.getReference('status').text   = dirty ? 'Unsaved draft' : 'Recorded in studio'
    }
}

export default Neo.setupClass(ViewportController);
