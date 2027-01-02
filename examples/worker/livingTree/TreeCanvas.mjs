import DeskCoordinator from './DeskCoordinator.mjs';
import GraphScene      from '../../../src/component/GraphScene.mjs';
import TreeState       from './TreeState.mjs';

/**
 * @summary One window's view of the tree.
 *
 * The scene behind it belongs to all windows, so this canvas joins the desk before it gets to the canvas worker. From there on it works
 * like any graph scene: a drag turns the tree, the wheel comes closer, and a click finds a light. What a mouse can do, fingers and keys
 * can do here, too: they're reported as if they were one.
 * @class Neo.examples.worker.livingTree.TreeCanvas
 * @extends Neo.component.GraphScene
 */
class TreeCanvas extends GraphScene {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.TreeCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.TreeCanvas',
        /**
         * @member {String[]} cls=['living-tree-canvas']
         * @reactive
         */
        cls: ['living-tree-canvas'],
        /**
         * @member {Object[]} domListeners
         * @reactive
         */
        domListeners: [{
            click        : 'onClick',
            dblclick     : 'onDoubleClick',
            mousedown    : 'onMouseDown',
            mouseleave   : 'onMouseLeave',
            mousemove    : {fn: 'onMouseMove', local: true},
            mouseup      : 'onMouseUp',
            'pan:cancel' : {bubble: false, fn: 'onPan', local: true},
            'pan:end'    : {bubble: false, fn: 'onPan', local: true},
            'pan:move'   : {bubble: false, fn: 'onPan', local: true},
            'pan:start'  : {bubble: false, fn: 'onPan', local: true},
            'pinch:move' : {bubble: false, fn: 'onPinch', local: true},
            'pinch:start': {bubble: false, fn: 'onPinch', local: true},
            wheel        : {fn: 'onWheel', local: true, passive: false}
        }],
        /**
         * Whether this window has the controls. The other ones only look.
         * @member {Boolean} isMain=true
         */
        isMain: true,
        /**
         * @member {Object} keys
         * @reactive
         */
        keys: {
            Down    : 'onKeyDown',
            Escape  : 'onKeyEscape',
            Left    : 'onKeyLeft',
            PageDown: 'onKeyPageDown',
            PageUp  : 'onKeyPageUp',
            Right   : 'onKeyRight',
            Up      : 'onKeyUp',
            '+'     : 'onKeyPlus',
            '-'     : 'onKeyMinus'
        },
        /**
         * The scene has its own.
         * @member {Object|null} labelStyle=null
         * @reactive
         */
        labelStyle: null,
        /**
         * @member {String} rendererClassName='Neo.examples.worker.livingTree.canvas.TreeSceneRegistry'
         */
        rendererClassName: 'Neo.examples.worker.livingTree.canvas.TreeSceneRegistry',
        /**
         * @member {String} rendererImportPath='examples/worker/livingTree/canvas/TreeSceneRegistry.mjs'
         */
        rendererImportPath: 'examples/worker/livingTree/canvas/TreeSceneRegistry.mjs',
        /**
         * The scene has its own.
         * @member {Object|null} sceneStyle=null
         * @reactive
         */
        sceneStyle: null,
        /**
         * The reference of the component whose place is free for the tree: the words lie around it. Without one it's the whole canvas.
         * @member {String|null} stage=null
         */
        stage: null,
        /**
         * The inks of the picture.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--living-tree-file', '--living-tree-ground', '--living-tree-haze', '--living-tree-name', '--living-tree-open', '--living-tree-pull',
                '--living-tree-ticket', '--living-tree-wood'
            ]
        },
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', role: 'img', tabIndex: 0, 'aria-label': 'A tree of light. Every light is a ticket or a pull request. The arrow keys turn it, plus and minus come closer and step back, and page up and page down go from light to light', 'data-neo-secondary-drag': 'true'}
    }

    /**
     * How far two fingers have gone apart since they came down.
     * @member {Number} pinched=1
     * @protected
     */
    pinched = 1

    /**
     * Triggered after the isCanvasReady config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise<void>}
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        await super.afterSetIsCanvasReady(value, oldValue);

        if (value && me.isCanvasReady && !me.isDestroyed) {
            me.fire('join')
        }
    }

    /**
     * Triggered after the offscreenRegistered config got changed: a canvas the desk doesn't know would get a scene of its own.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise<void>}
     * @protected
     */
    async afterSetOffscreenRegistered(value, oldValue) {
        value && await this.join();
        await super.afterSetOffscreenRegistered(value, oldValue)
    }

