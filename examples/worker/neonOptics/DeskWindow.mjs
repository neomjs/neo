import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Container       from '../../../src/container/Base.mjs';
import DeskCanvas      from './DeskCanvas.mjs';
import DeskCoordinator from './DeskCoordinator.mjs';
import OpticsPhysics   from './OpticsPhysics.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';

const POPUP_ROLES = Object.freeze([
    {id: 'prism',    label: 'Prism'},
    {id: 'receiver', label: 'Receiver'},
    {id: 'mirror',   label: 'Mirror'},
    {id: 'well',     label: 'Well'}
]);

/**
 * @summary Full-bleed desktop optical window for Neon Optics "Across the Desk" (`Catch the Light`).
 *
 * Hosts a slim translucent control strip over a full-window `DeskCanvas`, registers with the shared
 * `DeskCoordinator` in the App Worker, displays real-time spectral capture status (and an 11-band glowing
 * wavelength strip on Receiver windows), and provides one-click spawning of Prism, Receiver, Mirror, and
 * Geodesic Well windows from the primary Lamp window.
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
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * Number of popup windows spawned from this Lamp window in the current desk session.
     * @member {Number} spawnedCount=0
     * @protected
     */
    spawnedCount = 0

    /**
     * @summary Unregisters this window from `DeskCoordinator` when destroyed.
     * @param {...*} args
     */
    destroy(...args) {
        DeskCoordinator.unregisterWindow(this.windowId);
        super.destroy(...args)
    }

    /**
     * @summary Updates the HUD status, receiver spectral indicator strip, and whitebox capture attributes.
     * @param {Object} data
     * @protected
     */
    onCaptureUpdate({capture, role, sameOriginDetected, viewRect, windowCount}) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

        let status      = me.getReference('capture-status'),
            bandStrip   = me.getReference('band-strip'),
            offsetRow   = me.getReference('offset-row'),
            offsetLabel = me.getReference('offset-label'),
            lit         = false,
            text;

        if (role === 'receiver' && capture?.receiver) {
            let rec = capture.receiver;

            lit  = rec.capturedBands > 0;
            text = lit
                ? `${rec.capturedBands}/${OpticsPhysics.SPECTRAL_BANDS.length} bands · ${rec.wavelengths[0]}–${rec.wavelengths[rec.wavelengths.length - 1]} nm`
                : 'DARK — slide into rainbow';

            if (bandStrip) {
                bandStrip.hidden = false;
                let nodes = bandStrip.vdom.cn || [];

                for (let i = 0; i < nodes.length; i++) {
                    let active = (rec.bands[i] || 0) > 0.01;

                    nodes[i].cls = active ? ['neon-optics-band-pip', 'neon-optics-band-lit'] : ['neon-optics-band-pip']
                }
                bandStrip.update()
            }
        } else {
            if (bandStrip) {
                bandStrip.hidden = true
            }

            if (role === 'lamp') {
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
        }

        if (status) {
            status.text = text
        }

        if (offsetRow) {
            let entry = DeskCoordinator.windows.get(me.windowId),
                vo    = entry?.virtualOffset;

            offsetRow.hidden = !sameOriginDetected;

            if (offsetLabel && vo) {
                offsetLabel.text = `Virtual offset: ${vo.x}, ${vo.y}`
            }
        }

        me.vdom['data-desk-role']    = role;
        me.vdom['data-desk-lit']     = String(lit);
        me.vdom['data-desk-capture'] = JSON.stringify({
            beamsInWindow: capture?.beamsInWindow || 0,
            entryPoints  : capture?.entryPoints?.slice(0, 6) || [],
            leftwardBeams: capture?.leftwardBeams || 0,
            receiver     : capture?.receiver || null,
            viewRect
        });
        me.toggleCls('neon-optics-desk-lit', lit);
        me.update()
    }

    /**
     * @summary Builds the role-specific slim instrument bar and full-bleed `DeskCanvas`, then registers with `DeskCoordinator`.
     */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            isLamp  = me.deskRole === 'lamp',
            roles   = DeskCoordinator.getRoles(),
            roleDef = roles[me.deskRole] || roles.prism,
            controls;

        if (isLamp) {
            controls = [{
                module : Button,
                cls    : ['neon-optics-mini-btn'],
                flex   : 'none',
                handler: 'up.onSpawnWindowClick',
                roleArg: 'prism',
                text   : '+ Prism'
            }, {
                module : Button,
                cls    : ['neon-optics-mini-btn'],
                flex   : 'none',
                handler: 'up.onSpawnWindowClick',
                roleArg: 'receiver',
                text   : '+ Receiver'
            }, {
                module : Button,
                cls    : ['neon-optics-mini-btn'],
                flex   : 'none',
                handler: 'up.onSpawnWindowClick',
                roleArg: 'mirror',
                text   : '+ Mirror'
            }, {
                module : Button,
                cls    : ['neon-optics-mini-btn'],
                flex   : 'none',
                handler: 'up.onSpawnWindowClick',
                roleArg: 'well',
                text   : '+ Well'
            }]
        } else {
            controls = [
                ...POPUP_ROLES.map(r => ({
                    module : Button,
                    cls    : ['neon-optics-mini-btn', ...(r.id === me.deskRole ? ['neon-optics-preset-active'] : [])],
                    flex   : 'none',
                    handler: 'up.onRoleSwitchClick',
                    roleArg: r.id,
                    text   : r.label
                })), {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    flex   : 'none',
                    handler: 'up.onRotateLeftClick',
                    text   : '−5°'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    flex   : 'none',
                    handler: 'up.onRotateRightClick',
                    text   : '+5°'
                }]
        }

        me.add([{
            module   : Container,
            cls      : ['neon-optics-desk-bar'],
            flex     : 'none',
            layout   : {ntype: 'vbox', align: 'stretch'},
            reference: 'desk-bar',
            items    : [{
                module: Container,
                cls   : ['neon-optics-desk-row', 'neon-optics-desk-status-row'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : [{
                    module   : Component,
                    cls      : ['neon-optics-desk-badge'],
                    flex     : 'none',
                    reference: 'role-badge',
                    text     : roleDef.label
                }, {
                    module   : Component,
                    cls      : ['neon-optics-desk-status'],
                    flex     : 1,
                    reference: 'capture-status',
                    text     : isLamp
                        ? 'Drag Prism & Receiver into the beam'
                        : 'Waiting for beam…'
                }, ...(isLamp ? [{
                    module  : ThemeSwitcher,
                    flex    : 'none',
                    showText: false
                }, {
                    module   : Button,
                    cls      : ['neon-optics-mini-btn'],
                    flex     : 'none',
                    handler  : 'up.onExitDeskClick',
                    iconCls  : 'fa-solid fa-arrow-left',
                    reference: 'exit-desk-btn',
                    text     : 'Bench'
                }] : [{
                    module   : Component,
                    cls      : ['neon-optics-band-strip'],
                    flex     : 'none',
                    hidden   : me.deskRole !== 'receiver',
                    reference: 'band-strip',
                    vdom     : {
                        cn: OpticsPhysics.SPECTRAL_BANDS.map(b => {
                            let col = `rgb(${Math.round(b.rgb[0] * 255)}, ${Math.round(b.rgb[1] * 255)}, ${Math.round(b.rgb[2] * 255)})`;

                            return {
                                cls  : ['neon-optics-band-pip'],
                                style: {backgroundColor: col, color: col},
                                title: `${b.wavelength} nm`
                            }
                        })
                    }
                }])]
            }, {
                module   : Container,
                cls      : ['neon-optics-desk-row', 'neon-optics-desk-controls-row'],
                flex     : 'none',
                layout   : {ntype: 'hbox', align: 'center'},
                reference: 'desk-controls',
                items    : controls
            }, ...(isLamp ? [] : [{
                module   : Container,
                cls      : ['neon-optics-desk-row', 'neon-optics-desk-controls-row', 'neon-optics-desk-offset-row'],
                flex     : 'none',
                hidden   : true,
                layout   : {ntype: 'hbox', align: 'center'},
                reference: 'offset-row',
                items    : [{
                    module   : Component,
                    cls      : ['neon-optics-desk-status'],
                    flex     : 1,
                    reference: 'offset-label',
                    text     : 'Virtual offset: 0, 0'
                }, {
                    module   : Button,
                    ariaLabel: 'Move virtual window left',
                    cls      : ['neon-optics-mini-btn'],
                    flex     : 'none',
                    handler  : 'up.onOffsetLeftClick',
                    text     : '←'
                }, {
                    module   : Button,
                    ariaLabel: 'Move virtual window up',
                    cls      : ['neon-optics-mini-btn'],
                    flex     : 'none',
                    handler  : 'up.onOffsetUpClick',
                    text     : '↑'
                }, {
                    module   : Button,
                    ariaLabel: 'Move virtual window down',
                    cls      : ['neon-optics-mini-btn'],
                    flex     : 'none',
                    handler  : 'up.onOffsetDownClick',
                    text     : '↓'
                }, {
                    module   : Button,
                    ariaLabel: 'Move virtual window right',
                    cls      : ['neon-optics-mini-btn'],
                    flex     : 'none',
                    handler  : 'up.onOffsetRightClick',
                    text     : '→'
                }]
            }])]
        }, {
            module   : DeskCanvas,
            flex     : 1,
            reference: 'desk-canvas'
        }]);

        let canvas = me.getReference('desk-canvas');

        canvas.on({
            deskCanvasReady  : ({rect}) => me.onDeskCanvasReady(rect),
            deskElementMutate: change => DeskCoordinator.mutateWindowElement(me.windowId, change),
            deskElementNudge : ({dx, dy}) => {
                let entry = DeskCoordinator.windows.get(me.windowId);

                if (entry) {
                    DeskCoordinator.mutateWindowElement(me.windowId, {
                        localX: entry.localX + dx,
                        localY: entry.localY + dy
                    })
                }
            },
            deskElementRotate: ({deltaDeg}) => DeskCoordinator.rotateWindowElement(me.windowId, deltaDeg),
            deskRectChange   : ({canvasRect}) => DeskCoordinator.updateCanvasRect(me.windowId, canvasRect)
        });

        me.vdom['data-desk-role'] = me.deskRole;
        me.update()
    }

    /**
     * @summary Registers this window's canvas with `DeskCoordinator` once its `OffscreenCanvas` is admitted.
     * @param {Object|null} rect
     * @protected
     */
    onDeskCanvasReady(rect) {
        let me     = this,
            canvas = me.getReference('desk-canvas');

        if (!canvas || me.isDestroyed) {
            return
        }

        if (rect) {
            canvas.canvasRect = rect
        }

        DeskCoordinator.registerWindow({
            canvas,
            onCapture: data => me.onCaptureUpdate(data),
            role     : me.deskRole,
            windowId : me.windowId
        })
    }

    /**
     * @summary Closes spawned desk popups and notifies `OpticsViewport` to return to the single-bench workspace.
     */
    onExitDeskClick() {
        DeskCoordinator.closeAllPopups(this.windowId);
        this.fire('exitDesk')
    }

    /**
     * @summary Nudges this window's virtual desktop offset downward (same-origin fallback such as Wayland).
     */
    onOffsetDownClick() {
        DeskCoordinator.nudgeVirtualOffset({dx: 0, dy: 40, windowId: this.windowId})
    }

    /**
     * @summary Nudges this window's virtual desktop offset left (same-origin fallback such as Wayland).
     */
    onOffsetLeftClick() {
        DeskCoordinator.nudgeVirtualOffset({dx: -40, dy: 0, windowId: this.windowId})
    }

    /**
     * @summary Nudges this window's virtual desktop offset right (same-origin fallback such as Wayland).
     */
    onOffsetRightClick() {
        DeskCoordinator.nudgeVirtualOffset({dx: 40, dy: 0, windowId: this.windowId})
    }

    /**
     * @summary Nudges this window's virtual desktop offset upward (same-origin fallback such as Wayland).
     */
    onOffsetUpClick() {
        DeskCoordinator.nudgeVirtualOffset({dx: 0, dy: -40, windowId: this.windowId})
    }

    /**
     * @summary Switches this popup window's optical element role on the fly.
     * @param {Object} data
     */
    onRoleSwitchClick(data) {
        let me      = this,
            next    = data.component.roleArg,
            roles   = DeskCoordinator.getRoles(),
            roleDef = roles[next],
            ctrlBar = me.getReference('desk-controls'),
            badge   = me.getReference('role-badge');

        if (!roleDef) {
            return
        }

        me.deskRole = next;
        if (badge) {
            badge.text = roleDef.label
        }

        for (let item of (ctrlBar?.items || [])) {
            if (item.roleArg) {
                item.toggleCls('neon-optics-preset-active', item.roleArg === next)
            }
        }

        DeskCoordinator.setWindowRole(me.windowId, next)
    }

    /**
     * @summary Rotates this window's element counter-clockwise by 5 degrees.
     */
    onRotateLeftClick() {
        DeskCoordinator.rotateWindowElement(this.windowId, -5)
    }

    /**
     * @summary Rotates this window's element clockwise by 5 degrees.
     */
    onRotateRightClick() {
        DeskCoordinator.rotateWindowElement(this.windowId, 5)
    }

    /**
     * @summary Spawns a new popup window (`prism`, `receiver`, `mirror`, or `well`) on the user's desktop.
     * @param {Object} data
     */
    async onSpawnWindowClick(data) {
        let me     = this,
            role   = data.component.roleArg || 'prism',
            theme  = me.up('viewport')?.getTheme?.() || 'neo-theme-neo-dark',
            status = me.getReference('capture-status'),
            slot   = ++me.spawnedCount,
            res    = await DeskCoordinator.openDeskWindow({
                ownerWindowId: me.windowId,
                role,
                slotIndex    : slot,
                theme
            });

        if (!res.opened && status && !me.isDestroyed) {
            status.text = `Popup blocked for ${role} — allow popups for this origin and click + ${role} again.`
        }
    }
}

export default Neo.setupClass(DeskWindow);
