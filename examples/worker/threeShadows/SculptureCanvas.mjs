import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary Carries the App Worker's current carving and camera to its Canvas Worker, including on late attachment.
 * @class Neo.examples.worker.threeShadows.SculptureCanvas
 * @extends Neo.app.SharedCanvas
 */
class SculptureCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.SculptureCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.SculptureCanvas',
        /**
         * Active projection, in front, right, top order.
         * @member {Number} axis_=0
         * @reactive
         */
        axis_: 0,
        /**
         * Continuous yaw and pitch of the optical bench.
         * @member {Object|null} huntPose_=null
         * @reactive
         */
        huntPose_: null,
        /**
         * The edition's twenty-one row masks.
         * @member {Array|null} masks_=null
         * @reactive
         */
        masks_: null,
        /**
         * Orthographic camera preset or the studio view.
         * @member {String} pose_='orbit'
         * @reactive
         */
        pose_: 'orbit',
        /**
         * @member {String} rendererClassName='Neo.examples.worker.threeShadows.Renderer'
         */
        rendererClassName: 'Neo.examples.worker.threeShadows.Renderer',
        /**
         * @member {String} rendererImportPath='examples/worker/threeShadows/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/worker/threeShadows/canvas/Renderer.mjs',
        /**
         * Projection inks, receiver paper and theme motion duration.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: ['--ts-ink', '--ts-plate', '--ts-target', '--ts-spill'],
            values: ['--neo-duration-base']
        }
    }

    /**
     * @summary Wires motion-preference and pan gesture listeners on the sculpture canvas.
     * @param {Object} config Host configuration and canvas event listeners.
     */
    construct(config) {
        let me  = this,
            pan = {fn: me.onPan, local: true, bubble: false};

        super.construct(config);
        Neo.currentWorker.on('neoConfigChange', me.onMotionChange, me);
        me.addDomListeners({
            'pan:start' : {...pan},
            'pan:move'  : {...pan},
            'pan:end'   : {...pan},
            'pan:cancel': {...pan},
            scope       : me
        })
    }

    /**
     * @summary Releases the worker preference listener.
     * @param {...*} args
     */
    destroy(...args) {
        Neo.currentWorker.un('neoConfigChange', this.onMotionChange, this);
        super.destroy(...args)
    }

    /**
     * @summary Selects the corresponding elevation and repaints a direct axis edit.
     * @param {Number} value Index of the new light.
     */
    afterSetAxis(value) {
        let me   = this,
            pose = ['front', 'right', 'top'][value];

        if (!me.masks && !me.isCanvasReady) {
            return
        }
        if (me.pose !== pose) {
            me.pose = pose
        } else {
            me.paintPose();
            me.fire('sightChange')
        }
    }

    /**
     * @summary Hands a player turn to the renderer or restores the studio's camera.
     */
    afterSetHuntPose() {
        this.paintPose(true)
    }

    /**
     * @summary Restores the latest pose and masks to a newly mounted drawing surface.
     * @param {Boolean} value    Whether the current render surface is attached.
     * @param {Boolean} oldValue Previous attachment state.
     */
    afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        super.afterSetIsCanvasReady(value, oldValue);
        me.generation = (me.generation || 0) + 1;
        if (value) {
            me.paintMasks();
            me.paintPose(true)
        }
    }

    /**
     * @summary Repaints a revised edition.
     */
    afterSetMasks() {
        this.paintMasks()
    }

    /**
     * @summary Projects the camera config and notifies the controls that display it.
     */
    afterSetPose() {
        let me    = this,
            index = ['front', 'right', 'top'].indexOf(me.pose);

        if (index >= 0 && me.axis !== index) {
            me.axis = index;
            return
        }
        me.paintPose();
        if (me.masks) {
            me.fire('sightChange')
        }
    }

    /**
     * @summary Keeps live writes inside the three available projection axes.
     * @param {Number} value Requested axis.
     * @param {Number} oldValue Previous axis.
     * @returns {Number} Admitted axis.
     */
    beforeSetAxis(value, oldValue) {
        return Number.isInteger(value) && value >= 0 && value <= 2 ? value : oldValue ?? 0
    }

    /**
     * @summary Resolves one palette for the worker receiver and the optical proof.
     * @param {Object} resolved Computed CSS colors and the raw duration on this canvas.
     * @returns {Object|null} Projection colors and camera duration in milliseconds.
     */
    buildThemePalette({colors, values}) {
        let duration = values['--neo-duration-base'] || '0ms',
            palette  = {
                duration: (parseFloat(duration) || 0) * (duration.trim().endsWith('ms') ? 1 : 1000),
                ink     : colors['--ts-ink'],
                paper   : colors['--ts-plate'],
                spill   : colors['--ts-spill'],
                target  : colors['--ts-target']
            };

        if (!palette.ink || !palette.paper) {
            return null
        }
        this.fire('paletteChange', {palette});
        return palette
    }

    /**
     * @summary Returns the worker-made print for the edition that was active on click.
     * @param {Array} masks Current stencils to freeze for the print.
     * @returns {Promise<Uint8Array>}
     */
    createStudy(masks) {
        let me = this;

        return me.renderer.createStudy({canvasId: me.getCanvasId(), windowId: me.windowId, masks: masks.map(rows => rows.slice())})
    }

    /**
     * @summary Re-reads the element's motion role when the visitor changes the system preference.
     * @param {Object} config Changed worker configuration.
     */
    onMotionChange(config) {
        if ('prefersReducedMotion' in config) {
            this.readThemeVariables()
        }
    }

    /**
     * @summary A free drag takes the camera out of its numbered elevation and interrupts a running tour.
     * @param {Object} event Gesture identity, phase and cumulative pixel displacement.
     */
    onPan({deltaX, deltaY, gestureId, phase}) {
        let me = this;

        if (!me.isCanvasReady) {
            return
        }
        if (phase === 'start') {
            me.drag = {gestureId, x: 0, y: 0};
            if (!me.huntPose) {
                me.fire('orbitDrag')
            }
        }
        if (me.drag?.gestureId !== gestureId) {
            return
        }
        if (phase !== 'cancel') {
            let motion = {
                canvasId: me.getCanvasId(),
                dx      : deltaX - me.drag.x,
                dy      : deltaY - me.drag.y,
                windowId: me.windowId
            };

            if (me.huntPose) {
                me.fire('huntTurn', motion)
            } else {
                me.renderer.orbitBy(motion)
            }
            me.drag.x = deltaX;
            me.drag.y = deltaY
        }
        if (phase === 'end' || phase === 'cancel') {
            me.drag = null
        }
    }

    /**
     * @summary Submits the latest committed masks when a renderer is attached.
     */
    async paintMasks() {
        let me = this,
            generation,
            painted;

        if (!me.isCanvasReady || !me.masks) {
            return
        }
        generation = (me.generation || 0) + 1;
        me.set({
            drawn: false,
            generation
        });
        painted = await me.renderer.setMasks({canvasId: me.getCanvasId(), masks: me.masks, windowId: me.windowId});
        if (!me.isDestroyed && me.isCanvasReady && me.generation === generation) {
            me.drawn = painted
        }
    }

    /**
     * @summary Replays the chosen camera on the current render surface.
     * @param {Boolean} [immediate=false] Snap when attaching or leaving a hunt.
     */
    paintPose(immediate=false) {
        let me = this,
            route;

        if (!me.isCanvasReady) {
            return
        }
        route = {canvasId: me.getCanvasId(), windowId: me.windowId};
        if (me.huntPose) {
            me.renderer.setHuntPose({...route, ...me.huntPose})
        } else {
            me.renderer.setPose({...route, pose: me.pose, axis: me.axis, immediate})
        }
    }
}

export default Neo.setupClass(SculptureCanvas);