    /**
     * @param {Object} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        let palette = {};

        this.themeVariables.colors.forEach(name => {
            palette[name.replace('--living-tree-', '')] = colors[name]
        });

        return palette.ground ? palette : null
    }

    /**
     * @summary Reports a movement that no pointer made, as if one had.
     * @param {Object} data
     * @param {Number} [data.x=0]
     * @param {Number} [data.y=0]
     * @protected
     */
    drag({x=0, y=0}) {
        let me   = this,
            send = facts => me.forwardPointer({}, facts);

        send({button: 0, buttons: 1, down: true, x: 0, y: 0});
        send({buttons: 1, x, y});
        send({button: 0, buttons: 0, up: true, x, y});
        send({leave: true})
    }

    /**
     * @summary Takes a place on the desk.
     * @returns {Promise<void>}
     * @protected
     */
    async join() {
        let me                 = this,
            {isMain, windowId} = me;

        await me.ready();

        if (me.rendererAdmitted && !me.isDestroyed) {
            await DeskCoordinator.registerWindow({canvas: me, dpr: Neo.config.devicePixelRatio || 1, isPrimary: isMain, role: isMain ? 'main' : 'view', windowId, ...await me.measure()})
        }
    }

    /**
     * @summary Where the canvas lies in its window, and where in the canvas there's room for the tree.
     * @returns {Promise<{canvasRect: Object, stage: Object|null}>}
     * @protected
     */
    async measure() {
        let me             = this,
            free           = me.stage && me.up('viewport')?.getReference(me.stage),
            [canvas, room] = await me.getDomRect(free ? [me.id, free.id] : [me.id]);

        return {
            canvasRect: canvas,
            stage     : room?.width ? {height: room.height, width: room.width, x: room.x - canvas.x, y: room.y - canvas.y} : null
        }
    }

    /**
     *
     */
    onKeyDown() {
        this.drag({y: -24})
    }

    /**
     * @summary Lets the chosen light go.
     */
    onKeyEscape() {
        TreeState.setData('chosen', null)
    }

    /**
     *
     */
    onKeyLeft() {
        this.drag({x: 24})
    }

    /**
     *
     */
    onKeyMinus() {
        this.zoom(120)
    }

    /**
     *
     */
    onKeyPageDown() {
        TreeState.step(-1)
    }

    /**
     *
     */
    onKeyPageUp() {
        TreeState.step(1)
    }

    /**
     *
     */
    onKeyPlus() {
        this.zoom(-120)
    }

    /**
     *
     */
    onKeyRight() {
        this.drag({x: -24})
    }

    /**
     *
     */
    onKeyUp() {
        this.drag({y: 24})
    }

    /**
     * @summary One finger turns the tree. A mouse reports itself.
     * @param {Object} data
     * @param {Number} data.deltaX
     * @param {Number} data.deltaY
     * @param {String} data.phase
     * @param {String} data.pointerType
     * @param {Number} data.x
     * @param {Number} data.y
     * @protected
     */
    onPan({deltaX, deltaY, phase, pointerType, x, y}) {
        let me = this;

        if (pointerType !== 'mouse') {
            phase === 'start' && me.forwardPointer({}, {button: 0, buttons: 1, down: true, x: x - deltaX, y: y - deltaY});

            if (phase === 'start' || phase === 'move') {
                me.forwardPointer({}, {buttons: 1, x, y})
            } else {
                me.forwardPointer({}, {leave: true})
            }
        }
    }

    /**
     * @summary Two fingers come closer.
     * @param {Object} data
     * @param {String} data.phase
     * @param {Number} data.scale Since the fingers came down
     * @param {Number} data.x
     * @param {Number} data.y
     * @protected
     */
    onPinch({phase, scale, x, y}) {
        let me = this;

        phase === 'move' && me.zoom(Math.log(me.pinched / scale) / .0015, {x, y});
        me.pinched = phase === 'move' ? scale : 1
    }

    /**
     * @summary Tells the desk, too: with another size the window shows another part of the tree.
     * @param {Object|null} [rect]
     * @param {Object|null} [pointerRect]
     * @returns {Promise<void>}
     */
    async updateSize(rect, pointerRect) {
        let me = this;

        await super.updateSize(rect, pointerRect);

        if (me.isCanvasReady && !me.isDestroyed) {
            DeskCoordinator.updateCanvasRect({dpr: Neo.config.devicePixelRatio || 1, windowId: me.windowId, ...await me.measure()})
        }
    }

    /**
     * @summary Comes closer, or steps back.
     * @param {Number} deltaY As of a wheel
     * @param {Object} [place] Where the two fingers are
     * @protected
     */
    zoom(deltaY, place) {
        this.forwardPointer({}, {...place, wheel: {deltaMode: 0, deltaY}})
    }
}

export default Neo.setupClass(TreeCanvas);
