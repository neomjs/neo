import {buildScene} from './SceneBuilder.mjs';
import Watcher   from './Watcher.mjs';
import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary The watcher's picture: one light per watched component, parent and child connected, one bough per window.
 * It follows the component and link stores, redraws only when they change, glows components changed in the last
 * moment, marks the component under the pointer in its own window, and reports the class of a clicked light.
 *
 * @class Neo.examples.worker.insideNeo.WatcherCanvas
 * @extends Neo.app.SharedCanvas
 */
class WatcherCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatcherCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatcherCanvas',
        /**
         * @member {Object} linksStore
         * @reactive
         */
        linksStore_: null,
        /**
         * @member {String} rendererClassName='Neo.examples.worker.insideNeo.canvas.Renderer'
         */
        rendererClassName: 'Neo.examples.worker.insideNeo.canvas.Renderer',
        /**
         * @member {String} rendererImportPath='examples/worker/insideNeo/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/worker/insideNeo/canvas/Renderer.mjs',
        /**
         * The component store: the source of the lights.
         * @member {Object} store
         * @reactive
         */
        store_: null,
        /**
         * @member {Object} _vdom={tag:'canvas', tabIndex:0}
         */
        _vdom:
        {tag: 'canvas', tabIndex: 0}
    }

    /**
     * Bound component records by store key.
     * @member {Map<String, Object>} componentById=new Map()
     * @protected
     */
    componentById = new Map()
    /**
     * Where the primary button went down, in client pixels; a click farther from it was a drag.
     * @member {Object|null} downAt=null
     * @protected
     */
    downAt = null
    /**
     * The component id each node index stands for, rebuilt with each scene.
     * @member {String[]} nodeIds=[]
     * @protected
     */
    nodeIds = []
    /**
     * The scene positions last handed to the renderer, `[x, y, z]` per light.
     * @member {Float32Array|null} scenePositions=null
     * @protected
     */
    scenePositions = null
    /**
     * Component ids the last scene drew glowing.
     * @member {Set<String>} glowing=new Set()
     * @protected
     */
    glowing = new Set()
    /**
     * Changed component ids and when their glow ends.
     * @member {Map<String, Number>} glowUntil=new Map()
     * @protected
     */
    glowUntil = new Map()
    /**
     * @member {Number|null} glowTimer=null
     * @protected
     */
    glowTimer = null
    /**
     * @member {String|null} hoveredId=null
     * @protected
     */
    hoveredId = null
    /**
     * @member {Number|null} sceneTimer=null
     * @protected
     */
    sceneTimer = null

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
        }]);
        Watcher.on('componentsChanged', me.onComponentsChanged, me)
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);
        value && this.scheduleScene()
    }

    /**
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetLinksStore(value, oldValue) {
        let me       = this,
            listener = {load: me.onStoreChange, mutate: me.onStoreChange, scope: me};

        oldValue?.un(listener);
        value?.on(listener);

        me.isCanvasReady && me.scheduleScene()
    }

    /**
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me       = this,
            listener = {load: me.onStoreChange, mutate: me.onStoreChange, scope: me};

        oldValue?.un(listener);
        value?.on(listener);

        me.isCanvasReady && me.scheduleScene()
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        Watcher.un('componentsChanged', me.onComponentsChanged, me);
        clearTimeout(me.sceneTimer);
        clearTimeout(me.glowTimer);

        me.store      ?.un({load: me.onStoreChange, mutate: me.onStoreChange, scope: me});
        me.linksStore ?.un({load: me.onStoreChange, mutate: me.onStoreChange, scope: me});

        super.destroy(...args)
    }

    /**
     * @summary Builds the scene from the stores and hands it to the renderer.
     * @protected
     */
    drawScene() {
        let me          = this,
            {linksStore, store} = me,
            components  = store?.items || [],
            links       = linksStore?.items || [],
            now         = performance.now(),
            scene;

        me.componentById = new Map(components.map(record => [record.id, record]));

        me.glowUntil.forEach((until, id) => until <= now && me.glowUntil.delete(id));

        me.glowing = new Set(me.glowUntil.keys());
        scene      = buildScene({components, glowing: me.glowing, links});

        me.nodeIds        = scene.nodeIds;
        me.scenePositions = scene.positions;

        me.scheduleGlowExpiry(now);

        me.drawSent = (me.drawSent || 0) + 1;

        let sent = me.drawSent;

        me.drawn = false;

        return me.renderer.setScene({...scene, windowId: me.windowId}).then(async () => {
            let drawn = await me.renderer.whenDrawn({windowId: me.windowId});

            if (!me.isDestroyed && sent === me.drawSent) {
                me.drawn = drawn
            }
        })
    }

    /**
     * @summary Marks component ids as changed now and redraws once.
     * @param {String[]} ids
     * @param {Number} [duration=700]
     */
    glow(ids, duration=700) {
        let me = this, until = performance.now() + duration;

        ids.forEach(id => me.glowUntil.set(id, until));
        me.scheduleScene()
    }

    /**
     * @summary Looks up the component a node index stands for.
     * @param {Number} index
     * @returns {Object|null}
     * @protected
     */
    nodeRecord(index) {
        let id = this.nodeIds[index];

        return id ? this.componentById.get(id) || null : null
    }

    /**
     * @param {Object} data
     */
    async onClick(data) {
        let me = this, {downAt} = me, position = me.getPointerPosition(data);

        if (!me.isCanvasReady || !position || downAt && Math.hypot(data.clientX - downAt.x, data.clientY - downAt.y) > 4) {
            return
        }

        let index  = await me.renderer.pick({...position, windowId: me.windowId}),
            record = index < 0 ? null : me.nodeRecord(index);

        if (!me.isDestroyed) {
            me.setState('selected', record ? {id: record.id, className: record.className, windowId: record.windowId} : null)
        }
    }

    /**
     * @param {Object} data
     * @protected
     */
    onComponentsChanged({ids}) {
        this.glow(ids)
    }

    /**
     * @param {Object} data
     */
    onMouseDown(data) {
        this.downAt = {x: data.clientX, y: data.clientY};
        super.onMouseDown(data)
    }

    /**
     * @param {Object} data
     */
    onMouseLeave(data) {
        let me = this;

        me.hoveredId = null;
        me.setState('marked', null);
        super.onMouseLeave(data)
    }

    /**
     * @param {Object} data
     */
    async onMouseMove(data) {
        let me = this, position = me.getPointerPosition(data);

        super.onMouseMove(data);

        if (!me.isCanvasReady || !position || me.downAt) {
            return
        }

        let index  = await me.renderer.pick({...position, windowId: me.windowId}),
            record = index < 0 ? null : me.nodeRecord(index),
            id     = record?.id ?? null;

        if (!me.isDestroyed && id !== me.hoveredId) {
            me.hoveredId = id;
            me.setState('marked', record ? {id: record.id, windowId: record.windowId} : null)
        }
    }

    /**
     * @param {Object} data
     */
    onMouseUp(data) {
        this.downAt = null;
        super.onMouseUp(data)
    }

    /**
     * @param {Object} data
     * @protected
     */
    onStoreChange() {
        this.scheduleScene()
    }

    /**
     * @summary Schedules one more redraw at the first glow's end, so the glow fades and idle then draws nothing.
     * @param {Number} now
     * @protected
     */
    scheduleGlowExpiry(now) {
        let me = this;

        clearTimeout(me.glowTimer);
        me.glowTimer = null;

        if (me.glowUntil.size) {
            let next = Math.min(...me.glowUntil.values());

            me.glowTimer = setTimeout(() => {
                me.glowTimer = null;
                !me.isDestroyed && me.isCanvasReady && me.drawScene()
            }, Math.max(0, next - now) + 1)
        }

    }

    /**
     * @summary Coalesces one redraw for all changes in the current task.
     * @protected
     */
    scheduleScene() {
        let me = this;

        if (!me.isCanvasReady || me.sceneTimer !== null) {
            return
        }

        me.sceneTimer = setTimeout(() => {
            me.sceneTimer = null;
            !me.isDestroyed && me.isCanvasReady && me.drawScene()
        }, 0)
    }
}

export default Neo.setupClass(WatcherCanvas);
