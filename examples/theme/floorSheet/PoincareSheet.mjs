import Component      from '../../../src/component/Base.mjs';
import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';
import {
    DISK_CENTER,
    DISK_RADIUS,
    DISTANCE_RINGS,
    VIEWBOX_SIZE,
    analyzeSheet,
    toSvgPoint
} from './geodesic.mjs';

const COMPASS_TICKS = [
    {deg: 0,   label: '0°'},
    {deg: 45,  label: ''},
    {deg: 90,  label: '90°'},
    {deg: 135, label: ''},
    {deg: 180, label: '180°'},
    {deg: 225, label: ''},
    {deg: 270, label: '270°'},
    {deg: 315, label: ''}
];

/**
 * @summary Renders an interactive Poincaré disk of boundary-anchored hyperbolic geodesics in reactive SVG VDOM.
 * Orthogonal arcs distinguish standard Persian Lajvard paths from Saffron Compass Gold landmarks, highlight the
 * selected curve, and plot conformal crossing nodes in Burnt Sienna whenever two geodesics alternate on the boundary.
 * @class Neo.examples.theme.floorSheet.PoincareSheet
 * @extends Neo.component.Base
 */
class PoincareSheet extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.floorSheet.PoincareSheet'
         * @protected
         */
        className: 'Neo.examples.theme.floorSheet.PoincareSheet',
        /**
         * @member {String[]} cls=['floor-sheet-disk']
         */
        cls: ['floor-sheet-disk'],
        /**
         * Active geodesic descriptors `{id, label, start, end, pinned}`.
         * @member {Object[]} geodesics_=[]
         * @reactive
         */
        geodesics_: {
            [isDescriptor]: true,
            clone         : 'deep',
            value         : []
        },
        /**
         * Identifier of the currently selected geodesic.
         * @member {String|null} selectedId_=null
         * @reactive
         */
        selectedId_: null,
        /**
         * Shows concentric hyperbolic distance rings at `d = 1, 2, 3`.
         * @member {Boolean} showRings_=true
         * @reactive
         */
        showRings_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            cn: [{
                tag         : 'svg',
                cls         : ['floor-disk-svg'],
                viewBox     : `0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`,
                role        : 'img',
                'aria-label': 'Poincaré disk hyperbolic geodesic drawing',
                cn          : []
            }]
        }
    }

    /**
     * @summary Registers delegated click selection for geodesic arcs rendered inside the SVG.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        this.addDomListeners({
            click: this.onSheetClick,
            scope: this
        })
    }

    /**
     * @summary Rebuilds the Poincaré disk SVG tree when the geodesic list changes.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetGeodesics(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderDisk()
        }
    }

    /**
     * @summary Rebuilds the Poincaré disk SVG tree when the selected curve changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSelectedId(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderDisk()
        }
    }

    /**
     * @summary Rebuilds the Poincaré disk SVG tree when distance rings toggle.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowRings(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderDisk()
        }
    }

    /**
     * @summary Renders the initial Poincaré disk once configs are applied.
     */
    onConstructed() {
        super.onConstructed();
        this.renderDisk()
    }

    /**
     * @summary Selects a geodesic when a visitor clicks its curve hit area or arc in the disk.
     * @param {Object} data
     * @protected
     */
    onSheetClick(data) {
        const hit = data.path?.find(node => node.data?.geodesicId);

        if (hit) {
            this.fire('selectGeodesic', {id: hit.data.geodesicId})
        }
    }

    /**
     * @summary Projects the active geodesics, hyperbolic rings, compass ticks, and crossing nodes into SVG VDOM.
     * @protected
     */
    renderDisk() {
        let me                  = this,
            {curves, crossings} = analyzeSheet(me.geodesics),
            svg                 = me.vdom.cn[0],
            children            = [],
            topologyLabel       = crossings.length === 0
                ? 'simple configuration with 0 interior crossings'
                : `${crossings.length} interior ${crossings.length === 1 ? 'crossing' : 'crossings'}`;

        // Disk interior plate
        children.push({
            tag: 'circle',
            cls: ['floor-disk-plate'],
            cx : DISK_CENTER,
            cy : DISK_CENTER,
            r  : DISK_RADIUS
        });

        // Subtle crosshairs through the hyperbolic origin
        children.push({
            tag: 'line',
            cls: ['floor-disk-axis'],
            x1 : DISK_CENTER - DISK_RADIUS,
            y1 : DISK_CENTER,
            x2 : DISK_CENTER + DISK_RADIUS,
            y2 : DISK_CENTER
        }, {
            tag: 'line',
            cls: ['floor-disk-axis'],
            x1 : DISK_CENTER,
            y1 : DISK_CENTER - DISK_RADIUS,
            x2 : DISK_CENTER,
            y2 : DISK_CENTER + DISK_RADIUS
        });

        // Optional hyperbolic distance rings r = tanh(d / 2), labelled along the open 240° ray
        const ringLabels = [],
              labelRad   = 240 * Math.PI / 180;

        if (me.showRings) {
            for (const distance of DISTANCE_RINGS) {
                const ringRadius = Number((Math.tanh(distance / 2) * DISK_RADIUS).toFixed(2)),
                      labelPos   = toSvgPoint(Math.cos(labelRad), Math.sin(labelRad), DISK_CENTER, ringRadius - 11);

                children.push({
                    tag : 'circle',
                    cls : ['floor-disk-ring'],
                    cx  : DISK_CENTER,
                    cy  : DISK_CENTER,
                    data: {ringDistance: String(distance)},
                    r   : ringRadius
                });

                ringLabels.push({
                    tag : 'text',
                    cls : ['floor-disk-ring-label'],
                    text: `d=${distance}`,
                    x   : Number(labelPos.x.toFixed(2)),
                    y   : Number((labelPos.y + 3).toFixed(2))
                })
            }
        }

        // Compass ticks and degree labels along the ideal boundary
        for (const tick of COMPASS_TICKS) {
            const rad   = tick.deg * Math.PI / 180,
                  inner = toSvgPoint(Math.cos(rad), Math.sin(rad), DISK_CENTER, DISK_RADIUS - 5),
                  outer = toSvgPoint(Math.cos(rad), Math.sin(rad), DISK_CENTER, DISK_RADIUS + 5);

            children.push({
                tag: 'line',
                cls: ['floor-disk-tick'],
                x1 : Number(inner.x.toFixed(2)),
                y1 : Number(inner.y.toFixed(2)),
                x2 : Number(outer.x.toFixed(2)),
                y2 : Number(outer.y.toFixed(2))
            });

            if (tick.label) {
                const labelPos = toSvgPoint(Math.cos(rad), Math.sin(rad), DISK_CENTER, DISK_RADIUS + 26);

                children.push({
                    tag : 'text',
                    cls : ['floor-disk-degree'],
                    text: tick.label,
                    x   : Number(labelPos.x.toFixed(2)),
                    y   : Number((labelPos.y + 4).toFixed(2))
                })
            }
        }

        // Ideal boundary S¹
        children.push({
            tag: 'circle',
            cls: ['floor-disk-boundary'],
            cx : DISK_CENTER,
            cy : DISK_CENTER,
            r  : DISK_RADIUS
        });

        // Geodesic arcs (unselected first so selected paints cleanly on top)
        const ordered = [...curves].sort((a, b) => Number(a.id === me.selectedId) - Number(b.id === me.selectedId));

        for (const curve of ordered) {
            const isSelected = curve.id === me.selectedId,
                  cls        = ['floor-geodesic-arc'];

            curve.pinned && cls.push('is-pinned');
            isSelected   && cls.push('is-selected');

            // Wide transparent hit stroke for effortless clicking
            children.push({
                tag : 'path',
                cls : ['floor-geodesic-hit'],
                d   : curve.path,
                data: {geodesicId: curve.id}
            });

            children.push({
                tag : 'path',
                cls,
                d   : curve.path,
                data: {geodesicId: curve.id, pinned: String(Boolean(curve.pinned)), selected: String(isSelected)}
            });

            for (const endpoint of [curve.svgStart, curve.svgEnd]) {
                const dotCls = ['floor-geodesic-endpoint'];
                curve.pinned && dotCls.push('is-pinned');
                isSelected   && dotCls.push('is-selected');

                children.push({
                    tag : 'circle',
                    cls : dotCls,
                    cx  : Number(endpoint.x.toFixed(2)),
                    cy  : Number(endpoint.y.toFixed(2)),
                    data: {geodesicId: curve.id},
                    r   : isSelected ? 5 : 3.8
                })
            }

            // Midpoint badge for selected geodesic
            if (isSelected) {
                children.push({
                    tag: 'circle',
                    cls: ['floor-geodesic-mid', ...(curve.pinned ? ['is-pinned'] : [])],
                    cx : Number(curve.svgMidpoint.x.toFixed(2)),
                    cy : Number(curve.svgMidpoint.y.toFixed(2)),
                    r  : 3.5
                })
            }
        }

        // Burnt Sienna crossing markers
        for (const hit of crossings) {
            children.push({
                tag: 'circle',
                cls: ['floor-crossing-halo'],
                cx : Number(hit.svg.x.toFixed(2)),
                cy : Number(hit.svg.y.toFixed(2)),
                r  : 9
            }, {
                tag : 'circle',
                cls : ['floor-crossing-node'],
                cx  : Number(hit.svg.x.toFixed(2)),
                cy  : Number(hit.svg.y.toFixed(2)),
                data: {crossingId: hit.id, angleDeg: String(hit.angleDeg)},
                r   : 4.5
            })
        }

        // Origin marker and foreground ring labels (painted above arcs with surface halo)
        children.push({
            tag: 'circle',
            cls: ['floor-disk-origin'],
            cx : DISK_CENTER,
            cy : DISK_CENTER,
            r  : 2.5
        }, ...ringLabels);

        svg['aria-label'] = `Poincaré disk with ${curves.length} geodesics, ${topologyLabel}`;
        svg.cn = children;
        me.update()
    }
}

export default Neo.setupClass(PoincareSheet);
