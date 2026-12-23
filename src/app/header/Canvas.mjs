import ComponentManager from '../../manager/Component.mjs';
import MotionCanvas     from '../MotionCanvas.mjs';

/**
 * @summary The App Worker component for the HeaderToolbar canvas overlay.
 *
 * This component coordinates the OffscreenCanvas transfer and lifecycle management.
 * It serves as the App Worker's handle for the visual effect, responsible for:
 *
 * 1. **Lifecycle Management:** Instantiating and destroying the rendering graph in the `Canvas SharedWorker`.
 * 2. **DOM Synchronization:** Tracking the size/position of the canvas and navigation buttons, forwarding these to the renderer.
 * 3. **Input Bridging:** Capturing user interactions (mouse move, click) and forwarding coordinates to the renderer.
 *
 * The actual rendering loop and physics simulation happen in `Neo.canvas.Header` (SharedWorker),
 * ensuring the main thread and App Worker remain unblocked.
 *
 * @class Neo.app.header.Canvas
 * @extends Neo.app.MotionCanvas
 * @see Neo.canvas.Header
 */
class Canvas extends MotionCanvas {
    static config = {
        /**
         * @member {String} className='Neo.app.header.Canvas'
         * @protected
         */
        className: 'Neo.app.header.Canvas',
        /**
         * @member {String|null} activeId_=null
         * @reactive
         */
        activeId_: null,
        /**
         * @member {String[]} cls=['app-header-canvas']
         */
        cls: ['app-header-canvas'],
        /**
         * @member {String|null} hoverId_=null
         * @reactive
         */
        hoverId_: null,
        /**
         * @member {String} rendererClassName='Neo.canvas.Header'
         */
        rendererClassName: 'Neo.canvas.Header',
        /**
         * @member {String} rendererImportPath='src/canvas/Header.mjs'
         */
        rendererImportPath: 'src/canvas/Header.mjs',
        /**
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--neo-header-canvas-background-center-color',
                '--neo-header-canvas-background-edge-color',
                '--neo-header-canvas-background-secondary-edge-color',
                '--neo-header-canvas-helix-primary-color',
                '--neo-header-canvas-helix-secondary-color',
                '--neo-header-canvas-helix-tertiary-color',
                '--neo-header-canvas-highlight-color',
                '--neo-header-canvas-hot-core-color',
                '--neo-header-canvas-hover-color',
                '--neo-header-canvas-primary-color',
                '--neo-header-canvas-ribbon-background-center-color',
                '--neo-header-canvas-ribbon-background-edge-color',
                '--neo-header-canvas-ribbon-foreground-center-color',
                '--neo-header-canvas-ribbon-foreground-edge-color',
                '--neo-header-canvas-secondary-color',
                '--neo-header-canvas-selection-wash-color'
            ]
        }
    }

    /**
     * @member {Object[]} navRects=null
     */
    navRects = null

    /**
     * @member {Number|null} navRectsTimeoutId=null
     */
    navRectsTimeoutId = null

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    async afterSetActiveId(value, oldValue) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.updateActiveId({id: value, windowId: me.windowId})
        }
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    async afterSetHoverId(value, oldValue) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.updateHoverId({id: value, windowId: me.windowId})
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        let me = this;

