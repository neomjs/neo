import Base             from '../../../../src/canvas/Base.mjs'
import {carve, surface} from '../sculpture.mjs'
import {paintStudio}    from './studio.mjs'
import {studySheet}     from './studySheet.mjs'

const poses = {orbit: [0.66, 0.42], front: [0, 0], right: [Math.PI / 2, 0], top: [0, Math.PI / 2]}

/**
 * @class Neo.examples.worker.threeShadows.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 * @summary An orthographic turntable drawn in the Canvas Worker. Visible exterior quads are depth sorted;
 * the floor shadow is a directional projection of those same quads. A stationary exhibit consumes no frame loop.
 */
class Renderer extends Base {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.Renderer' */
        className: 'Neo.examples.worker.threeShadows.Renderer',
        /** @member {Object} remote Canvas lifecycle, reconstruction and camera operations callable from the App Worker. */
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
        /** @member {Boolean} singleton=true */
        singleton: true
    }

    axis = 0
    faces = []
    pitch = poses.orbit[1]
    yaw = poses.orbit[0]

    /** @summary Cancels the short camera animation before releasing the owning surface. */
    clearGraph(data) {
        if (data?.canvasId && this.canvasId && data.canvasId !== this.canvasId) return
        if (data?.windowId && this.windowId && data.windowId !== this.windowId) return
        if (this.animationId) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.animationId)
            else clearTimeout(this.animationId)
        }
        super.clearGraph(data)
        this.motion = null
        this.faces = []
        this.projections = null
        this.axis = 0
        this.yaw = poses.orbit[0]
        this.pitch = poses.orbit[1]
    }

    /** @summary Returns a print of the edition clicked by the visitor, independent of subsequent camera or stencil edits. */
    async createStudy({masks}) {
        return studySheet(masks)
    }

    /** @summary Draws one still or advances the active view change. */
    render() {
        const me = this
        if (!me.canRender || !me.canvasSize) return
        if (me.motion) {
            const m  = me.motion,
                t    = Math.min(1, (performance.now() - m.start) / 480),
                ease = t * t * (3 - 2 * t)
            me.yaw = m.yaw + m.dyaw * ease
            me.pitch = m.pitch + m.dpitch * ease
            if (t === 1) me.motion = null
        }

        paintStudio(me.context, {
            ...me.canvasSize,
            axis       : me.axis,
            faces      : me.faces,
            projections: me.hunting ? null : me.projections,
            pitch      : me.pitch,
            theme      : me.theme,
            yaw        : me.yaw
        })
        if (me.motion && !me.animationId) {
            const frame = () => {
                me.animationId = null
                me.render()
            }
            me.animationId =
                typeof requestAnimationFrame === 'function' ? requestAnimationFrame(frame) : setTimeout(frame, 16)
        }
    }

    /** @summary Rebuilds the worker surface from a portable mask set. */
    async setMasks({masks, canvasId}) {
        const model = carve(masks)
        this.faces = surface(model.cells)
        this.projections = model.projections
        await this.waitFor(() => this.context && this.canvasSize?.width > 0, {attempts: 120})
        if (canvasId !== this.canvasId || !this.canRender) return false
        this.render()
        return true
    }

    /** @summary Sights the camera along a projection or returns it to the free studio angle. */
    setPose({pose, axis, immediate}) {
        const target = poses[pose]
        if (!target) return
        this.hunting = false
        this.axis = axis
        const delta = Math.atan2(Math.sin(target[0] - this.yaw), Math.cos(target[0] - this.yaw))
        if (immediate) {
            ;[this.yaw, this.pitch] = target
            this.motion = null
        } else {
            this.motion = {
                start : performance.now(),
                yaw   : this.yaw,
                pitch : this.pitch,
                dyaw  : delta,
                dpitch: target[1] - this.pitch
            }
        }
        this.render()
    }

    /** @summary Uses the player's continuous orientation, shared with the geometry-based overlap measurement. */
    setHuntPose({yaw, pitch}) {
        this.hunting = true
        this.motion = null
        this.yaw = yaw
        this.pitch = pitch
        this.render()
    }

    /** @summary A drag leaves the sight line and orbits the solid. */
    orbitBy({dx, dy}) {
        this.motion = null
        this.yaw -= dx * 0.009
        this.pitch = Math.max(0, Math.min(Math.PI / 2, this.pitch + dy * 0.009))
        this.render()
    }

    /** @summary Repaints on theme changes even when the studio is idle. */
    updateResources() {
        this.render()
    }

    /** @summary Keeps the projected coordinates in CSS pixels and the actual image sharp on high-density screens. */
    updateSize(size) {
        this.canvasSize = size
        if (this.context) {
            const ratio = Math.min(2, size.devicePixelRatio || 1)
            this.context.canvas.width = Math.max(1, Math.round(size.width * ratio))
            this.context.canvas.height = Math.max(1, Math.round(size.height * ratio))
            this.render()
        }
    }
}

export default Neo.setupClass(Renderer)
