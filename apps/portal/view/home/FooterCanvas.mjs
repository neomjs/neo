import SharedCanvas     from '../../../../src/app/SharedCanvas.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';

/**
 * @summary Animated particle canvas rendered inside the portal home footer.
 * @class Portal.view.home.FooterCanvas
 * @extends Neo.app.SharedCanvas
 */
class FooterCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Portal.view.home.FooterCanvas'
         * @protected
         */
        className: 'Portal.view.home.FooterCanvas',
        /**
         * @member {String|null} activeId_=null
         * @reactive
         */
        activeId_: null,
        /**
         * @member {String[]} cls=['portal-footer-canvas']
         */
        cls: ['portal-footer-canvas'],
        /**
         * @member {String|null} hoverId_=null
         * @reactive
         */
        hoverId_: null,
        /**
         * @member {String} rendererClassName='Portal.canvas.FooterCanvas'
         */
        rendererClassName: 'Portal.canvas.FooterCanvas',
        /**
         * @member {String} rendererImportPath='apps/portal/canvas/FooterCanvas.mjs'
         */
        rendererImportPath: 'apps/portal/canvas/FooterCanvas.mjs',
        /**
         * @member {Object} style
         */
        style: {
            position: 'absolute',
            top     : 0,
            left    : 0,
            width   : '100%',
            height  : '100%',
            zIndex  : 0
        },
        /**
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--neo-portal-footer-canvas-core-color',
                '--neo-portal-footer-canvas-inner-color',
                '--neo-portal-footer-canvas-outer-color'
            ]
        }
    }

    /**
     * @member {Object[]} navRects=null
     */
    navRects = null

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value && this.activeId) {
            this.renderer.updateActiveId({id: this.activeId, windowId: this.windowId})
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

        if (value) {
            await this.updateNavRects()
        }
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    async afterSetActiveId(value, oldValue) {
        if (this.isCanvasReady) {
            await this.renderer.updateActiveId({id: value, windowId: this.windowId})
        }
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    async afterSetHoverId(value, oldValue) {
        if (this.isCanvasReady) {
            await this.renderer.updateHoverId({id: value, windowId: this.windowId})
        }
    }

    /**
     * @summary Maps resolved `--neo-portal-footer-canvas-*` CSS variables into the `Portal.canvas.FooterCanvas` palette.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || Object.keys(colors).length === 0) {
            return null
        }

        let palette = {};

        if (colors['--neo-portal-footer-canvas-core-color'])  palette.core  = colors['--neo-portal-footer-canvas-core-color'];
        if (colors['--neo-portal-footer-canvas-inner-color']) palette.inner = colors['--neo-portal-footer-canvas-inner-color'];
        if (colors['--neo-portal-footer-canvas-outer-color']) palette.outer = colors['--neo-portal-footer-canvas-outer-color'];

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * Updates the canvas size and re-calculates navigation rects on resize.
     * @param {Object} data
     */
    async onResize(data) {
        await super.onResize(data);
        await this.updateNavRects()
    }

    /**
     * Synchronizes the positions of the navigation buttons with the Shared Worker.
     *
     * @returns {Promise<void>}
     */
    async updateNavRects() {
        let me = this;

        if (!me.isCanvasReady) return;

        let parent  = Neo.get(me.parentId),
            buttons = ComponentManager.down(parent, 'button', false),
            ids     = buttons.map(button => button.id);

        if (ids.length > 0) {
            let rects      = await me.getDomRect(ids),
                canvasRect = await me.getDomRect(me.id);

            me.canvasRect = canvasRect; // Cache for mouse events

            if (rects && canvasRect) {
                // Normalize button rects to be relative to the canvas
                me.navRects = rects.map((r, index) => {
                    if (!r) return null;
                    return {
                        id    : ids[index],
                        x     : r.x - canvasRect.x,
                        y     : r.y - canvasRect.y,
                        width : r.width,
                        height: r.height
                    }
                }).filter(Boolean);

                me.renderer.updateNavRects({rects: me.navRects, windowId: me.windowId})
            }
        }
    }
}

export default Neo.setupClass(FooterCanvas);
