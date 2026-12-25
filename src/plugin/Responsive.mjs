import Plugin from './Base.mjs';

/**
 * @summary Applies responsive owner configs and document body orientation classes when the Viewport resizes.
 * @class Neo.plugin.Responsive
 * @extends Neo.plugin.Base
 */
class Responsive extends Plugin {
    /**
     * Per-window registry tracking whether a viewport resize listener for `document.body` orientation classes is active.
     * Each active entry exposes `{appId, activeBodyUpdate}` and is removed once the last live plugin in that window leaves.
     * @member {Object} apps={}
     * @static
     */
    static apps = {}
    /**
     * Internal per-entry live plugin set and active body-class owner, keyed by the public `apps[windowId]` entry
     * so `apps[windowId]` keeps its `{appId, activeBodyUpdate}` shape and drops automatically if cleared.
     * @member {WeakMap<Object, Object>} #windowState=new WeakMap()
     * @private
     * @static
     */
    static #windowState = new WeakMap()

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
     * The Viewport instance currently bound to this plugin's `onResizeBody` listener, or `null` when standby or unbound.
     * @member {Neo.container.Viewport|null} #bodyViewport=null
     * @private
     */
    #bodyViewport = null
    /**
     * The windowId whose `Responsive.apps[windowId]` live set currently tracks this plugin.
     * @member {Number|String|null} #bodyWindowId=null
     * @private
     */
    #bodyWindowId = null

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
     * @summary Attaches `onResizeBody` to `viewport` and records this plugin as the active body-class owner for `windowId`.
     * @param {Neo.container.Viewport} viewport The viewport emitting resize events for `windowId`
     * @param {Number|String}          windowId The window id whose `document.body` receives orientation classes
     * @protected
     */
    bindBodyCls(viewport, windowId) {
        let me     = this,
            {apps} = me.constructor,
            entry  = apps[windowId],
            state  = entry && Responsive.#windowState.get(entry);

        if (!entry || !state) {
            entry = {
                activeBodyUpdate: true,
                appId           : viewport.id
            };
            state = {
                owner  : me,
                plugins: new Set([me]),
                viewport
            };

            apps[windowId] = entry;
            Responsive.#windowState.set(entry, state)
        } else {
            entry.activeBodyUpdate = true;
            entry.appId            = viewport.id;
            state.owner            = me;
            state.viewport         = viewport;
            state.plugins.add(me)
        }

        me.#bodyViewport     = viewport;
        me.#bodyWindowId     = windowId;
        viewport.monitorSize = true;
        viewport.on('resize', me.onResizeBody, me)
    }

    /**
     * @summary Detaches mount and resize listeners and releases this plugin's window body-class registration on teardown.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.owner && !me.owner.isDestroyed && me.owner.un('mounted', me.onOwnerMounted, me);
        me.releaseBodyCls();

        if (me.viewport) {
            !me.viewport.isDestroyed && me.viewport.un('resize', me.onResize, me);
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
     * @summary Tracks this plugin in its window's live set and ensures one Viewport resize listener updates `document.body` classes.
     * @param {Neo.container.Viewport|null} [viewport=this.getViewport()] The viewport to bind against
     */
    handleBodyCls(viewport=this.getViewport()) {
        let me       = this,
            windowId = viewport?.windowId ?? me.owner?.windowId;

        if (!viewport || windowId == null) {
            return
        }

        if (me.#bodyWindowId !== null && (me.#bodyWindowId !== windowId || (me.#bodyViewport && me.#bodyViewport !== viewport))) {
            me.releaseBodyCls()
        }

        let {apps} = me.constructor,
            entry  = apps[windowId],
            state  = entry && Responsive.#windowState.get(entry);

        if (entry?.activeBodyUpdate) {
            if (state) {
                state.plugins.add(me);
                me.#bodyWindowId = windowId
            }

            return
        }

        me.bindBodyCls(viewport, windowId)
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
     * @param {Boolean} [mounted=true] Whether the owner is mounted
     */
    onOwnerMounted(mounted=true) {
        if (!mounted) {
            return
        }

        let me       = this,
            viewport = me.getViewport();

        if (!viewport) {
            if (me.viewport) {
                !me.viewport.isDestroyed && me.viewport.un('resize', me.onResize, me);
                me.viewport = null
            }

            me.releaseBodyCls();
            return
        }

        if (me.viewport && me.viewport !== viewport) {
            !me.viewport.isDestroyed && me.viewport.un('resize', me.onResize, me)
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
     * @summary Adds `neo-landscape` or `neo-portrait` to the bound window's `document.body`.
     * @param {Object} data             The viewport resize event payload
     * @param {Object} data.contentRect The resized viewport's content dimensions
     */
    onResizeBody(data) {
        let me = this;

        if (me.isDestroyed || me.isDestroying) {
            return
        }

        let windowId = me.#bodyWindowId ?? me.viewport?.windowId ?? me.owner?.windowId;

        if (windowId == null) {
            return
        }

        let newRect     = data.contentRect,
            isLandscape = newRect.width >= newRect.height,
            addCls      = isLandscape ? 'neo-landscape' : 'neo-portrait',
            removeCls   = isLandscape ? 'neo-portrait' : 'neo-landscape';

        Neo.applyDeltas(windowId, {
            id : 'document.body',
            cls: {
                add   : [addCls],
                remove: [removeCls]
            }
        })
    }

    /**
     * @summary Removes this plugin from its window's live set, detaching `onResizeBody` and promoting another live plugin or clearing `apps[windowId]`.
     * @protected
     */
    releaseBodyCls() {
        let me       = this,
            viewport = me.#bodyViewport,
            windowId = me.#bodyWindowId;

        if (viewport) {
            !viewport.isDestroyed && viewport.un('resize', me.onResizeBody, me);
            me.#bodyViewport = null
        }

        if (windowId === null) {
            return
        }

        me.#bodyWindowId = null;

        let {apps} = me.constructor,
            entry  = apps[windowId],
            state  = entry && Responsive.#windowState.get(entry);

        if (!state) {
            return
        }

        state.plugins.delete(me);

        if (state.owner !== me) {
            return
        }

        state.owner    = null;
        state.viewport = null;

        let candidateViewport;

        for (const candidate of state.plugins) {
            if (
                candidate.isDestroyed ||
                candidate.isDestroying ||
                candidate.owner?.isDestroyed ||
                candidate.owner?.isDestroying ||
                (candidate.owner?.windowId != null && candidate.owner.windowId !== windowId)
            ) {
                candidate.#bodyWindowId = null;
                state.plugins.delete(candidate);
                continue
            }

            candidateViewport = candidate.viewport || candidate.getViewport();

            if (candidateViewport && !candidateViewport.isDestroyed && !candidateViewport.isDestroying) {
                candidate.bindBodyCls(candidateViewport, windowId);
                return
            }
        }

        for (const plugin of state.plugins) {
            plugin.#bodyWindowId = null
        }

        state.plugins.clear();
        Responsive.#windowState.delete(entry);
        delete apps[windowId]
    }
}

export default Neo.setupClass(Responsive);
