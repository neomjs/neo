import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskCanvas                from './DeskCanvas.mjs';
import DeskCoordinator           from './DeskCoordinator.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import OpticsPhysics             from './OpticsPhysics.mjs';
import Provider                  from '../../../src/state/Provider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';

const OFFSET_STEPS = Object.freeze([
    {ariaLabel: 'Move virtual window left',  dx: -40, dy:   0, text: '←'},
    {ariaLabel: 'Move virtual window up',    dx:   0, dy: -40, text: '↑'},
    {ariaLabel: 'Move virtual window down',  dx:   0, dy:  40, text: '↓'},
    {ariaLabel: 'Move virtual window right', dx:  40, dy:   0, text: '→'}
]);

const POPUP_ROLES = Object.freeze([
    {id: 'prism',    label: 'Prism'},
    {id: 'receiver', label: 'Receiver'},
    {id: 'mirror',   label: 'Mirror'},
    {id: 'well',     label: 'Well'}
]);

const SPECTRAL_BAND_NODES = OpticsPhysics.SPECTRAL_BANDS.map(b => {
    let col = `rgb(${Math.round(b.rgb[0] * 255)}, ${Math.round(b.rgb[1] * 255)}, ${Math.round(b.rgb[2] * 255)})`;

    return {
        cls  : ['neon-optics-band-pip'],
        style: {backgroundColor: col, color: col},
        title: `${b.wavelength} nm`
    }
});

/**
 * @summary Full-bleed desktop optical window for Neon Optics "Across the Desk" (`Catch the Light`).
 *
 * Declares its instrument bar and `DeskCanvas` children via `[isDescriptor]` / `[mergeFrom]`, binds
 * HUD readouts, role toggles, spectral band visibility, and virtual-offset controls through its own
 * `Neo.state.Provider`, and drives `data-desk-*` attributes and receiver band pips strictly inside
 * dedicated reactive `afterSet*` hooks.
 *
 * @class Neo.examples.worker.neonOptics.DeskWindow
 * @extends Neo.container.Base
 */
