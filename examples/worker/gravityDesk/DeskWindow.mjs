import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCanvas                from './DeskCanvas.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import {deskRoles}               from './deskRoles.mjs';
import EphemerisGrid             from './EphemerisGrid.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';

/**
 * @summary One desktop camera, the overview that opens cameras, or a detached ephemeris.
 * Only the overview requests telemetry. Popups consume its shared App Worker sample.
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
        /** @member {String} guideText Default guidance before opening a disk. */
        guideText: 'Open Star and Black Hole, then move their windows closer.',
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
                    text  : 'Across the Desk'
                },
                deskStatus: {
                    module: Component,
                    cls   : ['gravity-desk-status'],
                    text  : 'Connecting…'
                },
                deskLauncher: {[mergeFrom]: 'launcherConfig'},
                deskGuide   : {
                    module: Component,
                    cls   : ['gravity-desk-guide'],
                    text  : '@config:guideText'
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
        popup: null
    }

    /** @member {Object|null} blockedPopup=null Last request the browser may still show. */
    blockedPopup = null
    /** @member {Boolean} hasVirtualViews=false */
    hasVirtualViews = false
    /** @member {String} launchHint='' */
    launchHint = ''
    /** @member {Object|null} panStart=null */
    panStart = null
    /** @member {Boolean} polling=false */
    polling = false
    /** @member {Map} popups Pending and connected companions by native handle name. */
    popups = new Map()
    /** @member {Number|null} selectedId=null */
    selectedId = null
    /** @member {Neo.examples.worker.gravityDesk.DeskCanvas|null} surface=null */
    surface = null

    /** @member {Boolean} tracksScreen=false Whether the popup has reported an independent position. */
    tracksScreen = false
    /** @member {Object|null} virtualCenter=null Desktop position controlled by dragging inside a popup. */
    virtualCenter = null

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
        this.getReference('deskStatus').text = 'The desk has closed. You can close this window.'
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
            virtualCenter.x = start.x + (phase === 'cancel' ? 0 : deltaX);
            virtualCenter.y = start.y + (phase === 'cancel' ? 0 : deltaY);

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
        let me = this;

        DeskCoordinator.sync(me.ownerId);

        if (me.deskRole === 'overview' && !me.polling) {
            me.poll()
        }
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
        } else {
            me.getReference('deskLabel').text = me.popup.label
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
    async onOpen({component}) {
        let me   = this,
            hint = await DeskCoordinator.open(me, component.popupRole);

        if (!me.isDestroyed) {
            me.launchHint = hint;

            if (hint) {
                me.getReference('deskGuide').text = hint
            }
        }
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
        this.launchHint = '';
        DeskCoordinator.raise(this)
    }

    /**
     * @summary Polls once per desk with no overlapping requests.
     */
    async poll() {
        let me                  = this,
            {surface, windowId} = me;

        me.polling = true;

        try {
            while (DeskCoordinator.windows.get(windowId) === me && surface.isCanvasReady) {
                let status = await surface.renderer.getDeskStatus({windowId});

                if (status && DeskCoordinator.windows.get(windowId) === me) {
                    DeskCoordinator.publish(windowId, status)
                }

                await me.timeout(100)
            }
        } catch (error) {
            if (error !== Neo.isDestroyed && !me.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) {
                throw error
            }
        } finally {
            if (!me.isDestroyed) {
                me.polling = false
            }
        }
    }

    /**
     * @summary Reports the live distance and stellar stream inside the black hole's view.
     * @param {Object} status
     */
    updateStatus(status) {
        let me                = this,
            {particles, rows} = status,
            label             = me.getReference('deskStatus'),
            pair              = status.byWindow[me.windowId] || status;

        let {captured, deflection, holeName, separation, starName, transferred} = pair;

        if (me.deskRole === 'overview') {
            let guide = me.guideText;

            if (me.launchHint) {
                guide = me.launchHint
            } else if (me.hasVirtualViews) {
                guide = 'Window positions are hidden. Drag inside a popup to move it in space.'
            } else if (separation !== null) {
                guide = rows.some(row => row.name === 'Probe')
                    ? 'Drag the Black Hole toward the Star and watch the blue probe’s orbit change.'
                    : 'Drag the Black Hole closer to draw out a stream. Reseed to restore the probe.'
            } else if (particles) {
                guide = rows.some(row => row.type === 'star') ? 'Open Black Hole to pull on the star’s disk.' : 'Open Star to add its orbiting disk.'
            }

            me.getReference('deskGuide').text = guide
        }

        if (separation === null) {
            label.text = me.virtualCenter ? 'Drag here to move' : particles ? `${particles.toLocaleString('en-US')} tracers` : ''
        } else {
            let gap    = Math.round(separation) + ' px apart',
                lens   = deflection.toFixed(1) + ' px light deflection at ' + starName,
                stream = `${transferred} stellar tracers in ${holeName} view · ${captured} inside horizon`;

            label.text = me.deskRole === 'blackHole' ? stream
                : me.deskRole === 'overview' ? [gap, lens, stream].join(' · ')
                : gap + ' · ' + lens
        }

        if (me.deskRole === 'ephemeris') {
            me.getReference('deskGrid').syncBodies(rows, me.selectedId)
        }
    }
}

export default Neo.setupClass(DeskWindow);
