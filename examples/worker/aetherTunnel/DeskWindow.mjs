import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Container       from '../../../src/container/Base.mjs';
import DeskCanvas      from './DeskCanvas.mjs';
import DeskCoordinator from './DeskCoordinator.mjs';
import Label           from '../../../src/component/Label.mjs';
import PolarCanvas     from './PolarCanvas.mjs';
import TelemetryGrid   from './TelemetryGrid.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar         from '../../../src/toolbar/Base.mjs';

/**
 * @summary Slim themed HUD + live CFD slice (or detached Polar & Grid) container for one Aether Tunnel Across-the-Desk OS window.
 *
 * Supports four specialized window roles sharing one App Worker and Canvas Worker:
 * - `intake`: primary opener window hosting live Angle-of-Attack / obstacle / visualization controls and spawn buttons;
 * - `wake`: downstream Wake Chamber showing live shed vortices crossing the desktop gap + wake curl/deficit readout;
 * - `obstacle`: secondary movable Cylinder / Airfoil obstacle injecting downstream interaction into the same field;
 * - `telemetry`: detached Telemetry & Polar window streaming live `Cl`/`Cd`/`L/D` polars and recorded run comparisons.
 *
 * @class Neo.examples.worker.aetherTunnel.DeskWindow
 * @extends Neo.container.Base
 */
