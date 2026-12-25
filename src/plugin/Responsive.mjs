import Plugin from './Base.mjs';

/**
 * @summary Applies responsive owner configs and document body orientation classes when the Viewport resizes.
 * @class Neo.plugin.Responsive
 * @extends Neo.plugin.Base
 */
class Responsive extends Plugin {
    /**
     * The Viewports which keep the orientation class on the `document.body` of their window up to date.
     * @member {WeakSet<Neo.container.Viewport>} bodyClsViewports=new WeakSet()
     * @protected
     * @static
     */
    static bodyClsViewports = new WeakSet()

    static config = {
        /**
         * @member {String} className='Neo.plugin.Responsive'
         * @protected
         */
        className: 'Neo.plugin.Responsive',
        /**
         * @member {String} ntype='plugin-responsive'
         * @protected
         */
        ntype: 'plugin-responsive',
        /**
         * @member {Object} defaultResponsiveConfig
         */
        defaultResponsiveConfig: {
            landscape(data) {
                return data.width > data.height
            },
            portrait(data) {
                return data.width < data.height
            }
        },
        /**
         * @member {Map|null} responsiveConfig=null
         */
        responsiveConfig: null,
        /**
         * @member {Neo.container.Viewport|null} viewport=null
         * @protected
         */
        viewport: null
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me;

        me.responsiveConfig = new Map();

        owner.addCls('neo-responsive');

        me.addToResponsiveMap(me.defaultResponsiveConfig, me);
        me.addToResponsiveMap(owner.responsiveConfig || {}, owner);
    }

    /**
     * @param {Object} responsiveObj
     * @param {Object} scope
     */
    addToResponsiveMap(responsiveObj, scope) {
        let me = this,
            fn;

        for (const [key, value] of Object.entries(responsiveObj)) {
            fn = Neo.isObject(value) ? me.matchesRule.bind(me, value) : value.bind(scope);

            me.responsiveConfig.set(key, fn)
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.owner?.un('mounted', me.onOwnerMounted, me);

        if (me.viewport) {
            me.viewport.un('resize', me.onResize, me);
            me.viewport = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Resolves the Viewport instance owning this plugin's component across multi-window and custom-viewport apps.
     * @returns {Neo.container.Viewport|null}
     */
    getViewport() {
        let {owner}  = this,
            mainView = owner.app?.mainView;

        return owner.up('viewport')
            || (mainView?.ntype === 'viewport' ? mainView : mainView?.down('viewport'))
            || Neo.first('viewport')
    }

    /**
     * @summary Ensures one Viewport resize listener per window updates `document.body` orientation classes.
     * The class describes the window, so the listener belongs to the Viewport and stays when this plugin goes or moves.
     * @param {Neo.container.Viewport|null} [viewport=this.getViewport()]
     */
    handleBodyCls(viewport=this.getViewport()) {
        let me                 = this,
            {bodyClsViewports} = me.constructor;

        if (viewport && !bodyClsViewports.has(viewport)) {
            bodyClsViewports.add(viewport);
            viewport.monitorSize = true;
            viewport.on('resize', me.onResizeBody, viewport)
        }
    }

    /**
     * @summary Tests whether a viewport `rect` satisfies every `min*`/`max*` constraint in a responsive rule object.
     * @param {Object} rule
     * @param {Object} rect
     * @returns {Boolean}
     * @protected
     */
    matchesRule(rule, rect) {
        let returnBool = true,
            isMin, testConfig;

        for (const [subKey, subValue] of Object.entries(rule)) {
            isMin      = subKey.startsWith('min');
            testConfig = subKey.substring(3).toLowerCase();

            if (isMin) {
                returnBool = rect[testConfig] >= subValue
            } else {
                returnBool = rect[testConfig] <= subValue
            }

            if (!returnBool) {
                break
            }
        }

        return returnBool
    }

    /**
     * @summary Subscribes to the owning window's Viewport resize event on mount and rebinds across window moves.
     * @param {Boolean} [mounted=true]
     */
    onOwnerMounted(mounted=true) {
        if (!mounted) {
            return
        }

        let me       = this,
            viewport = me.getViewport();

        if (!viewport) {
            return
        }

        if (me.viewport && me.viewport !== viewport) {
            me.viewport.un('resize', me.onResize, me)
        }

        if (me.viewport !== viewport) {
            me.viewport          = viewport;
            viewport.monitorSize = true;
            viewport.on('resize', me.onResize, me)
        }

        me.handleBodyCls(viewport)
    }

    /**
     * Applies the owner's current `responsive` value. An owner that turned it off keeps this plugin idle until the next
     * value arrives.
     * @param {Object} data
     */
    onResize(data) {
        let me           = this,
            config       = {},
            configTester = me.responsiveConfig,
            {owner}      = me,
            {responsive} = owner,
            hasKey;

        if (!responsive) {
            return
        }

        for (const [key, value] of Object.entries(responsive)) {
            hasKey = configTester.get(key)?.(data.rect);

            if (hasKey) {
                for (const [configKey, configValue] of Object.entries(value)) {
                    if (false && Neo.typeOf(owner[configKey]) === 'NeoInstance') {
                        // todo: ntype, module or className must match
                        owner[configKey].set(value)
                    } else {
                        config[configKey] = configValue
                    }
                }
            }
        }

        Object.keys(config).length > 0 && owner.set(config)
    }

    /**
     * @summary Adds `neo-landscape` or `neo-portrait` to the Viewport's window `document.body` (called with the Viewport as `this`).
     * @param {Object} data
     */
    onResizeBody(data) {
        let newRect     = data.contentRect,
            isLandscape = newRect.width >= newRect.height,
            addCls      = isLandscape ? 'neo-landscape' : 'neo-portrait',
            removeCls   = isLandscape ? 'neo-portrait' : 'neo-landscape';

        Neo.applyDeltas(this.windowId, {
            id : 'document.body',
            cls: {
                add   : [addCls],
                remove: [removeCls]
            }
        })
    }
}

export default Neo.setupClass(Responsive);