        if (value) {
            me.renderer.updateConfig({still: me.still, windowId: me.windowId});
            me.renderer.updateActiveId({id: me.activeId, windowId: me.windowId})
        }
    }

    /**
     * Lifecycle hook triggered when the canvas is registered offscreen.
     * Initializes the Shared Worker graph and sets up resize observation.
     *
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetOffscreenRegistered(value, oldValue) {
        await super.afterSetOffscreenRegistered(value, oldValue);

        let me = this;

        if (value) {
            let parent  = Neo.get(me.parentId),
                buttons = ComponentManager.down(parent, 'button', false);

            buttons.forEach(button => {
                button.addDomListeners({
                    resize: me.onButtonResize,
                    scope : me
                })
            });

            await me.updateNavRects()
        }
    }

    /**
     * @summary Updates the renderer clock independently of the user's pulse setting.
     * @param {Boolean} value
     * @protected
     */
    afterSetStill(value) {
        let me = this;

        me.isCanvasReady && me.renderer.updateConfig({still: value, windowId: me.windowId})
    }

    /**
     * @summary Maps resolved `--neo-header-canvas-*` CSS variables into the `Neo.canvas.Header` palette shape.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || Object.keys(colors).length === 0) {
            return null
        }

        let primary     = colors['--neo-header-canvas-primary-color'],
            secondary   = colors['--neo-header-canvas-secondary-color'],
            highlight   = colors['--neo-header-canvas-highlight-color'],
            hotCore     = colors['--neo-header-canvas-hot-core-color'],
            hover       = colors['--neo-header-canvas-hover-color'],
            helix1      = colors['--neo-header-canvas-helix-primary-color'],
            helix2      = colors['--neo-header-canvas-helix-secondary-color'],
            helix3      = colors['--neo-header-canvas-helix-tertiary-color'],
            wash        = colors['--neo-header-canvas-selection-wash-color'],
            bgEdge      = colors['--neo-header-canvas-background-edge-color'],
            bgCenter    = colors['--neo-header-canvas-background-center-color'],
            bg2Edge     = colors['--neo-header-canvas-background-secondary-edge-color'],
            bgRibEdge   = colors['--neo-header-canvas-ribbon-background-edge-color'],
            bgRibCenter = colors['--neo-header-canvas-ribbon-background-center-color'],
            fgRibEdge   = colors['--neo-header-canvas-ribbon-foreground-edge-color'],
            fgRibCenter = colors['--neo-header-canvas-ribbon-foreground-center-color'],
            palette     = {};

        if (primary && highlight)       palette.grad1         = [primary, highlight, primary];
        if (secondary && highlight)     palette.grad2         = [secondary, highlight, secondary];
        if (highlight && hotCore)       palette.grad1Hot      = palette.grad2Hot = [highlight, hotCore, highlight];
        if (hotCore)                    palette.hotCore       = hotCore;
        if (hover)                      palette.hover         = hover;
        if (highlight)                  palette.particle      = palette.shockwave = highlight;
        if (helix1 && helix2 && helix3) palette.helix         = [helix1, helix2, helix3];
        if (wash)                       palette.selectionWash = wash;
        if (bgEdge && bgCenter)         palette.background    = [bgEdge, bgCenter, bgEdge];
        if (bg2Edge && bgCenter)        palette.background2   = [bg2Edge, bgCenter, bg2Edge];
        if (bgRibEdge && bgRibCenter)   palette.bgRibbon      = [bgRibEdge, bgRibCenter, bgRibEdge];
        if (fgRibEdge && fgRibCenter)   palette.fgRibbon      = [fgRibEdge, fgRibCenter, fgRibEdge];

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @returns {String}
     */
    getMonitorTargetId() {
        return this.parentId
    }

    /**
     * @param {Object} data
     */
    onButtonResize(data) {
        this.updateNavRects()
    }

    /**
     * Updates the canvas size and re-calculates navigation rects on resize.
     * @param {Object} data
     */
    async onDomResize(data) {
        this.fire('resize', data);
        await this.updateNavRects()
    }

    /**
     * @member {Boolean} isUpdatingNavRects=false
     * @protected
     */
    isUpdatingNavRects = false
    /**
     * @member {Boolean} pendingNavRectsUpdate=false
     * @protected
     */
    pendingNavRectsUpdate = false

    /**
     * @summary Sends visible navigation button bounds to the Canvas Worker so the waves clear the controls.
     *
     * @param {Boolean} [isFallback=false]
     * @returns {Promise<void>}
     */
    async updateNavRects(isFallback=false) {
        let me = this;

        if (!me.isCanvasReady) return;

        if (!isFallback) {
            if (me.navRectsTimeoutId) {
                clearTimeout(me.navRectsTimeoutId)
            }

            me.navRectsTimeoutId = setTimeout(() => {
                me.navRectsTimeoutId = null;
                me.updateNavRects(true)
            }, 1000)
        }

        if (me.isUpdatingNavRects) {
            me.pendingNavRectsUpdate = true;
            return
        }

        me.isUpdatingNavRects = true;
        me.pendingNavRectsUpdate = false;

        let parent  = Neo.get(me.parentId),
            buttons = ComponentManager.down(parent, 'button', false),
            ids     = buttons.map(button => button.id);

        if (ids.length > 0) {
            let allIds = [...ids, me.id],
                rects  = await me.getDomRect(allIds);

            if (rects) {
                let canvasRect = rects.pop();

                me.canvasRect = canvasRect; // Cache for mouse events

                if (canvasRect) {
                    me.navRects = rects.map((r, index) => {
                        if (!r?.width || !r.height) return null;
                        return {
                            id    : ids[index],
                            x     : r.x - canvasRect.x,
                            y     : r.y - canvasRect.y,
                            width : r.width,
                            height: r.height
                        }
                    }).filter(Boolean);

                    me.renderer.updateNavRects({
                        height  : canvasRect.height,
                        rects   : me.navRects,
                        width   : canvasRect.width,
                        windowId: me.windowId
                    })
                }
            }
        }

        me.isUpdatingNavRects = false;

        if (me.pendingNavRectsUpdate) {
            me.updateNavRects()
        }
    }
}

/**
 * Fires when the observed canvas DOM reports a resize, before navigation rects are recalculated.
 * @event resize
 * @param {Object} data
 * @param {Object} data.borderBoxSize             `blockSize` and `inlineSize`
 * @param {Neo.app.header.Canvas} data.component
 * @param {String[]} data.componentIds            Component ids mapped to the observed node
 * @param {Object} data.contentBoxSize            `blockSize` and `inlineSize`
 * @param {Object} data.contentRect               The size without padding and border
 * @param {String} data.currentTarget             The observed DOM node id
 * @param {Object} data.devicePixelContentBoxSize Its values are undefined in Safari
 * @param {String} data.id                        The observed DOM node id
 * @param {Object[]} data.path
 * @param {Object} data.rect                      The outer box
 */

export default Neo.setupClass(Canvas);