class DeskWindow extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.DeskWindow'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.DeskWindow',
        /**
         * @member {String[]} cls=['aether-desk-window']
         * @reactive
         */
        cls: ['aether-desk-window'],
        /**
         * Active role owned by this OS window (`'intake'`, `'wake'`, `'obstacle'`, `'telemetry'`).
         * @member {String} deskRole_='intake'
         * @reactive
         */
        deskRole_: 'intake',
        /**
         * True for the primary opener window hosting spawn controls and the `Bench` exit button.
         * @member {Boolean} isPrimary=false
         */
        isPrimary: false,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @member {Boolean} telemetryRegistered=false
     * @protected
     */
    telemetryRegistered = false

    /**
     * @summary Stamps the active role attribute on the container VDOM when `deskRole` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDeskRole(value, oldValue) {
        this.vdom['data-desk-role'] = value
    }

    /**
     * @summary Registers detached `telemetry` windows once `windowId` is assigned if not yet registered.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        if (value && me.deskRole === 'telemetry' && !me.telemetryRegistered) {
            me.registerTelemetryWindow()
        }
    }

    /**
     * @summary Builds the top control row for primary `intake` windows.
     * @returns {Object[]}
     * @protected
     */
    buildIntakeControlsRow() {
        let s = DeskCoordinator.settings;

        return [{
            module       : Button,
            cls          : ['aether-desk-btn', s.obstacle === 'airfoil' ? 'aether-choice-active' : ''].filter(Boolean),
            flex         : 'none',
            handler      : 'up.onPrimaryObstacleClick',
            obstacleValue: 'airfoil',
            reference    : 'desk-obs-airfoil',
            text         : 'Airfoil'
        }, {
            module       : Button,
            cls          : ['aether-desk-btn', s.obstacle === 'cylinder' ? 'aether-choice-active' : ''].filter(Boolean),
            flex         : 'none',
            handler      : 'up.onPrimaryObstacleClick',
            obstacleValue: 'cylinder',
            reference    : 'desk-obs-cylinder',
            text         : 'Cylinder'
        }, {
            module       : Button,
            cls          : ['aether-desk-btn', s.obstacle === 'venturi' ? 'aether-choice-active' : ''].filter(Boolean),
            flex         : 'none',
            handler      : 'up.onPrimaryObstacleClick',
            obstacleValue: 'venturi',
            reference    : 'desk-obs-venturi',
            text         : 'Venturi'
        }, {
            module    : Button,
            angleDelta: -4,
            cls       : ['aether-desk-btn'],
            flex      : 'none',
            handler   : 'up.onPrimaryAngleStepClick',
            reference : 'desk-aoa-dec',
            text      : '−4°'
        }, {
            module   : Label,
            cls      : ['aether-desk-aoa'],
            flex     : 'none',
            reference: 'desk-aoa-label',
            text     : `${Math.round(s.angle)}°`
        }, {
            module    : Button,
            angleDelta: 4,
            cls       : ['aether-desk-btn'],
            flex      : 'none',
            handler   : 'up.onPrimaryAngleStepClick',
            reference : 'desk-aoa-inc',
            text      : '+4°'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn', s.mode === 'smoke' ? 'aether-choice-active' : ''].filter(Boolean),
            flex     : 'none',
            handler  : 'up.onPrimaryModeClick',
            modeValue: 'smoke',
            reference: 'desk-mode-smoke',
            text     : 'Smoke'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn', s.mode === 'vorticity' ? 'aether-choice-active' : ''].filter(Boolean),
            flex     : 'none',
            handler  : 'up.onPrimaryModeClick',
            modeValue: 'vorticity',
            reference: 'desk-mode-vorticity',
            text     : 'Curl'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn', 'aether-desk-spawn'],
            flex     : 'none',
            handler  : 'up.onSpawnWindowClick',
            reference: 'spawn-wake-btn',
            spawnRole: 'wake',
            text     : '+ Wake'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn', 'aether-desk-spawn'],
            flex     : 'none',
            handler  : 'up.onSpawnWindowClick',
            reference: 'spawn-obstacle-btn',
            spawnRole: 'obstacle',
            text     : '+ Obstacle'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn', 'aether-desk-spawn'],
            flex     : 'none',
            handler  : 'up.onSpawnWindowClick',
            reference: 'spawn-telemetry-btn',
            spawnRole: 'telemetry',
            text     : '+ Telemetry'
        }, {
            module   : Button,
            cls      : ['aether-desk-btn'],
            flex     : 'none',
            handler  : 'up.onResetFlowClick',
            reference: 'desk-reset-btn',
            text     : 'Reset'
        }]
    }

    /**
     * @summary Builds the optional virtual-offset nudge toolbar revealed only on same-origin environments (Wayland / headless).
     * @returns {Object}
     * @protected
     */
    buildOffsetToolbar() {
        return {
            module   : Toolbar,
            cls      : ['aether-desk-row', 'aether-desk-offset-row'],
            flex     : 'none',
            hidden   : true,
            layout   : {ntype: 'hbox', align: 'center'},
            reference: 'offset-row',
            items    : [{
                module: Label,
                cls   : ['aether-desk-status'],
                flex  : 'none',
                text  : 'Desk pos:'
            }, {
                module   : Button,
                cls      : ['aether-desk-btn'],
                dx       : -80,
                dy       : 0,
                handler  : 'up.onOffsetNudgeClick',
                reference: 'nudge-left-btn',
                text     : '◀'
            }, {
                module   : Button,
                cls      : ['aether-desk-btn'],
                dx       : 80,
                dy       : 0,
                handler  : 'up.onOffsetNudgeClick',
                reference: 'nudge-right-btn',
                text     : '▶'
            }, {
                module   : Button,
                cls      : ['aether-desk-btn'],
                dx       : 0,
                dy       : -120,
                handler  : 'up.onOffsetNudgeClick',
                reference: 'nudge-up-btn',
                text     : '▲'
            }, {
                module   : Button,
                cls      : ['aether-desk-btn'],
                dx       : 0,
                dy       : 120,
                handler  : 'up.onOffsetNudgeClick',
                reference: 'nudge-down-btn',
                text     : '▼'
            }]
        }
    }

    /**
     * @summary Unregisters this desk window cleanly from `DeskCoordinator` on destroy.
     * @param {...*} args
     */
    destroy(...args) {
        let me    = this,
            polar = me.deskRole === 'telemetry' ? me.getReference('desk-polar') : null;

        if (polar?.isCanvasReady && polar.renderer) {
            try {
                polar.renderer.clearGraph({canvasId: polar.getCanvasId(), targetWindowId: me.windowId, windowId: me.windowId})
            } catch { /* closing port already disconnected */ }
        }

        DeskCoordinator.unregisterWindow(me.windowId);
        super.destroy(...args)
    }

    /**
     * @summary Formats the compact aerodynamic readout pill string for `intake` and `telemetry` HUDs.
     * @param {Object|null} telemetry
     * @param {Object}      settings
     * @returns {String}
     * @protected
     */
    formatAeroPill(telemetry, settings) {
        let aoa = settings?.obstacle === 'airfoil' ? `AoA ${Math.round(settings.angle)}° · ` : '';

        if (!telemetry) {
            return `${aoa}Sampling solver…`
        }

        if (telemetry.available === false || !Number.isFinite(telemetry.cl) || !Number.isFinite(telemetry.cd)) {
            return telemetry.unavailableReason || 'Telemetry unavailable'
        }

        let stall = telemetry.stall ? 'STALL · ' : '';

        return `${stall}${aoa}Cl ${telemetry.cl.toFixed(2)} · Cd ${telemetry.cd.toFixed(2)} · L/D ${telemetry.ldRatio.toFixed(1)}`
    }

    /**
     * @summary Builds the role-specific slim HUD bar and body (`DeskCanvas` or detached `PolarCanvas` + `TelemetryGrid`).
     */
    onConstructed() {
        let me        = this,
            role      = me.deskRole,
            isPrimary = me.isPrimary,
            spec      = DeskCoordinator.getRoleSpec(role),
            statusRow = [{
                module   : Label,
                cls      : ['aether-desk-badge'],
                flex     : 'none',
                reference: 'role-badge',
                text     : spec.badge
            }];

        if (role === 'intake') {
            statusRow.push({
                module   : Component,
                cls      : ['aether-aero-pill', 'aether-desk-pill'],
                flex     : 'none',
                reference: 'desk-aero-pill',
                text     : 'Sampling solver…'
            }, {
                module   : Label,
                cls      : ['aether-desk-status'],
                flex     : 1,
                reference: 'desk-status',
                text     : 'Starting unified CFD…'
            }, {
                module   : ThemeSwitcher,
                cls      : ['aether-desk-theme-btn'],
                flex     : 'none',
                reference: 'desk-theme-btn',
                showText : false
            }, {
                module   : Button,
                cls      : ['aether-desk-btn'],
                flex     : 'none',
                handler  : 'up.onExitDeskClick',
                reference: 'exit-desk-btn',
                text     : 'Bench'
            })
        } else if (role === 'wake') {
            statusRow.push({
                module   : Component,
                cls      : ['aether-wake-pill'],
                flex     : 'none',
                reference: 'wake-regime-pill',
                text     : 'Sampling wake…'
            }, {
                module   : Label,
                cls      : ['aether-desk-status'],
                flex     : 1,
                reference: 'desk-status',
                text     : 'Curl — · Deficit — · Flow —'
            })
        } else if (role === 'obstacle') {
            statusRow.push({
                module    : Button,
                cls       : ['aether-desk-btn', 'aether-choice-active'],
                flex      : 'none',
                handler   : 'up.onSecondaryShapeClick',
                reference : 'sec-shape-cylinder',
                shapeValue: 'cylinder',
                text      : 'Cylinder'
            }, {
                module    : Button,
                cls       : ['aether-desk-btn'],
                flex      : 'none',
                handler   : 'up.onSecondaryShapeClick',
                reference : 'sec-shape-airfoil',
                shapeValue: 'airfoil',
                text      : 'Airfoil'
            }, {
                module    : Button,
                angleDelta: -8,
                cls       : ['aether-desk-btn'],
                flex      : 'none',
                handler   : 'up.onSecondaryTiltClick',
                hidden    : true,
                reference : 'sec-tilt-dec',
                text      : '−8°'
            }, {
                module    : Button,
                angleDelta: 8,
                cls       : ['aether-desk-btn'],
                flex      : 'none',
                handler   : 'up.onSecondaryTiltClick',
                hidden    : true,
                reference : 'sec-tilt-inc',
                text      : '+8°'
            }, {
                module   : Label,
                cls      : ['aether-desk-status'],
                flex     : 1,
                reference: 'desk-status',
                text     : 'Syncing obstacle…'
            })
        } else {
            statusRow.push({
                module   : Component,
                cls      : ['aether-aero-pill', 'aether-desk-pill'],
                flex     : 'none',
                reference: 'desk-aero-pill',
                text     : 'Waiting for Intake…'
            }, {
                module   : Button,
                cls      : ['aether-desk-btn', 'aether-action-primary'],
                disabled : true,
                flex     : 'none',
                handler  : 'up.onRecordRunClick',
                reference: 'desk-record-btn',
                text     : 'Record Run'
            }, {
                module   : Label,
                cls      : ['aether-desk-status'],
                flex     : 1,
                reference: 'desk-status',
                text     : 'Live polar feed'
            })
        }

        let barRows = [{
            module: Toolbar,
            cls   : ['aether-desk-row'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : statusRow
        }];

        if (isPrimary && role === 'intake') {
            barRows.push({
                module: Toolbar,
                cls   : ['aether-desk-row', 'aether-desk-controls'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : me.buildIntakeControlsRow()
            })
        } else if (spec.hasCanvas) {
            barRows.push(me.buildOffsetToolbar())
        }

        let bodyItem = spec.hasCanvas
            ? {
                module   : DeskCanvas,
                flex     : 1,
                listeners: {
                    deskCanvasReady: me.onDeskCanvasReady,
                    deskRectChange : me.onDeskRectChange,
                    deskStir       : me.onDeskStir,
                    scope          : me
                },
                reference: 'desk-canvas'
            }
            : {
                module   : Container,
                cls      : ['aether-desk-telemetry-body'],
                flex     : 1,
                layout   : {ntype: 'vbox', align: 'stretch'},
                reference: 'desk-telemetry-body',
                items    : [{
                    module   : PolarCanvas,
                    cls      : ['aether-desk-polar', 'aether-polar-canvas'],
                    flex     : 1,
                    reference: 'desk-polar'
                }, {
                    module   : TelemetryGrid,
                    cls      : ['aether-desk-grid', 'aether-telemetry-grid'],
                    flex     : 1,
                    listeners: {runSelect: 'up.onTelemetryRunSelect'},
                    reference: 'desk-telemetry-grid'
                }]
            };

        me.items = [{
            module: Container,
            cls   : ['aether-desk-bar'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : barRows
        }, bodyItem];

        super.onConstructed();
        me.vdom['data-desk-role'] = role;

        if (role === 'telemetry' && me.windowId) {
            me.registerTelemetryWindow()
        }
    }

    /**
     * @summary Registers a CFD window with `DeskCoordinator` once its `OffscreenCanvas` is ready.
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
     * @summary Reports live canvas DOM rect updates to `DeskCoordinator`.
     * @param {Object} data
     * @protected
     */
    onDeskRectChange({canvasRect, dpr, windowId}) {
        DeskCoordinator.updateCanvasRect({canvasRect, dpr, windowId: windowId || this.windowId})
    }

    /**
     * @summary Forwards pointer airflow stirring into the unified CFD field.
     * @param {Object} data
     * @protected
     */
    onDeskStir({dx, dy, localX, localY, windowId}) {
        DeskCoordinator.addStirAt({dx, dy, localX, localY, windowId: windowId || this.windowId})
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
     * @summary Tilts Window 1's Angle of Attack live across both the downstream Wake Chamber and detached Telemetry window.
     * @param {Object} data
     * @protected
     */
    onPrimaryAngleStepClick({component}) {
        let me    = this,
            cur   = DeskCoordinator.settings.angle ?? 4,
            next  = Math.max(-15, Math.min(28, Math.round(cur + (component.angleDelta || 0)))),
            label = me.getReference('desk-aoa-label');

        if (label) {
            label.text = `${next}°`
        }

        DeskCoordinator.updateSettings({angle: next})
    }

    /**
     * @summary Switches visualization mode (`'smoke'` | `'vorticity'`) across all desk windows.
     * @param {Object} data
     * @protected
     */
    onPrimaryModeClick({component}) {
        let me   = this,
            mode = component.modeValue;

        if (!mode) {
            return
        }

        me.getReference('desk-mode-smoke')?.toggleCls('aether-choice-active', mode === 'smoke');
        me.getReference('desk-mode-vorticity')?.toggleCls('aether-choice-active', mode === 'vorticity');
        DeskCoordinator.updateSettings({mode})
    }

    /**
     * @summary Switches Window 1's primary obstacle (`'airfoil'` | `'cylinder'`) live across the desk.
     * @param {Object} data
     * @protected
     */
    onPrimaryObstacleClick({component}) {
        let me       = this,
            obstacle = component.obstacleValue;

        if (!obstacle) {
            return
        }

        me.syncIntakeControls({...DeskCoordinator.settings, obstacle});
        DeskCoordinator.updateSettings({obstacle})
    }

    /**
     * @summary Records the current solver-backed aerodynamic observation from the detached Telemetry window.
     * @protected
     */
    onRecordRunClick() {
        DeskCoordinator.recordCurrentRun()
    }

    /**
     * @summary Resets fluid velocity and smoke across all desk windows.
     * @protected
     */
    onResetFlowClick() {
        DeskCoordinator.resetFlow()
    }

    /**
     * @summary Appends a newly recorded snapshot into the detached Telemetry window's comparison grid.
     * @param {Object} snapshot
     * @protected
     */
    onRunRecorded(snapshot) {
        let grid = this.getReference('desk-telemetry-grid');

        if (grid?.store && !grid.isDestroyed) {
            grid.store.recordSnapshot(snapshot)
        }
    }

    /**
     * @summary Toggles the secondary obstacle window's shape (`'cylinder'` | `'airfoil'`).
     * @param {Object} data
     * @protected
     */
    onSecondaryShapeClick({component}) {
        let me    = this,
            shape = component.shapeValue;

        if (!shape) {
            return
        }

        me.getReference('sec-shape-cylinder')?.toggleCls('aether-choice-active', shape === 'cylinder');
        me.getReference('sec-shape-airfoil')?.toggleCls('aether-choice-active', shape === 'airfoil');

        let dec = me.getReference('sec-tilt-dec'),
            inc = me.getReference('sec-tilt-inc');

        if (dec) dec.hidden = shape !== 'airfoil';
        if (inc) inc.hidden = shape !== 'airfoil';

        DeskCoordinator.mutateSecondaryObstacle({shape, windowId: me.windowId})
    }

    /**
     * @summary Tilts a secondary Airfoil obstacle window by `±8°`.
     * @param {Object} data
     * @protected
     */
    onSecondaryTiltClick({component}) {
        DeskCoordinator.mutateSecondaryObstacle({
            angleDelta: component.angleDelta || 0,
            windowId  : this.windowId
        })
    }

    /**
     * @summary Spawns a new OS popup window for the requested role (`'wake'`, `'obstacle'`, `'telemetry'`).
     * @param {Object} data
     * @protected
     */
    onSpawnWindowClick({component}) {
        let me    = this,
            theme = me.up('viewport')?.theme || 'neo-theme-neo-dark';

        DeskCoordinator.openDeskWindow({
            openerWindowId: me.windowId,
            role          : component.spawnRole || 'wake',
            theme
        })
    }

    /**
     * @summary Restores aerodynamic settings onto the shared desk when a row is selected in the detached Telemetry grid.
     * @param {Object} data
     * @protected
     */
    onTelemetryRunSelect({record}) {
        if (!record) {
            return
        }

        DeskCoordinator.updateSettings({
            angle    : record.angle,
            mode     : record.mode,
            obstacle : record.obstacle,
            profile  : record.profile,
            viscosity: record.viscosity,
            vorticity: record.vorticity,
            wind     : record.wind
        })
    }

    /**
     * @summary Applies live unified aerodynamic & per-window wake telemetry updates into this window's HUD and plots.
     * @param {Object} info
     * @protected
     */
    onTelemetryUpdate({fallback, fps, primaryTelemetry, sameOrigin, settings, settingsRevision, steps, viewRect, wakeMetrics, windowCount}) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

        let status    = me.getReference('desk-status'),
            offsetRow = me.getReference('offset-row');

        if (offsetRow && !me.isPrimary) {
            offsetRow.hidden = !sameOrigin
        }

        if (me.deskRole === 'intake') {
            let pill = me.getReference('desk-aero-pill');

            if (settings) {
                me.syncIntakeControls(settings)
            }

            if (pill) {
                pill.toggleCls('aether-aero-stall', Boolean(primaryTelemetry?.stall));
                pill.text = me.formatAeroPill(primaryTelemetry, settings)
            }

            if (status) {
                status.text = `${fps > 0 ? `${fps} fps` : '— fps'} · ${windowCount}w`
            }
        } else if (me.deskRole === 'wake') {
            let regimePill = me.getReference('wake-regime-pill');

            if (wakeMetrics) {
                if (regimePill) {
                    regimePill.toggleCls('aether-wake-vortex', wakeMetrics.regime === 'Vortex Wake');
                    regimePill.toggleCls('aether-wake-slip',   wakeMetrics.regime === 'Turbulent Slipstream');
                    regimePill.toggleCls('aether-wake-calm',   wakeMetrics.regime === 'Calm Laminar');
                    regimePill.text = wakeMetrics.regime
                }

                if (status) {
                    let deficitPct = Math.round((wakeMetrics.velocityDeficit || 0) * 100);
                    status.text = `Curl ${wakeMetrics.peakCurl.toFixed(2)} · Def ${deficitPct}%`
                }

                me.vdom['data-wake-regime']  = wakeMetrics.regime;
                me.vdom['data-wake-curl']    = wakeMetrics.peakCurl.toFixed(3);
                me.vdom['data-wake-deficit'] = wakeMetrics.velocityDeficit.toFixed(2);
                me.vdom['data-wake-in']      = String(Boolean(wakeMetrics.inWake))
            }
        } else if (me.deskRole === 'obstacle') {
            if (status) {
                status.text = wakeMetrics
                    ? `Curl ${wakeMetrics.peakCurl.toFixed(2)} · ${windowCount}w`
                    : `${windowCount}w active`
            }
        } else if (me.deskRole === 'telemetry') {
            let pill      = me.getReference('desk-aero-pill'),
                recordBtn = me.getReference('desk-record-btn'),
                polar     = me.getReference('desk-polar'),
                ready     = Boolean(primaryTelemetry?.available && primaryTelemetry.settingsRevision === settingsRevision);

            if (pill) {
                pill.toggleCls('aether-aero-stall', Boolean(primaryTelemetry?.stall));
                pill.text = me.formatAeroPill(primaryTelemetry, settings)
            }

            if (recordBtn && !recordBtn.isDestroyed) {
                recordBtn.disabled = !ready
            }

            if (status && settings) {
                status.text = `Re ${Math.round((primaryTelemetry?.reynolds || 0) / 1000)}k · ${windowCount}w`
            }

            if (primaryTelemetry && polar && !polar.isDestroyed) {
                polar.pushSnapshot(primaryTelemetry)
            }

            me.vdom['data-telemetry-rev'] = String(settingsRevision);

            if (settings) {
                me.vdom['data-telemetry-angle'] = String(Math.round(settings.angle))
            }

            if (primaryTelemetry?.available) {
                me.vdom['data-telemetry-cl'] = primaryTelemetry.cl.toFixed(3);
                me.vdom['data-telemetry-cd'] = primaryTelemetry.cd.toFixed(3)
            }
        }

        if (viewRect) {
            me.vdom['data-desk-rect'] = `${viewRect.x},${viewRect.y},${viewRect.width},${viewRect.height}`
        }

        me.update()
    }

    /**
     * @summary Registers a detached `telemetry` popup window with `DeskCoordinator` and hydrates prior recorded runs.
     * @protected
     */
    registerTelemetryWindow() {
        let me    = this,
            grid  = me.getReference('desk-telemetry-grid'),
            polar = me.getReference('desk-polar');

        me.telemetryRegistered = true;

        if (grid?.store && DeskCoordinator.recordedRuns.length) {
            for (let run of DeskCoordinator.recordedRuns) {
                grid.store.recordSnapshot(run)
            }
        }

        DeskCoordinator.registerWindow({
            canvas       : null,
            isPrimary    : false,
            onRunRecorded: snap => me.onRunRecorded(snap),
            onTelemetry  : info => me.onTelemetryUpdate(info),
            polarCanvas  : polar,
            role         : 'telemetry',
            windowId     : me.windowId
        })
    }

    /**
     * @summary Synchronizes primary intake obstacle, mode, and AoA HUD controls with live `DeskCoordinator` settings.
     * @param {Object} settings
     * @protected
     */
    syncIntakeControls(settings) {
        let me       = this,
            aoaLabel = me.getReference('desk-aoa-label');

        if (aoaLabel && typeof settings.angle === 'number') {
            aoaLabel.text = `${Math.round(settings.angle)}°`
        }

        me.getReference('desk-obs-airfoil')?.toggleCls('aether-choice-active',  settings.obstacle === 'airfoil');
        me.getReference('desk-obs-cylinder')?.toggleCls('aether-choice-active', settings.obstacle === 'cylinder');
        me.getReference('desk-obs-venturi')?.toggleCls('aether-choice-active',  settings.obstacle === 'venturi');
        me.getReference('desk-mode-smoke')?.toggleCls('aether-choice-active',     settings.mode === 'smoke');
        me.getReference('desk-mode-vorticity')?.toggleCls('aether-choice-active', settings.mode === 'vorticity')
    }
}

export default Neo.setupClass(DeskWindow);