class DeskWindow extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.DeskWindow'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.DeskWindow',
        /**
         * Customization hook for the top translucent instrument bar container.
         * @member {Object} barConfig_
         * @reactive
         */
        barConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['neon-optics-desk-bar'],
                flex  : 'none',
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module   : Container,
                    cls      : ['neon-optics-desk-row', 'neon-optics-desk-status-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', align: 'center'},
                    reference: 'status-row',
                    items    : [{
                        module   : Component,
                        bind     : {text: data => DeskCoordinator.getRoles()[data.deskRole]?.label || 'Prism'},
                        cls      : ['neon-optics-desk-badge'],
                        flex     : 'none',
                        reference: 'role-badge'
                    }, {
                        module   : Component,
                        bind     : {text: data => data.closed ? 'Desk closed — you may close this window.' : (data.launchHint || data.captureText)},
                        cls      : ['neon-optics-desk-status'],
                        flex     : 1,
                        reference: 'capture-status'
                    }, {
                        module  : ThemeSwitcher,
                        bind    : {hidden: data => data.deskRole !== 'lamp'},
                        flex    : 'none',
                        showText: false
                    }, {
                        module   : Button,
                        bind     : {hidden: data => data.deskRole !== 'lamp'},
                        cls      : ['neon-optics-mini-btn'],
                        flex     : 'none',
                        handler  : 'up.onExitDeskClick',
                        iconCls  : 'fa-solid fa-arrow-left',
                        reference: 'exit-desk-btn',
                        text     : 'Bench'
                    }, {
                        module   : Component,
                        bind     : {hidden: data => data.deskRole !== 'receiver'},
                        cls      : ['neon-optics-band-strip'],
                        flex     : 'none',
                        reference: 'band-strip',
                        vdom     : {cn: SPECTRAL_BAND_NODES}
                    }]
                }, {
                    module   : Container,
                    cls      : ['neon-optics-desk-row', 'neon-optics-desk-controls-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', align: 'center'},
                    reference: 'desk-controls',
                    items    : [...POPUP_ROLES.map(r => ({
                        module : Button,
                        bind   : {hidden: data => data.deskRole !== 'lamp'},
                        cls    : ['neon-optics-mini-btn'],
                        flex   : 'none',
                        handler: 'up.onSpawnWindowClick',
                        roleArg: r.id,
                        text   : `+ ${r.label}`
                    })), ...POPUP_ROLES.map(r => ({
                        module: Button,
                        bind  : {
                            cls   : data => ['neon-optics-mini-btn', ...(data.deskRole === r.id ? ['neon-optics-preset-active'] : [])],
                            hidden: data => data.deskRole === 'lamp'
                        },
                        flex   : 'none',
                        handler: 'up.onRoleSwitchClick',
                        roleArg: r.id,
                        text   : r.label
                    })), {
                        module : Button,
                        bind   : {hidden: data => data.deskRole === 'lamp'},
                        cls    : ['neon-optics-mini-btn'],
                        delta  : -5,
                        flex   : 'none',
                        handler: 'up.onRotateClick',
                        text   : '−5°'
                    }, {
                        module : Button,
                        bind   : {hidden: data => data.deskRole === 'lamp'},
                        cls    : ['neon-optics-mini-btn'],
                        delta  : 5,
                        flex   : 'none',
                        handler: 'up.onRotateClick',
                        text   : '+5°'
                    }]
                }, {
                    module   : Container,
                    bind     : {hidden: data => data.deskRole === 'lamp' || !data.sameOriginDetected},
                    cls      : ['neon-optics-desk-row', 'neon-optics-desk-controls-row', 'neon-optics-desk-offset-row'],
                    flex     : 'none',
                    layout   : {ntype: 'hbox', align: 'center'},
                    reference: 'offset-row',
                    items    : [{
                        module   : Component,
                        bind     : {text: data => `Virtual offset: ${data.virtualOffset.x}, ${data.virtualOffset.y}`},
                        cls      : ['neon-optics-desk-status'],
                        flex     : 1,
                        reference: 'offset-label'
                    }, ...OFFSET_STEPS.map(step => ({
                        module   : Button,
                        ariaLabel: step.ariaLabel,
                        cls      : ['neon-optics-mini-btn'],
                        dx       : step.dx,
                        dy       : step.dy,
                        flex     : 'none',
                        handler  : 'up.onOffsetClick',
                        text     : step.text
                    }))]
                }]
            }
        },
        /**
         * Customization hook for the full-bleed `DeskCanvas` surface.
         * @member {Object} canvasConfig_
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module   : DeskCanvas,
                flex     : 1,
                listeners: {
                    deskCanvasReady  : 'up.onDeskCanvasReady',
                    deskElementMutate: 'up.onDeskElementMutate',
                    deskElementNudge : 'up.onDeskElementNudge',
                    deskElementRotate: 'up.onDeskElementRotate',
                    deskRectChange   : 'up.onDeskRectChange'
                }
            }
        },
        /**
         * Latest immutable capture snapshot published by `DeskCoordinator`.
         * @member {Object|null} captureState_=null
         * @reactive
         */
        captureState_: null,
        /**
         * @member {String[]} cls=['neon-optics-desk-window']
         * @reactive
         */
        cls: ['neon-optics-desk-window'],
        /**
         * Optical role hosted by this OS window: `'lamp'`, `'prism'`, `'receiver'`, `'mirror'`, or `'well'`.
         * @member {String} deskRole_='prism'
         * @reactive
         */
        deskRole_: 'prism',
        /**
         * True while live beams illuminate this window or its receiver detects spectral bands.
         * @member {Boolean} isLit_=false
         * @reactive
         */
        isLit_: false,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                deskBar   : {[mergeFrom]: 'barConfig'},
                deskCanvas: {[mergeFrom]: 'canvasConfig'}
            }
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Detected 11-band spectral power array for Receiver windows, or `null` for non-receiver roles.
         * @member {Number[]|null} receiverBands_=null
         * @reactive
         */
        receiverBands_: null,
        /**
         * Per-window state provider driving all desk HUD text, active role classes, and offset visibility.
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: Provider,
            data  : {
                captureText       : 'Waiting for beam…',
                closed            : false,
                deskRole          : 'prism',
                launchHint        : '',
                sameOriginDetected: false,
                virtualOffset     : {x: 0, y: 0}
            }
        }
    }

    /**
     * Cached bitmask of previously painted receiver band pips to skip redundant VDOM updates.
     * @member {String|null} lastBandMask=null
     * @protected
     */
    lastBandMask = null
    /**
     * Number of popup windows spawned from this Lamp window in the current desk session.
     * @member {Number} spawnedCount=0
     * @protected
     */
    spawnedCount = 0

    /**
     * @summary Projects an immutable coordinator capture snapshot into bound state, lit status, receiver bands, and whitebox capture attribute.
     * @param {Object|null} value
     * @protected
     */
    afterSetCaptureState(value) {
        let me = this;

        if (!value || me.isDestroyed) {
            return
        }

        let {capture, role, sameOriginDetected, viewRect, virtualOffset, windowCount} = value,
            lit                                                                       = false,
            bands                                                                     = null,
            text;

        if (role === 'receiver' && capture?.receiver) {
            let rec = capture.receiver;

            bands = rec.bands || null;
            lit   = rec.capturedBands > 0;
            text  = lit
                ? `${rec.capturedBands}/${OpticsPhysics.SPECTRAL_BANDS.length} bands · ${rec.wavelengths[0]}–${rec.wavelengths[rec.wavelengths.length - 1]} nm`
                : 'DARK — slide into rainbow'
        } else if (role === 'lamp') {
            let returning = capture?.leftwardBeams || 0;

            lit  = true;
            text = returning > 0
                ? `${windowCount} windows · ${returning} return rays`
                : `${windowCount} desk window${windowCount === 1 ? '' : 's'} linked${sameOriginDetected ? ' (same origin)' : ''}`
        } else {
            let hits = capture?.beamsInWindow || 0;

            lit  = hits > 0;
            text = lit
                ? `CAUGHT BEAM · ${hits} rays`
                : 'DARK — drag into the beam'
        }

        me.stateProvider?.setData({
            captureText       : text,
            deskRole          : role,
            sameOriginDetected: Boolean(sameOriginDetected),
            virtualOffset     : virtualOffset || {x: 0, y: 0}
        });

        me.set({
            isLit        : lit,
            receiverBands: bands
        });

        me.changeVdomRootKey('data-desk-capture', JSON.stringify({
            beamsInWindow: capture?.beamsInWindow || 0,
            entryPoints  : capture?.entryPoints?.slice(0, 6) || [],
            leftwardBeams: capture?.leftwardBeams || 0,
            receiver     : capture?.receiver || null,
            viewRect
        }))
    }

    /**
     * @summary Syncs the `data-desk-role` root attribute and bound `deskRole` state whenever `deskRole` changes.
     * @param {String} value
     * @protected
     */
    afterSetDeskRole(value) {
        let me = this;

        if (value) {
            me.stateProvider?.setData({
                captureText: me.captureState ? me.stateProvider.getData('captureText') : (value === 'lamp' ? 'Drag Prism & Receiver into the beam' : 'Waiting for beam…'),
                deskRole   : value
            });
            me.changeVdomRootKey('data-desk-role', value)
        }
    }

    /**
     * @summary Syncs the `data-desk-lit` attribute and `neon-optics-desk-lit` class whenever beam illumination changes.
     * @param {Boolean} value
     * @protected
     */
    afterSetIsLit(value) {
        let lit = Boolean(value);

        this.changeVdomRootKey('data-desk-lit', String(lit));
        this.toggleCls('neon-optics-desk-lit', lit)
    }

    /**
     * @summary Updates the 11 spectral wavelength pip classes inside `band-strip` strictly when lit bands change.
     * @param {Number[]|null} value
     * @protected
     */
    afterSetReceiverBands(value) {
        let me        = this,
            bandStrip = me.getReference('band-strip'),
            nodes     = bandStrip?.vdom?.cn;

        if (!nodes) {
            return
        }

        let mask = nodes.map((_, i) => (value?.[i] || 0) > 0.01 ? '1' : '0').join('');

        if (mask === me.lastBandMask) {
            return
        }

        me.lastBandMask = mask;

        for (let i = 0; i < nodes.length; i++) {
            nodes[i].cls = mask[i] === '1'
                ? ['neon-optics-band-pip', 'neon-optics-band-lit']
                : ['neon-optics-band-pip']
        }

        bandStrip.update()
    }

    /**
     * @summary Unregisters this window from `DeskCoordinator` when destroyed.
     * @param {...*} args
     */
    destroy(...args) {
        DeskCoordinator.unregisterWindow(this.windowId);
        super.destroy(...args)
    }

    /**
     * @summary Retires a popup window whose owning Lamp session ended cleanly.
     */
    endSession() {
        this.getReference('deskCanvas')?.clearRendererGraph?.();
        this.stateProvider?.setData('closed', true)
    }

    /**
     * @summary Seeds bound role state before child instantiation so role-gated controls render hidden from frame zero.
     */
    onConstructed() {
        let me     = this,
            isLamp = me.deskRole === 'lamp';

        me.stateProvider?.setData({
            captureText: isLamp ? 'Drag Prism & Receiver into the beam' : 'Waiting for beam…',
            deskRole   : me.deskRole
        });

        super.onConstructed()
    }

    /**
     * @summary Registers this window's `DeskCanvas` and panel with `DeskCoordinator` once admitted.
     * @param {Object} data
     * @protected
     */
    onDeskCanvasReady({rect}={}) {
        let me     = this,
            canvas = me.getReference('deskCanvas');

        if (!canvas || me.isDestroyed) {
            return
        }

        if (rect) {
            canvas.canvasRect = rect
        }

        DeskCoordinator.registerWindow({
            canvas,
            panel   : me,
            role    : me.deskRole,
            windowId: me.windowId
        })
    }

    /**
     * @summary Forwards pointer drag edits from `DeskCanvas` to `DeskCoordinator`.
     * @param {Object} change
     * @protected
     */
    onDeskElementMutate(change) {
        DeskCoordinator.mutateWindowElement(this.windowId, change)
    }

    /**
     * @summary Forwards keyboard arrow nudges from `DeskCanvas` to `DeskCoordinator`.
     * @param {Object} data
     * @param {Number} data.dx
     * @param {Number} data.dy
     * @protected
     */
    onDeskElementNudge({dx, dy}) {
        let entry = DeskCoordinator.windows.get(this.windowId);

        if (entry) {
            DeskCoordinator.mutateWindowElement(this.windowId, {
                localX: entry.localX + dx,
                localY: entry.localY + dy
            })
        }
    }

    /**
     * @summary Forwards wheel/key rotation from `DeskCanvas` to `DeskCoordinator`.
     * @param {Object} data
     * @param {Number} data.deltaDeg
     * @protected
     */
    onDeskElementRotate({deltaDeg}) {
        DeskCoordinator.rotateWindowElement(this.windowId, deltaDeg)
    }

    /**
     * @summary Forwards measured `<canvas>` rect changes from `DeskCanvas` to `DeskCoordinator`.
     * @param {Object} data
     * @param {Object} data.canvasRect
     * @protected
     */
    onDeskRectChange({canvasRect}) {
        DeskCoordinator.updateCanvasRect(this.windowId, canvasRect)
    }

    /**
     * @summary Ends the owning desk session, closes spawned popups, and notifies `OpticsViewport` to return to the single-bench workspace.
     */
    onExitDeskClick() {
        DeskCoordinator.endSession(this.windowId);
        this.fire('exitDesk')
    }

    /**
     * @summary Nudges this window's virtual desktop offset along the clicked button's `(dx, dy)` step.
     * @param {Object} data
     */
    onOffsetClick({component}) {
        DeskCoordinator.nudgeVirtualOffset({dx: component.dx, dy: component.dy, windowId: this.windowId})
    }

    /**
     * @summary Switches this popup window's optical element role reactively on the fly.
     * @param {Object} data
     */
    onRoleSwitchClick(data) {
        let next = data.component.roleArg;

        if (!DeskCoordinator.getRoles()[next]) {
            return
        }

        this.deskRole = next;
        DeskCoordinator.setWindowRole(this.windowId, next)
    }

    /**
     * @summary Rotates this window's element by the clicked button's `delta` degrees.
     * @param {Object} data
     */
    onRotateClick({component}) {
        DeskCoordinator.rotateWindowElement(this.windowId, component.delta)
    }

    /**
     * @summary Spawns a new popup window (`prism`, `receiver`, `mirror`, or `well`) fenced to the active desk session.
     * @param {Object} data
     */
    async onSpawnWindowClick(data) {
        let me           = this,
            role         = data.component.roleArg || 'prism',
            theme        = me.up('viewport')?.getTheme?.() || 'neo-theme-neo-dark',
            sessionToken = DeskCoordinator.getSessionToken(me.windowId),
            slot         = ++me.spawnedCount,
            res          = await DeskCoordinator.openDeskWindow({
                ownerWindowId: me.windowId,
                role,
                sessionToken,
                slotIndex    : slot,
                theme
            });

        if (!me.isDestroyed && (sessionToken === null || DeskCoordinator.isSessionActive(me.windowId, sessionToken))) {
            me.stateProvider?.setData(
                'launchHint',
                res.opened ? '' : `Popup blocked for ${role} — allow popups for this origin and click + ${role} again.`
            )
        }
    }
}

export default Neo.setupClass(DeskWindow);
