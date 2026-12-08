import Base             from '../../../../src/canvas/Base.mjs';
import {carve, surface} from '../sculpture.mjs';
import {paintStudio}    from './studio.mjs';
import {studySheet}     from './studySheet.mjs';

const poses = {orbit: [0.66, 0.42], front: [0, 0], right: [Math.PI / 2, 0], top: [0, Math.PI / 2]};

/**
 * @summary An orthographic turntable drawn in the Canvas Worker. Visible exterior quads are depth sorted;
 * the floor shadow is a directional projection of those same quads. A stationary exhibit consumes no frame loop.
 * @class Neo.examples.worker.threeShadows.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.Renderer'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.Renderer',
        /**
         * Canvas lifecycle, reconstruction and camera operations callable from the App Worker.
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'createStudy',
                'initGraph',
                'orbitBy',
                'pause',
                'resume',
                'setHuntPose',
                'setMasks',
                'setPalette',
                'setPose',
                'setTheme',
                'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @member {Number} axis=0
     * @protected
     */
    axis = 0
    /**
     * @member {Object[]} faces=[]
     * @protected
     */
    faces = []
    /**
     * @member {Number} pitch=poses.orbit[1]
     * @protected
     */
    pitch = poses.orbit[1]
    /**
     * @member {Number} yaw=poses.orbit[0]
     * @protected
     */
    yaw = poses.orbit[0]

    /**
     * @summary Cancels the short camera animation before releasing the owning surface.
     * @param {Object} data Owning canvas and window identifiers.
     */
    clearGraph(data) {
        let me = this;

        if (data?.canvasId && me.canvasId && data.canvasId !== me.canvasId) {
            return
        }
        if (data?.windowId && me.windowId && data.windowId !== me.windowId) {
            return
        }
        if (me.animationId) {
            if (typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(me.animationId)
            } else {
                clearTimeout(me.animationId)
            }
        }
        super.clearGraph(data);
        me.set({
            axis       : 0,
            faces      : [],
            motion     : null,
            pitch      : poses.orbit[1],
            projections: null,
            yaw        : poses.orbit[0]
        })
    }

    /**
     * @summary Returns a print of the edition clicked by the visitor, independent of subsequent camera or stencil edits.
     * @param {Object} data Stencils frozen at the time of download.
     * @returns {Promise<ArrayBuffer>}
     */
    async createStudy({masks}) {
        return studySheet(masks)
    }

    /**
     * @summary A drag leaves the sight line and orbits the solid.
     * @param {Object} data Horizontal and vertical drag distances in CSS pixels.
     */
    orbitBy({dx, dy}) {
        let me = this;

        me.set({
            motion: null,
            pitch : Math.max(0, Math.min(Math.PI / 2, me.pitch + dy * 0.009)),
            yaw   : me.yaw - dx * 0.009
        });
        me.render()
    }

    /**
     * @summary Draws one still or advances the active view change.
     */
    render() {
        let me = this;

        if (!me.canRender || !me.canvasSize) {
            return
        }
        if (me.motion) {
            let m    = me.motion,
                t    = Math.min(1, (performance.now() - m.start) / (me.getColors()?.duration || 1)),
                ease = t * t * (3 - 2 * t);

            me.yaw   = m.yaw + m.dyaw * ease;
            me.pitch = m.pitch + m.dpitch * ease;
            if (t === 1) {
                me.motion = null
            }
        }

        paintStudio(me.context, {
            ...me.canvasSize,
            axis       : me.axis,
            faces      : me.faces,
            palette    : me.getColors(),
            projections: me.hunting ? null : me.projections,
            pitch      : me.pitch,
            theme      : me.theme,
            yaw        : me.yaw
        });
        if (me.motion && !me.animationId) {
            let frame = () => {
                me.animationId = null;
                me.render()
            };

            me.animationId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(frame) : setTimeout(frame, 16)
        }
    }

    /**
     * @summary Uses the player's continuous orientation, shared with the geometry-based overlap measurement.
     * @param {Object} data Optical-bench yaw and pitch in radians.
     */
    setHuntPose({pitch, yaw}) {
        let me = this;

        me.set({
            hunting: true,
            motion : null,
            pitch,
            yaw
        });
        me.render()
    }

    /**
     * @summary Rebuilds the worker surface from a portable mask set.
     * @param {Object} data New stencils and the receiving canvas identifier.
     * @returns {Promise<Boolean>}
     */
    async setMasks({canvasId, masks}) {
        let me    = this,
            model = carve(masks);

        me.set({
            faces      : surface(model.cells),
            projections: model.projections
        });
        await me.waitFor(() => me.context && me.canvasSize?.width > 0, {attempts: 120});
        if (canvasId !== me.canvasId || !me.canRender) {
            return false
        }
        me.render();
        return true
    }

    /**
     * @summary Sights the camera along a projection or returns it to the free studio angle.
     * @param {Object} data Camera preset, receiver axis and optional immediate snap.
     */
    setPose({axis, immediate, pose}) {
        let me     = this,
            target = poses[pose];

        if (!target) {
            return
        }

        let delta = Math.atan2(Math.sin(target[0] - me.yaw), Math.cos(target[0] - me.yaw));

        if (immediate || !me.getColors()?.duration) {
            me.set({
                axis,
                hunting: false,
                motion : null,
                pitch  : target[1],
                yaw    : target[0]
            })
        } else {
            me.set({
                axis,
                hunting: false,
                motion : {
                    start : performance.now(),
                    yaw   : me.yaw,
                    pitch : me.pitch,
                    dyaw  : delta,
                    dpitch: target[1] - me.pitch
                }
            })
        }
        me.render()
    }

    /**
     * @summary Repaints on theme changes even when the studio is idle.
     */
    updateResources() {
        this.render()
    }

    /**
     * @summary Keeps the projected coordinates in CSS pixels and the actual image sharp on high-density screens.
     * @param {Object} size Drawing dimensions and the device pixel ratio.
     */
    updateSize(size) {
        let me = this;

        me.canvasSize = size;
        if (me.context) {
            let ratio = Math.min(2, size.devicePixelRatio || 1);

            me.context.canvas.width  = Math.max(1, Math.round(size.width * ratio));
            me.context.canvas.height = Math.max(1, Math.round(size.height * ratio));
            me.render()
        }
    }
}

export default Neo.setupClass(Renderer);
