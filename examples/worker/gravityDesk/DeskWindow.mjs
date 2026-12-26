import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCanvas                from './DeskCanvas.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import {deskRoles}               from './deskRoles.mjs';
import EphemerisGrid             from './EphemerisGrid.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Provider                  from '../../../src/state/Provider.mjs';

/**
 * @summary One desktop camera, the overview that opens cameras, or a detached ephemeris.
 *
 * The coordinator samples once per desk. Each window binds its own readout and guide.
 * @class Neo.examples.worker.gravityDesk.DeskWindow
 * @extends Neo.container.Base
 */
class DeskWindow extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.DeskWindow'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.DeskWindow',
        /**
         * @member {Object} cameraConfig_
         * @reactive
         */
        cameraConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module   : DeskCanvas,
                listeners: {cameraPan: 'up.onCameraPan', cameraReady: 'up.onCameraReady'}
            }
        },
        /**
         * @member {String[]} cls=['gravity-desk-window']
         * @reactive
         */
        cls: ['gravity-desk-window'],
        /** @member {String} deskRole='overview' */
        deskRole: 'overview',
        /**
         * @member {String} guideText_ Default guidance before opening a disk.
         * @reactive
         */
        guideText_: 'Open Star and Black Hole, then move their windows closer.',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                deskCamera: {[mergeFrom]: 'cameraConfig'},
                deskGrid  : {
                    module   : EphemerisGrid,
                    listeners: {bodySelect: 'up.onDeskSelect'}
                },
                deskLabel: {
                    module: Component,
                    cls   : ['gravity-role'],
                    bind  : {text() {return this.component.popup?.label ?? 'Across the Desk'}}
                },
                deskStatus: {
                    module: Component,
                    cls   : ['gravity-desk-status'],
                    bind  : {text(data) {return this.component.statusText(data.closed)}}
                },
                deskLauncher: {[mergeFrom]: 'launcherConfig'},
                deskGuide   : {
                    module: Component,
                    cls   : ['gravity-desk-guide'],
                    bind  : {text(data) {return this.component.guide(data)}}
                }
            }
        },
        /**
         * @member {Object} launcherConfig_
         * @reactive
         */
        launcherConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['gravity-popups'],
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [...Object.entries(deskRoles).map(([role, spec]) => ({
                    module   : Button,
                    handler  : 'up.onOpen',
                    iconCls  : spec.mass ? 'fa-solid fa-plus' : 'fa-solid fa-arrow-up-right-from-square',
                    popupRole: role,
                    text     : spec.label
                })), {
                    module : Button,
                    handler: 'up.onShowWindows',
                    iconCls: 'fa-solid fa-window-restore',
                    text   : 'Show windows'
                }, {
                    module : Button,
                    handler: 'up.onReseed',
                    iconCls: 'fa-solid fa-rotate-left',
                    text   : 'Reseed'
                }, {
                    module : Button,
                    handler: 'up.onExit',
                    text   : 'Back to simulator'
                }]
            }
        },
        /**
         * @member {Object|null} layout=null
         * @reactive
         */
        layout: null,
        /** @member {String|null} ownerId=null */
        ownerId: null,
        /** @member {Object|null} popup=null Opener-assigned handle and display label. */
        popup: null,
        /**
         * @member {Number|null} selectedId_=null
         * @reactive
         */
        selectedId_: null,
        /**
         * The view owns its bindings. The coordinator publishes one shared immutable snapshot to
         * all windows, while a blocked launch or virtual drag changes independently of that clock.
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: Provider,
            data  : {closed: false, hasVirtualViews: false, launchHint: ''}
        },
        /**
         * @member {Object|null} status_=null Latest complete Canvas Worker sample.
         * @reactive
         */
        status_: null,
        /**
         * @member {Object|null} virtualCenter_=null Desktop position for a masked popup.
         * @reactive
         */
        virtualCenter_: null
    }

    /** @member {Object|null} panStart=null Origin of the current pointer gesture. */
    panStart = null
    /** @member {Neo.examples.worker.gravityDesk.DeskCanvas|null} surface=null */
    surface = null
    /** @member {Boolean} tracksScreen=false Whether this window has reported independent motion. */
    tracksScreen = false

    /**
     * @summary Reconciles the detached grid by identity, including removal of the selected body.
     * @param {Object|null} value Complete status sample
     */
    afterSetStatus(value) {
        if (value && this.deskRole === 'ephemeris') {
            let me = this;

            if (me.selectedId != null && !value.rows.some(row => row.id === me.selectedId)) {
                me.selectedId = null
            }
            me.getReference('deskGrid').syncBodies(value.rows, me.selectedId)
        }
    }

    /**
     * @summary Changes the drag affordance only when switching between native and virtual positioning.
     * @param {Object|null} value Current virtual position
     * @param {Object|null} oldValue Previous virtual position
     */
    afterSetVirtualCenter(value, oldValue) {
        if (!!value !== !!oldValue) {
            this.toggleCls('gravity-virtual', !!value)
        }
    }

    /**
     * @summary Resolve native or virtual geometry for this camera.
     * Give each camera its own position until the browser reports independent movement.
     * Once distinct, a real overlap must still be allowed.
     * @param {Object} layout Opener, measured frame and absolute canvas bounds
     * @returns {Object}
     */
    cameraRect({main, frame, rect}) {
        let me    = this,
            owner = main?.outerRect,
            child = frame.outerRect;

        if (!me.popup || !owner || !child || me.tracksScreen) {
            return rect
        }

        if (Math.abs(owner.x - child.x) > 2 || Math.abs(owner.y - child.y) > 2) {
            me.tracksScreen  = true;
            me.virtualCenter = null;
            return rect
        }

        if (!me.virtualCenter) {
            let slot = DeskCoordinator.placement(me.popup, main.innerRect);

            me.virtualCenter = {x: slot.x + slot.width / 2, y: slot.y + 60 + slot.height / 2}
        }

        let {x, y} = me.virtualCenter;

        return {...rect, x: Math.round(x - rect.width / 2), y: Math.round(y - rect.height / 2)}
    }

    /**
     * @summary Releases desk membership before destroying the canvas component.
     * @param {...*} args
     */
    destroy(...args) {
        DeskCoordinator.unregister(this);
        super.destroy(...args)
    }

    /**
     * @summary Retires a child whose opener left without a normal Back action.
     */
    endSession() {
        this.surface?.clearRendererGraph();
        this.stateProvider.setData('closed', true)
    }

    /**
     * @summary Resolves the overview guide. A launch decision takes precedence over telemetry.
     * @param {Object} data Bound guidance inputs
     * @returns {String}
     */
    guide({launchHint, hasVirtualViews}) {
        if (launchHint) return launchHint;
        if (hasVirtualViews) return 'Window positions are hidden. Drag inside a popup to move it in space.';

        let {status} = this;

        if (status && status.separation !== null) {
            return status.rows.some(row => row.name === 'Probe')
                ? 'Drag the Black Hole toward the Star and watch the blue probe’s orbit change.'
                : 'Drag the Black Hole closer to draw out a stream. Reseed to restore the probe.'
        }

        if (status?.particles) {
            return status.rows.some(row => row.type === 'star') ? 'Open Black Hole to pull on the star’s disk.' : 'Open Star to add its orbiting disk.'
        }

        return this.guideText
    }

    /**
     * @summary Move this camera and its gravity source when the browser hides window movement.
     * @param {Object} event Cumulative drag from the start of the gesture
     */
    onCameraPan({deltaX, deltaY, gestureId, phase}) {
        let me              = this,
            {virtualCenter} = me;

        if (!virtualCenter) {
            return
        }

        if (phase === 'start') {
            me.panStart = {...virtualCenter, gestureId}
        }

        let start = me.panStart;

        if (start && start.gestureId === gestureId) {
            me.virtualCenter = {
                x: start.x + (phase === 'cancel' ? 0 : deltaX),
                y: start.y + (phase === 'cancel' ? 0 : deltaY)
            };

            if (phase === 'end' || phase === 'cancel') {
                me.panStart = null
            }

            DeskCoordinator.sync(me.ownerId)
        }
    }

    /**
     * @summary A measured camera may now contribute a body and a view.
     */
    onCameraReady() {
        DeskCoordinator.cameraReady(this)
    }

    /**
     * @summary Select the role's children before the container instantiates them.
     * Only the overview owns a launcher and the ephemeris never creates a camera.
     */
    onConstructed() {
        let me       = this,
            overview = me.deskRole === 'overview',
            table    = me.deskRole === 'ephemeris';

        me.items = me.items.filter(({reference}) => {
            if (reference === 'deskCamera') return !table;
            if (reference === 'deskGrid') return table;
            return overview || (reference !== 'deskLauncher' && reference !== 'deskGuide')
        });

        super.onConstructed();

        if (overview) {
            me.ownerId = me.windowId;
            me.addCls('gravity-overview')
        }

        if (table) {
            me.addCls('gravity-detached')
        } else {
            me.surface = me.getReference('deskCamera')
        }

        DeskCoordinator.register(me)
    }

    /**
     * @summary Keeps the chosen row highlighted during live samples.
     * @param {Object} data
     */
    onDeskSelect({record}) {
        this.selectedId = record?.id ?? null
    }

    /**
     * @summary Hands control back to the original scene without resetting its clock.
     */
    onExit() {
        this.fire('deskExit')
    }

    /**
     * @summary Opens one popup per gesture and reports blocked launches in the overview.
     * @param {Object} data
     */
    onOpen({component}) {
        return DeskCoordinator.open(this, component.popupRole)
    }

    /**
     * @summary Restores the tidal disks at their hosts' current locations.
     */
    onReseed() {
        let {surface, windowId} = this;

        surface?.isCanvasReady && surface.renderer.resetDesk({windowId});
        this.onShowWindows()
    }

    /**
     * @summary Brings this desk's windows back after the main window covered them.
     */
    onShowWindows() {
        DeskCoordinator.showWindows(this)
    }

    /**
     * @summary Resolves the text for this view without writing to a child or requesting a new sample.
     * @param {Boolean} closed Whether this desk has ended
     * @returns {String}
     */
    statusText(closed) {
        if (closed) return 'The desk has closed. You can close this window.';

        let me       = this,
            {status} = me;

        if (!status) return 'Connecting…';

        let {particles}                                                         = status,
            {captured, deflection, holeName, separation, starName, transferred} = status.byWindow[me.windowId] || status;

        if (separation === null) {
            return me.virtualCenter ? 'Drag here to move' : particles ? `${particles.toLocaleString('en-US')} tracers` : ''
        }

        let gap    = Math.round(separation) + ' px apart',
            lens   = deflection.toFixed(1) + ' px light deflection at ' + starName,
            stream = `${transferred} stellar tracers in ${holeName} view · ${captured} inside horizon`;

        return me.deskRole === 'blackHole' ? stream
            : me.deskRole === 'overview' ? [gap, lens, stream].join(' · ')
            : gap + ' · ' + lens
    }
}

export default Neo.setupClass(DeskWindow);
