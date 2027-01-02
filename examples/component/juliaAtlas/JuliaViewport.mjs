import AtlasCanvas               from './AtlasCanvas.mjs';
import AtlasCoordinator          from './AtlasCoordinator.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import ComplexDynamics           from './ComplexDynamics.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';

const
    DEFAULT_LANDMARK       = ComplexDynamics.getLandmark('rabbit'),
    DEFAULT_CLASSIFICATION = ComplexDynamics.classifyParameter({ci: DEFAULT_LANDMARK.ci, cr: DEFAULT_LANDMARK.cr, maxIter: 180});

/**
 * @summary Companion viewport hosting the detached full-bleed Julia dynamical plane (`J_c`) in Window B.
 *
 * Exposes declarative `[isDescriptor]`/`[mergeFrom]` hooks (`headerConfig_`, `stageConfig_`), maintains its own
 * `Neo.state.Provider` kept in lockstep by {@link Neo.examples.component.juliaAtlas.AtlasCoordinator}, and binds
 * a single `'julia'`-mode {@link Neo.examples.component.juliaAtlas.AtlasCanvas} to `ownerWindowId`'s CanvasWorker
 * session.
 *
 * @class Neo.examples.component.juliaAtlas.JuliaViewport
 * @extends Neo.container.Viewport
 */
class JuliaViewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.JuliaViewport'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.JuliaViewport',
        /**
         * Loads the shared Julia Atlas stylesheet into Window B even though `Viewport` never mounts there.
         * @member {String[]} additionalThemeFiles=['Neo.examples.component.juliaAtlas.Viewport']
         * @protected
         */
        additionalThemeFiles: ['Neo.examples.component.juliaAtlas.Viewport'],
        /**
         * @member {String[]} cls=['neo-julia-atlas-viewport','neo-julia-atlas-companion-viewport']
         * @reactive
         */
        cls: ['neo-julia-atlas-viewport', 'neo-julia-atlas-companion-viewport'],
        /**
         * Optional overrides merged into the compact companion header container.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                cls: ['neo-julia-atlas-header', 'neo-julia-atlas-companion-header']
            }
        },
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Container,
                    [mergeFrom]: 'headerConfig',
                    layout     : 'base',
                    reference  : 'header',
                    tag        : 'header',
                    weight     : 10,

                    items: [{
                        module: Container,
                        cls   : ['neo-julia-atlas-companion-top'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-julia-atlas-title'],
                            tag   : 'h1',
                            text  : 'Julia Plane'
                        }, {
                            module: Component,
                            bind  : {
                                cls : data => [
                                    'neo-julia-atlas-status',
                                    data.connected === true
                                        ? 'is-connected'
                                        : data.connected === false
                                            ? 'is-dust'
                                            : 'is-undetermined'
                                ],
                                text: data => data.classification
                            },
                            reference: 'status-pill',
                            tag      : 'span'
                        }, {
                            module: Container,
                            cls   : ['neo-julia-atlas-companion-actions'],
                            layout: 'base',

                            items: [{
                                module   : Button,
                                handler  : 'up.onResetView',
                                reference: 'reset-view-btn',
                                text     : 'Reset View'
                            }, {
                                module   : Button,
                                cls      : ['neo-julia-atlas-window-action', 'is-detached'],
                                handler  : 'up.onRedock',
                                reference: 'redock-btn',
                                text     : 'Re-dock'
                            }]
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-julia-atlas-companion-bar'],
                        layout: 'base',

                        items: [{
                            module   : Component,
                            bind     : {text: data => `${data.cLabel} · ${data.probeLabel} · ${data.juliaZoomLabel}`},
                            cls      : ['neo-julia-atlas-coords'],
                            reference: 'coords-readout',
                            tag      : 'span'
                        }, {
                            module: Component,
                            cls   : ['neo-julia-atlas-hint'],
                            tag   : 'span',
                            text  : 'Drag: trace z₀'
                        }]
                    }]
                },
                stage: {
                    module     : Container,
                    [mergeFrom]: 'stageConfig',
                    layout     : 'base',
                    reference  : 'stage',
                    tag        : 'main',
                    weight     : 20,

                    items: [{
                        module   : AtlasCanvas,
                        listeners: {
                            canvasReady: 'up.onCanvasReady',
                            interaction: 'up.onInteraction'
                        },
                        mode     : 'julia',
                        reference: 'atlas-canvas'
                    }]
                }
            }
        },
        /**
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Owning Window A id whose mathematical session this detached Julia plane joins.
         * @member {String|null} ownerWindowId_=null
         * @reactive
         */
        ownerWindowId_: null,
        /**
         * Optional overrides merged into the central canvas stage container.
         * @member {Object} stageConfig_
         * @reactive
         */
        stageConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                cls: ['neo-julia-atlas-stage']
            }
        },
        /**
         * Reactive companion telemetry kept in sync by `AtlasCoordinator`.
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                cLabel        : ComplexDynamics.formatComplex({im: DEFAULT_LANDMARK.ci, prefix: 'c', re: DEFAULT_LANDMARK.cr}),
                classification: DEFAULT_CLASSIFICATION.summary,
                connected     : DEFAULT_CLASSIFICATION.connected,
                juliaZoomLabel: 'J 1.0×',
                probeLabel    : 'z₀ = 0.28 + 0.32i · bounded',
                walking       : false
            }
        }
    }

    /**
     * Timestamp of the most recent throttled drag snapshot refresh.
     * @member {Number} lastSyncAt=0
     * @protected
     */
    lastSyncAt = 0

    /**
     * @summary Propagates `ownerWindowId` as the CanvasWorker `sessionId` on the hosted `AtlasCanvas`.
     * @param {String|null} value    New owner window id
     * @param {String|null} oldValue Previous owner window id
     * @protected
     */
    afterSetOwnerWindowId(value, oldValue) {
        let canvas = this.isConstructed && this.down({reference: 'atlas-canvas'});

        if (canvas && value) {
            canvas.sessionId = value
        }
    }

    /**
     * @summary Unregisters this companion window from `AtlasCoordinator` before destruction.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        AtlasCoordinator.unregisterWindow(this.windowId);
        super.destroy(...args)
    }

    /**
     * @summary Completes companion handshake with `AtlasCoordinator` once the detached `AtlasCanvas` mounts.
     * @returns {Promise<void>}
     */
    async onCanvasReady() {
        await AtlasCoordinator.onCompanionCanvasReady(this)
    }

    /**
     * @summary Binds the hosted `AtlasCanvas` to `ownerWindowId`'s session and registers with `AtlasCoordinator`.
     */
    onConstructed() {
        super.onConstructed();

        let me     = this,
            canvas = me.down({reference: 'atlas-canvas'});

        if (canvas && me.ownerWindowId) {
            canvas.sessionId = me.ownerWindowId
        }

        AtlasCoordinator.registerCompanion(me)
    }

    /**
     * @summary Refreshes probe and zoom telemetry after gestures inside the detached Julia canvas.
     * @param {Object} data Interaction payload from `AtlasCanvas`
     */
    onInteraction(data) {
        let me  = this,
            now = Date.now();

        if (data?.type === 'drag' && now - me.lastSyncAt < 90) {
            return
        }

        me.lastSyncAt = now;
        me.refreshSnapshot()
    }

    /**
     * @summary Re-docks the Julia plane back into Window A's split view and closes this popup.
     * @returns {Promise<void>}
     */
    async onRedock() {
        await AtlasCoordinator.redockJulia(this.ownerWindowId)
    }

    /**
     * @summary Resets only this detached Julia plane's zoom and pan extent.
     * @returns {Promise<void>}
     */
    async onResetView() {
        let me     = this,
            canvas = me.down({reference: 'atlas-canvas'});

        await canvas?.resetViews?.({scope: 'surface'});
        await me.refreshSnapshot()
    }

    /**
     * @summary Reads a fresh worker snapshot and propagates probe/zoom updates through `AtlasCoordinator`.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshSnapshot() {
        let me     = this,
            canvas = me.down({reference: 'atlas-canvas'}),
            snap   = await canvas?.getSnapshot?.();

        if (!snap || me.isDestroyed) {
            return
        }

        AtlasCoordinator.syncCompanionSnapshot(me.ownerWindowId, snap)
    }
}

export default Neo.setupClass(JuliaViewport);
