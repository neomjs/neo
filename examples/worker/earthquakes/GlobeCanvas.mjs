import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary The globe on the page: it hands the scene, the shown moment and the chosen quake to the canvas worker,
 * and a tap on the globe to the chosen quake. A drag orbits the camera and the wheel zooms it, both in the worker.
 *
 * @class Neo.examples.worker.earthquakes.GlobeCanvas
 * @extends Neo.app.SharedCanvas
 */
class GlobeCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.GlobeCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.GlobeCanvas',
        /**
         * @member {Object} bind
         */
        bind: {
            chosen: data => data.chosen,
            moment: data => data.moment,
            newIds: data => data.newIds,
            scene : data => data.scene
        },
        /**
         * The chosen quake's id, bound to the provider.
         * @member {String|null} chosen_=null
         * @reactive
         */
        chosen_: null,
        /**
         * @member {String[]} cls=['earthquakes-globe']
         * @reactive
         */
        cls: ['earthquakes-globe'],
        /**
         * The moment shown on the globe, in the feed's milliseconds.
         * @member {Number|null} moment_=null
         * @reactive
         */
        moment_: null,
        /**
         * Quake ids that arrived since the last scene, to glow once.
         * @member {String[]} newIds_=[]
         * @reactive
         */
        newIds_: [],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.earthquakes.canvas.GlobeRenderer'
         */
        rendererClassName: 'Neo.examples.worker.earthquakes.canvas.GlobeRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/earthquakes/canvas/GlobeRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/earthquakes/canvas/GlobeRenderer.mjs',
        /**
         * The scene as `Globe.buildScene` worked it out: `{coastCount, indexById, scene}`.
         * @member {Object|null} scene_=null
         * @reactive
         */
        scene_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', role: 'img', tabIndex: 0, 'aria-label': 'The earthquakes of the past month as lights inside a globe with coastlines. Drag to turn it, scroll to zoom, click a light to choose its earthquake'}
    }

    /**
     * Where the primary button went down, in client pixels: a click farther from it was a drag.
     * @member {Object|null} downAt=null
     * @protected
     */
    downAt = null
    /**
     * Node index to quake id of the current scene.
     * @member {Map.<Number, String>} idByNode=new Map()
     * @protected
     */
    idByNode = new Map()
    /**
     * Scenes sent so far, so a newer one outruns an older `whenDrawn`.
     * @member {Number} scenesSent=0
     * @protected
     */
    scenesSent = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click     : me.onClick,
            mousedown : me.onMouseDown,
            mouseleave: me.onMouseLeave,
            mousemove : {fn: me.onMouseMove, local: true},
            mouseup   : me.onMouseUp,
            wheel     : {fn: me.onWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * Triggered after the chosen config got changed: brings the quake forward and flies the camera to it.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetChosen(value, oldValue) {
        let me = this, node;

        if (me.isCanvasReady && me.scene) {
            node = me.nodeFromId(value);

            if (node === null) {
                me.renderer.setFocus({windowId: me.windowId})
            } else {
                me.renderer.setFocus({depth: 0, nodes: [node], windowId: me.windowId});
                me.renderer.flyTo({duration: 300, index: node, windowId: me.windowId})
            }
        }
    }

    /**
     * Triggered after the isCanvasReady config got changed: the first scene goes out here.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        value && this.scene && this.sendScene()
    }

    /**
     * Triggered after the moment config got changed: winds the globe to that moment.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetMoment(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && value !== null) {
            me.renderer.setTime({duration: oldValue === undefined ? 0 : 120, time: value, windowId: me.windowId})
        }
    }

    /**
     * Triggered after the newIds config got changed: lights the new quakes up once.
     * @param {String[]} value
     * @protected
     */
    afterSetNewIds(value) {
        let me = this, nodes = [];

        if (me.isCanvasReady && me.scene && value?.length) {
            nodes = value.map(id => me.nodeFromId(id)).filter(node => node !== null);
            nodes.length && me.renderer.markNew({nodes, windowId: me.windowId})
        }
    }

    /**
     * Triggered after the scene config got changed: sends it to the canvas worker.
     * @param {Object|null} value
     * @protected
     */
    afterSetScene(value) {
        this.isCanvasReady && value && this.sendScene()
    }

    /**
     * @summary The node index of a quake in the current scene, or `null`.
     * @param {String|null} id
     * @returns {Number|null}
     * @protected
     */
    nodeFromId(id) {
        let pair = id === null ? null : this.scene?.indexById?.find(([key]) => key === String(id));

        return pair ? pair[1] : null
    }

    /**
     * @summary A click that is no drag chooses the quake under the pointer, or none on empty ground or coast.
     * @param {Object} data
     */
    async onClick(data) {
        let me = this, {downAt} = me, position = me.getPointerPosition(data);

        if (!me.isCanvasReady || !position || downAt && Math.hypot(data.clientX - downAt.x, data.clientY - downAt.y) > 4) {
            return
        }

        let node = await me.renderer.pick({...position, windowId: me.windowId});

        me.isDestroyed || me.setState('chosen', me.idByNode.get(node) ?? null)
    }

    /**
     * @summary Keeps where the button went down, so a click can tell a drag, and forwards the press.
     * @param {Object} data
     */
    onMouseDown(data) {
        this.downAt = {x: data.clientX, y: data.clientY};
        super.onMouseDown(data)
    }

    /**
     * @summary Sends the scene to the canvas worker; `drawn` stays true only while the canvas shows the latest one.
     * @returns {Promise<void>}
     * @protected
     */
    async sendScene() {
        let me = this, {scene, windowId} = me, sent = ++me.scenesSent;

        if (!scene?.scene) {
            return
        }

        me.drawn = false;
        me.idByNode = new Map(scene.indexById.map(([id, node]) => [node, id]));

        try {
            await me.renderer.setScene({...scene.scene, windowId});

            if (me.chosen !== null) {
                me.afterSetChosen(me.chosen, null)
            }

            if (me.newIds?.length) {
                me.afterSetNewIds(me.newIds)
            }

            if (me.moment !== null) {
                await me.renderer.setTime({duration: 0, time: me.moment, windowId})
            }

            let drawn = await me.renderer.whenDrawn({windowId});

            if (!me.isDestroyed && sent === me.scenesSent) {
                me.drawn = drawn
            }
        } catch (error) {
            if (error !== Neo.isDestroyed && sent === me.scenesSent) {
                console.error('earthquakes: the globe scene was refused', error)
            }
        }
    }
}

export default Neo.setupClass(GlobeCanvas);
