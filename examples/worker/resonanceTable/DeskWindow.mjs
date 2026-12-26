import AudioSynth      from './AudioSynth.mjs';
import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Container       from '../../../src/container/Base.mjs';
import DeskCanvas      from './DeskCanvas.mjs';
import DeskCoordinator from './DeskCoordinator.mjs';
import Label           from '../../../src/component/Label.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar         from '../../../src/toolbar/Base.mjs';

const ROLE_BUTTONS = [
    {label: 'Source',     role: 'source'},
    {label: 'Slit',       role: 'slit'},
    {label: 'Lens',       role: 'lens'},
    {label: 'Hydrophone', role: 'hydrophone'}
];

/**
 * @summary Slim themed HUD + full-bleed wave-slice container for one Resonance Table Across-the-Desk OS window.
 *
 * Supports `source`, `slit`, `lens`, and `hydrophone` apparatus roles. Primary windows expose one-click popup
 * spawning (`+ Slit Barrier`, `+ Lens`, `+ Hydrophone`) and a `Bench` return control; hydrophone windows surface
 * a live interference strength meter and Web Audio `Listen` toggle.
 *
 * @class Neo.examples.worker.resonanceTable.DeskWindow
 * @extends Neo.container.Base
 */
class DeskWindow extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.DeskWindow'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.DeskWindow',
        /**
         * @member {String[]} cls=['resonance-desk-window']
         * @reactive
         */
        cls: ['resonance-desk-window'],
        /**
         * Active apparatus role owned by this OS window (`'source'`, `'slit'`, `'lens'`, `'hydrophone'`).
         * @member {String} deskRole_='source'
         * @reactive
         */
        deskRole_: 'source',
        /**
         * True for the primary opener window that hosts spawn controls and the `Bench` exit button.
         * @member {Boolean} isPrimary=false
         */
        isPrimary: false,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /** @member {Boolean} audioEnabled=false */
    audioEnabled = false
    /** @member {Object|null} lastProbe=null */
    lastProbe = null

    /**
     * @summary Updates HUD badge, role buttons, rotation controls, and hydrophone controls when `deskRole` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDeskRole(value, oldValue) {
        let me = this;

        me.vdom['data-desk-role'] = value;

        if (oldValue === undefined) {
            return
        }

        me.syncRoleUi();
        DeskCoordinator.setWindowRole(me.windowId, value)
    }

    /**
     * @summary Unregisters this desk window cleanly from `DeskCoordinator` on destroy.
     * @param {...*} args
     */
    destroy(...args) {
        DeskCoordinator.unregisterWindow(this.windowId);
        super.destroy(...args)
    }

    /**
     * @summary Syncs the `Listen` toggle when main-thread `<wave-audio>` closes or reports unavailable.
     * @param {Object} data
     * @protected
     */
    onAudioStateChange({state}) {
        if (state !== 'active') {
            this.setAudioEnabled(false)
        }
    }

    /**
     * @summary Clears active wave ripples across the shared desktop tank.
     * @protected
     */
    onClearWaveClick() {
        DeskCoordinator.clearWave()
    }

    /**
     * @summary Builds the slim HUD toolbar rows and full-bleed `DeskCanvas` once `isPrimary` and `deskRole` are known.
     */
    onConstructed() {
        let me        = this,
            isPrimary = me.isPrimary,
            spec      = DeskCoordinator.getRoleSpec(me.deskRole),
            statusRow = [{
                module   : Label,
                cls      : ['resonance-desk-badge'],
                flex     : 'none',
                reference: 'role-badge',
                text     : spec.badge
            }, {
                module   : Label,
                cls      : ['resonance-desk-status'],
                flex     : 1,
                reference: 'desk-status',
                text     : isPrimary ? 'Starting unified PDE…' : 'Syncing desktop wave field…'
            }];

        if (isPrimary) {
            statusRow.push({
                module: ThemeSwitcher,
                flex  : 'none'
            }, {
                module   : Button,
                cls      : ['resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onExitDeskClick',
                iconCls  : 'fa fa-table-columns',
                reference: 'exit-desk-btn',
                text     : 'Bench',
                ui       : 'secondary'
            })
        } else {
            statusRow.push({
                module   : Component,
                cls      : ['resonance-desk-meter'],
                flex     : 'none',
                hidden   : me.deskRole !== 'hydrophone',
                reference: 'rms-meter',
                vdom     : {
                    'aria-label': 'Hydrophone interference strength',
                    role        : 'meter',
                    cn          : [{cls: ['resonance-desk-meter-fill']}]
                }
            }, {
                module   : Button,
                cls      : ['resonance-audio-btn', 'resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onToggleAudioClick',
                hidden   : me.deskRole !== 'hydrophone',
                iconCls  : 'fa fa-volume-xmark',
                pressed  : false,
                reference: 'desk-audio-btn',
                text     : 'Listen',
                ui       : 'secondary'
            }, {
                module   : AudioSynth,
                flex     : 'none',
                listeners: {audioStateChange: me.onAudioStateChange, scope: me},
                reference: 'desk-audio-synth'
            })
        }

        let controlsRow = isPrimary
            ? [{
                module   : Button,
                cls      : ['resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onSpawnWindowClick',
                iconCls  : 'fa fa-plus',
                reference: 'spawn-slit-btn',
                spawnRole: 'slit',
                text     : 'Slit Barrier',
                ui       : 'secondary'
            }, {
                module   : Button,
                cls      : ['resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onSpawnWindowClick',
                iconCls  : 'fa fa-plus',
                reference: 'spawn-lens-btn',
                spawnRole: 'lens',
                text     : 'Lens',
                ui       : 'secondary'
            }, {
                module   : Button,
                cls      : ['resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onSpawnWindowClick',
                iconCls  : 'fa fa-plus',
                reference: 'spawn-hydrophone-btn',
                spawnRole: 'hydrophone',
                text     : 'Hydrophone',
                ui       : 'secondary'
            }, {
                module   : Button,
                cls      : ['resonance-desk-btn'],
                flex     : 'none',
                handler  : 'up.onClearWaveClick',
                iconCls  : 'fa fa-rotate-left',
                reference: 'desk-clear-btn',
                text     : 'Clear',
                ui       : 'secondary'
            }]
            : [
                ...ROLE_BUTTONS.map(item => ({
                    module   : Button,
                    cls      : ['resonance-desk-btn'],
                    flex     : 'none',
                    handler  : 'up.onRoleSwitchClick',
                    pressed  : item.role === me.deskRole,
                    reference: `role-btn-${item.role}`,
                    roleValue: item.role,
                    text     : item.label,
                    ui       : 'secondary'
                })),
                {
                    module    : Button,
                    angleDelta: -15,
                    cls       : ['resonance-desk-btn', 'resonance-desk-rotate-start'],
                    flex      : 'none',
                    handler   : 'up.onRotateClick',
                    hidden    : me.deskRole !== 'slit' && me.deskRole !== 'lens',
                    reference : 'rotate-ccw-btn',
                    text      : '−15°',
                    ui        : 'secondary'
                },
                {
                    module    : Button,
                    angleDelta: 15,
                    cls       : ['resonance-desk-btn'],
                    flex      : 'none',
                    handler   : 'up.onRotateClick',
                    hidden    : me.deskRole !== 'slit' && me.deskRole !== 'lens',
                    reference : 'rotate-cw-btn',
                    text      : '+15°',
                    ui        : 'secondary'
                }
            ];

        me.items = [{
            module: Container,
            cls   : ['resonance-desk-bar'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : [{
                module: Toolbar,
                cls   : ['resonance-desk-row'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : statusRow
            }, {
                module: Toolbar,
                cls   : ['resonance-desk-row', 'resonance-desk-controls'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : controlsRow
            }, {
                module   : Toolbar,
                cls      : ['resonance-desk-row', 'resonance-desk-offset-row'],
                flex     : 'none',
                hidden   : true,
                layout   : {ntype: 'hbox', align: 'center'},
                reference: 'offset-row',
                items    : [{
                    module: Label,
                    cls   : ['resonance-desk-status'],
                    flex  : 'none',
                    text  : 'Desk pos:'
                }, {
                    module : Button,
                    cls    : ['resonance-desk-btn'],
                    dx     : -40,
                    dy     : 0,
                    handler: 'up.onOffsetNudgeClick',
                    text   : '◀',
                    ui     : 'secondary'
                }, {
                    module : Button,
                    cls    : ['resonance-desk-btn'],
                    dx     : 40,
                    dy     : 0,
                    handler: 'up.onOffsetNudgeClick',
                    text   : '▶',
                    ui     : 'secondary'
                }, {
                    module : Button,
                    cls    : ['resonance-desk-btn'],
                    dx     : 0,
                    dy     : -40,
                    handler: 'up.onOffsetNudgeClick',
                    text   : '▲',
                    ui     : 'secondary'
                }, {
                    module : Button,
                    cls    : ['resonance-desk-btn'],
                    dx     : 0,
                    dy     : 40,
                    handler: 'up.onOffsetNudgeClick',
                    text   : '▼',
                    ui     : 'secondary'
                }]
            }]
        }, {
            module   : DeskCanvas,
            flex     : 1,
            listeners: {
                deskCanvasReady: me.onDeskCanvasReady,
                deskElementMove: me.onDeskElementMove,
                deskImpulse    : me.onDeskImpulse,
                deskRectChange : me.onDeskRectChange,
                scope          : me
            },
            reference: 'desk-canvas'
        }];

        super.onConstructed();
        me.vdom['data-desk-role'] = me.deskRole
    }

    /**
     * @summary Registers this window with `DeskCoordinator` once its `OffscreenCanvas` is live.
     * @param {Object} data
     * @protected
     */
    onDeskCanvasReady({canvasRect, dpr, windowId}) {
        let me     = this,
            canvas = me.getReference('desk-canvas');

        DeskCoordinator.registerWindow({
            canvas,
            canvasRect,
            dpr,
            isPrimary  : me.isPrimary,
            onTelemetry: info => me.onTelemetryUpdate(info),
            role       : me.deskRole,
            windowId   : windowId || me.windowId
        })
    }

    /**
     * @summary Moves this window's local apparatus element inside the shared desktop wave field.
     * @param {Object} data
     * @protected
     */
    onDeskElementMove({localX, localY, windowId}) {
        DeskCoordinator.mutateWindowElement({localX, localY, windowId: windowId || this.windowId})
    }

    /**
     * @summary Stirs a local water ripple impulse into the unified desktop wave field.
     * @param {Object} data
     * @protected
     */
    onDeskImpulse({localX, localY, windowId}) {
        DeskCoordinator.addImpulseAt({localX, localY, windowId: windowId || this.windowId})
    }

    /**
     * @summary Reports live canvas DOM rect updates to `DeskCoordinator`.
     * @param {Object} data
     * @protected
     */
    onDeskRectChange({canvasRect, dpr, windowId}) {
        DeskCoordinator.updateCanvasRect({canvasRect, dpr, windowId: windowId || this.windowId})
    }

    /**
     * @summary Closes all spawned popups and signals the parent `Viewport` to return to Bench mode.
     * @protected
     */
    onExitDeskClick() {
        let me = this;

        DeskCoordinator.closeAllPopups(me.windowId);
        me.fire('exitDesk', {windowId: me.windowId})
    }

    /**
     * @summary Nudges virtual desktop offset when running on a single-origin environment (Wayland / headless).
     * @param {Object} data
     * @protected
     */
    onOffsetNudgeClick({component}) {
        DeskCoordinator.nudgeVirtualOffset({
            dx      : component.dx || 0,
            dy      : component.dy || 0,
            windowId: this.windowId
        })
    }

    /**
     * @summary Switches this popup window's active apparatus role.
     * @param {Object} data
     * @protected
     */
    onRoleSwitchClick({component}) {
        if (component.roleValue) {
            this.deskRole = component.roleValue
        }
    }

    /**
     * @summary Rotates this window's `Slit Barrier` or `Lens` element in 15° steps.
     * @param {Object} data
     * @protected
     */
    onRotateClick({component}) {
        DeskCoordinator.mutateWindowElement({
            angleDelta: component.angleDelta || 0,
            windowId  : this.windowId
        })
    }

    /**
     * @summary Spawns a new OS popup window for the requested apparatus role (`slit`, `lens`, `hydrophone`).
     * @param {Object} data
     * @protected
     */
    onSpawnWindowClick({component}) {
        let me    = this,
            theme = me.up('viewport')?.theme || 'neo-theme-neo-dark';

        DeskCoordinator.openDeskWindow({
            openerWindowId: me.windowId,
            role          : component.spawnRole || 'slit',
            theme
        })
    }

    /**
     * @summary Applies live hydrophone RMS / dB / desktop coordinate telemetry into this window's HUD.
     * @param {Object} info
     * @protected
     */
    onTelemetryUpdate({fps, probe, sameOrigin, stepCount, viewRect, windowCount}) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

        me.lastProbe = probe;

        let status    = me.getReference('desk-status'),
            offsetRow = me.getReference('offset-row'),
            meter     = me.getReference('rms-meter');

        if (offsetRow && !me.isPrimary) {
            offsetRow.hidden = !sameOrigin
        }

        if (me.deskRole === 'hydrophone') {
            let rms   = probe?.rms || 0,
                rmsDb = typeof probe?.rmsDb === 'number' ? probe.rmsDb : -60,
                pct   = Math.max(0, Math.min(100, Math.round(rms * 220)));

            if (status) {
                status.text = `${rmsDb.toFixed(1)} dB · ${rms.toFixed(2)}`
            }

            if (meter?.vdom?.cn?.[0]) {
                meter.vdom['aria-valuenow'] = pct;
                meter.vdom.cn[0].style      = {width: `${pct}%`};
                meter.update()
            }

            me.vdom['data-desk-rms'] = rms.toFixed(4);
            me.syncAudio(rms, probe?.phaseDeg || 0)
        } else if (status) {
            let pos = viewRect ? `(${viewRect.x},${viewRect.y})` : '';
            status.text = me.isPrimary
                ? `${fps} fps · ${windowCount} win · step ${stepCount}`
                : `${pos} · ${windowCount} win`
        }

        if (viewRect) {
            me.vdom['data-desk-rect'] = `${viewRect.x},${viewRect.y},${viewRect.width},${viewRect.height}`;
            me.update()
        }
    }

    /**
     * @summary Toggles live Web Audio hydrophone synthesis in this `Hydrophone` window.
     * @protected
     */
    onToggleAudioClick() {
        this.setAudioEnabled(!this.audioEnabled)
    }

    /**
     * @summary Sets hydrophone audio playback state and updates the `Listen` button presentation.
     * @param {Boolean} enabled
     * @protected
     */
    setAudioEnabled(enabled) {
        let me   = this,
            next = Boolean(enabled),
            btn  = me.getReference('desk-audio-btn');

        me.audioEnabled = next;

        btn?.set({
            iconCls: next ? 'fa fa-volume-high' : 'fa fa-volume-xmark',
            pressed: next,
            text   : next ? 'Listening' : 'Listen'
        });

        me.syncAudio(me.lastProbe?.rms || 0, me.lastProbe?.phaseDeg || 0)
    }

    /**
     * @summary Forwards live hydrophone amplitude to this window's `<wave-audio>` synthesizer.
     * @param {Number} rms
     * @param {Number} phaseDeg
     * @protected
     */
    syncAudio(rms, phaseDeg) {
        let me    = this,
            synth = me.getReference('desk-audio-synth');

        if (!synth || synth.isDestroyed) {
            return
        }

        synth.sync({
            enabled : me.audioEnabled && me.deskRole === 'hydrophone',
            freqHz  : 36,
            phaseDeg: Math.abs(phaseDeg || 0),
            rmsA    : rms,
            rmsB    : rms * 0.75
        })
    }

    /**
     * @summary Synchronizes badge text, active role buttons, rotation buttons, and hydrophone controls.
     * @protected
     */
    syncRoleUi() {
        let me        = this,
            role      = me.deskRole,
            spec      = DeskCoordinator.getRoleSpec(role),
            rotatable = role === 'slit' || role === 'lens',
            isHydro   = role === 'hydrophone',
            badge     = me.getReference('role-badge');

        if (badge) {
            badge.text = spec.badge
        }

        for (let item of ROLE_BUTTONS) {
            let btn = me.getReference(`role-btn-${item.role}`);
            if (btn) {
                btn.pressed = item.role === role
            }
        }

        let ccw = me.getReference('rotate-ccw-btn'),
            cw  = me.getReference('rotate-cw-btn'),
            mtr = me.getReference('rms-meter'),
            aud = me.getReference('desk-audio-btn');

        if (ccw) ccw.hidden = !rotatable;
        if (cw)  cw.hidden  = !rotatable;
        if (mtr) mtr.hidden = !isHydro;
        if (aud) aud.hidden = !isHydro;

        if (!isHydro && me.audioEnabled) {
            me.setAudioEnabled(false)
        }
    }
}

export default Neo.setupClass(DeskWindow);
