import Base             from '../core/Base.mjs';
import Blueprint        from '../mixin/Blueprint.mjs';
import Catalog          from '../localization/Catalog.mjs';
import ClassSystemUtil  from '../util/ClassSystem.mjs';
import ComponentManager from '../manager/Component.mjs';
import DomEvents        from '../mixin/DomEvents.mjs';
import LocaleProvider   from '../localization/Provider.mjs';
import Observable       from '../core/Observable.mjs';
import VdomLifecycle    from '../mixin/VdomLifecycle.mjs';
import VDomUpdate       from '../manager/VDomUpdate.mjs';
import VDomUtil         from '../util/VDom.mjs';
import VNodeUtil        from '../util/VNode.mjs';
import {isDescriptor}   from '../core/ConfigSymbols.mjs';

const
    closestProvider     = Symbol.for('closestProvider'),
    configSymbol        = Symbol.for('configSymbol'),
    twoWayBindingSymbol = Symbol.for('twoWayBinding');

/**
 * @summary The shared part of class-based and functional components: events, DOM listeners, bindings and rendering.
 *
 * It also holds the localization configs and `t()`. Extend {@link Neo.component.Base} for a component with its own
 * `vdom`, or {@link Neo.functional.component.Base} for one written as `createVdom()`.
 * @class Neo.component.Abstract
 * @extends Neo.core.Base
 * @mixes Neo.mixin.Blueprint
 * @mixes Neo.component.mixin.DomEvents
 * @mixes Neo.core.Observable
 * @mixes Neo.component.mixin.VdomLifecycle
 */
class Abstract extends Base {
    static config = {
        /**
         * @member {String} className='Neo.component.Abstract'
         * @protected
         */
        className: 'Neo.component.Abstract',
        /**
         * @member {String} ntype='abstract-component'
         * @protected
         */
        ntype: 'abstract-component',
        /**
         * Additional namespaces to load theme files for, on a class or on a single instance. The component appears once
         * they are there.
         * @member {String[]|null} additionalThemeFiles=null
         * @example ['Workstation.view.Viewport']
         */
        additionalThemeFiles: null,
        /**
         * The name of the App this component belongs to
         * @member {String|null} appName_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        appName_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Bind configs to state.Provider data properties.
         * @member {Object|null} bind_={[isDescriptor]:true,merge:'deep',value:null}
         * @reactive
         */
        bind_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Custom CSS selectors to apply to the root level node of this component
         * @member {String[]} cls_=null
         * @reactive
         */
        cls_: null,
        /**
         * Convenience shortcut to access the data config of the closest state.Provider.
         * Read only.
         * @member {Object} data_={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         * @reactive
         */
        data_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Text direction attribute (`'ltr'`, `'rtl'`, or `'auto'`) applied to this component's VDOM root.
         * `null` leaves the attribute unset so direction inherits from the host document or ancestor.
         * When configured explicitly on an overlay rendered outside its locale owner's DOM root, this
         * value wins over the locale provider's derived direction.
         * @member {String|null} dir_=null
         * @reactive
         */
        dir_: null,
        /**
         * Disabled components will get the neo-disabled cls applied and won't receive DOM events
         * @member {Boolean} disabled_=false
         * @reactive
         */
        disabled_: false,
        /**
         * Explicit per-instance localization overrides keyed by message id (highest resolution precedence).
         * Survives live locale switches on the owning provider.
         * @member {Object|null} i18nOverrides_={[isDescriptor]:true,merge:'shallow',value:null}
         * @reactive
         */
        i18nOverrides_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : null
        },
        /**
         * BCP 47 language attribute applied to this component's VDOM root (never mutates `document.documentElement`).
         * When configured explicitly on an overlay rendered outside its locale owner's DOM root, this
         * value wins over the locale provider's derived language.
         * @member {String|null} lang_=null
         * @reactive
         */
        lang_: null,
        /**
         * Optionally attach a `Neo.localization.Provider` (instance, class, or config object) to own
         * locale, catalogs, and participating-component notifications for this subtree.
         * @member {Neo.localization.Provider|Object|null} localeProvider_=null
         * @reactive
         */
        localeProvider_: null,
        /**
         * True opts this component into its owning locale provider's `Set<Component>` registry so
         * `onLocaleChange()` runs on live locale or catalog updates even without VDOM `i18n` declarations.
         * @member {Boolean} localized_=false
         * @reactive
         */
        localized_: false,
        /**
         * @member {Neo.core.Base[]} mixins=[Blueprint, DomEvents, Observable, VdomLifecycle]
         */
        mixins: [Blueprint, DomEvents, Observable, VdomLifecycle],
        /**
         * Override specific stateProvider data properties.
         * This will merge the content.
         * @member {Object|null} modelData=null
         */
        modelData: null,
        /**
         * True after the component initVnode() method was called. Also fires the rendered event.
         * @member {Boolean} mounted_={[isDescriptor]: true, blueprint: false, value: false}
         * @protected
         * @reactive
         */
        mounted_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Whether a container item declares its theme. Other component owners manage their own propagation.
         * @member {Boolean|null} ownsTheme={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        ownsTheme: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * If the parentId does not match a neo component id, you can manually set this value for finding
         * view controllers or state providers.
         * Use case: manually dropping components into a vdom structure
         * @member {Neo.component.Base|null} parentComponent_={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         * @reactive
         */
        parentComponent_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The parent component id or document.body
         * @member {String} parentId_={[isDescriptor]: true, blueprint: false, value: 'document.body'}
         * @reactive
         */
        parentId_: {[isDescriptor]: true, blueprint: false, value: 'document.body'},
        /**
         * The index a container item had when its container created it
         * @member {Number|null} parentIndex={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        parentIndex: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Boolean} saveScrollPosition=true
         */
        saveScrollPosition: true,
        /**
         * Optionally add a state.Provider to share state data with child components
         * @member {Object|null} stateProvider_=null
         * @reactive
         */
        stateProvider_: null,
        /**
         * A map of config names and values to reset to when the component unmounts.
         * @member {Object|null} unmountConfigs_={[isDescriptor]:true,merge:'deep',value:null}
         * @example {activeIndex: null, value: ''}
         * @reactive
         */
        unmountConfigs_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * The custom windowIs (timestamp) this component belongs to
         * @member {Number|null} windowId_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        windowId_: {[isDescriptor]: true, blueprint: false, value: null}
    }

    /**
     * Locale provider currently mirroring derived `lang`/`dir` attributes onto this component's root.
     * @member {Neo.localization.Provider|null} #attributeLocaleProvider=null
     * @private
     */
    #attributeLocaleProvider = null
    /**
     * True once this component has rendered at least one VDOM `i18n` pseudo-attribute declaration.
     * @member {Boolean} hasVdomI18n=false
     * @protected
     */
    hasVdomI18n = false
    /**
     * Internal flag which will get set to true while a component is waiting for its mountedPromise
     * @member {Boolean} isAwaitingMount=false
     * @protected
     */
    isAwaitingMount = false
    /**
     * True when this component created and owns `this.localeProvider` (so `destroy()` destroys it;
     * shared provider instances passed directly stay externally owned).
     * @member {Boolean} #ownsLocaleProvider=false
     * @private
     */
    #ownsLocaleProvider = false
    /**
     * Locale provider currently holding this component inside its `Set<Component>` registry.
     * @member {Neo.localization.Provider|null} #registeredLocaleProvider=null
     * @private
     */
    #registeredLocaleProvider = null
    /**
     * Last owning locale provider resolved for this localized component, used to fire `onLocaleChange` when
     * reparenting or swapping providers moves an already-constructed component under a different locale owner.
     * @member {Neo.localization.Provider|null|undefined} #resolvedLocaleOwner=undefined
     * @private
     */
    #resolvedLocaleOwner = undefined

    /**
     * Convenience shortcut to access the App this component belongs to
     * @returns {Neo.controller.Application|null}
     */
    get app() {
        // We need Neo.appsByName as a fallback for Playwright-based unit testing
        return Neo.apps[this.windowId] || Neo.appsByName[this.appName]?.[0] || null
    }

    /**
     * A Promise that resolves when the component is mounted to the DOM.
     * This provides a convenient way to wait for the component to be fully
     * available and interactive before executing subsequent logic.
     *
     * It also handles unmounting by resetting the promise, so it can be safely
     * awaited again if the component is remounted, including after an unmount that skipped `afterSetMounted()`
     * (`container.Base#insert` copies into another window with a raw `_mounted` write).
     * @returns {Promise<Neo.component.Base>}
     */
    get mountedPromise() {
        let me = this;

        if (me._mountedPromise && !me.mountedPromiseResolve && !me.mounted) {
            delete me._mountedPromise
        }

        if (!me._mountedPromise) {
            me._mountedPromise = new Promise(resolve => {
                if (me.mounted) {
                    resolve(me);
                } else {
                    me.mountedPromiseResolve = resolve
                }
            })
        }

        return me._mountedPromise
    }

    /**
     * Convenience method to access the parent component
     * @returns {Neo.component.Base|null}
     */
    get parent() {
        let me = this;

        return me.parentComponent || (me.parentId === 'document.body' ? null : Neo.getComponent(me.parentId))
    }

    /**
     * Triggered after any config got changed
     * @param {String} key
     * @param {*} value
     * @param {*} oldValue
     * @protected
     */
    afterSetConfig(key, value, oldValue) {
        let me = this;

        if (Neo.isUsingStateProviders && me[twoWayBindingSymbol]) {
            // When a component config is updated by its state provider, this flag is set to the config's key.
            // This prevents circular updates in two-way data bindings by skipping the push back to the state provider.
            if (me._skipTwoWayPush === key) {
                return;
            }

            let dataKey = me[twoWayBindingSymbol].get(key);

            if (dataKey) {
                this.getStateProvider()?.setData(dataKey, value)
            }
        }
    }

    /**
     * Triggered after the dir config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetDir(value, oldValue) {
        if (value === null && oldValue === undefined) {
            return
        }

        let me   = this,
            root = me.getVdomRoot?.() || me.vdom;

        if (root) {
            value ? (root.dir = value) : delete root.dir;
            oldValue !== undefined && me.update()
        }
    }

    /**
     * Triggered after the i18nOverrides config got changed
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetI18nOverrides(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            if (me.localized || me.hasVdomI18n) {
                let provider = me.getLocaleProvider();

                me.onLocaleChange({
                    dir   : provider?.getEffectiveDir() ?? null,
                    locale: provider?.getLocale() ?? (Catalog.normalizeLocale(Neo.config.locale) || 'en'),
                    provider,
                    reason: 'overrides'
                })
            }
        }
    }

    /**
     * Triggered after the id config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetId(value, oldValue) {
        super.afterSetId(value, oldValue);

        oldValue && ComponentManager.unregister(oldValue);
        value    && ComponentManager.register(this)
    }

    /**
     * Triggered after the lang config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLang(value, oldValue) {
        if (value === null && oldValue === undefined) {
            return
        }

        let me   = this,
            root = me.getVdomRoot?.() || me.vdom;

        if (root) {
            value ? (root.lang = value) : delete root.lang;
            oldValue !== undefined && me.update()
        }
    }

    /**
     * @summary Mirrors the window onto a newly owned provider before registering its readers.
     * Reading a pending windowId in beforeSet would run the window hooks with the raw provider config.
     * @param {Neo.localization.Provider|null} value
     * @param {Neo.localization.Provider|null} oldValue
     * @protected
     */
    afterSetLocaleProvider(value, oldValue) {
        let me = this;

        if (value && me.#ownsLocaleProvider) {
            value.windowId ??= me.windowId
        }

        me.syncLocaleRegistration(true)
    }

    /**
     * Triggered after the localized config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLocalized(value, oldValue) {
        this.syncLocaleRegistration()
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            if (value) { // mount
                me.initDomEvents?.();
                me.mountedPromiseResolve?.(this);
                delete me.mountedPromiseResolve;

                // When a component becomes mounted, it might have pending VDOM update promises
                // (e.g. from a set() call that was deferred because the component wasn't mounted yet).
                // If the mount happened because a Parent component updated (implicitly covering this component),
                // this component's own pending update cycle might be skipped or not yet triggered.
                // We explicitly execute the callbacks here to ensure those pending promises are resolved immediately
                // upon mount, preventing deadlocks where code awaits a VDOM update that effectively already happened.
                // No flight collected that render, so the mount claims the promises itself.
                VDomUpdate.claimPromiseCallbacks(me.id);
                VDomUpdate.executeCallbacks(me.id, {
                    deltas: [],
                    vnode : me.vnode
                })
            } else { // unmount
                delete me._mountedPromise;

                me.resetMountedDomEvents?.();

                if (me.unmountConfigs) {
                    me.set(me.unmountConfigs)
                }
            }
        }
    }

    /**
     * Triggered after the parentComponent config got changed
     * @param {Neo.component.Base|null} value
     * @param {Neo.component.Base|null} oldValue
     * @protected
     */
    afterSetParentComponent(value, oldValue) {
        let me = this;

        ComponentManager.onParentComponentChange(me, oldValue);
        if (oldValue !== undefined) {
            me.stateProvider?.onParentChange(oldValue);
            me.syncLocaleRegistration(true);
            me.syncModalPortalOwner(true)
        }
    }

    /**
     * Triggered after the parentId config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetParentId(value, oldValue) {
        let me = this;

        ComponentManager.onParentIdChange(me, oldValue);
        if (oldValue !== undefined) {
            me.stateProvider?.onParentChange(Neo.getComponent(oldValue));
            me.syncLocaleRegistration(true);
            me.syncModalPortalOwner(true)
        }
    }

    /**
     * @summary Syncs the cached provider reference, window mirror, bindings, and locale registration after the state provider installs.
     * @param {Neo.state.Provider|null} value    Active state provider instance
     * @param {Neo.state.Provider|null} oldValue Previous state provider instance
     * @protected
     */
    afterSetStateProvider(value, oldValue) {
        let me = this;

        if (value) {
            me[closestProvider] = value;
            value.windowId ??= Object.hasOwn(me[configSymbol], 'windowId') ? me[configSymbol].windowId : me.windowId;
            value.createBindings(me)
        } else if (oldValue !== undefined) {
            delete me[closestProvider]
        }

        me.syncLocaleRegistration(true)
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        if (value) {
            me.controller && (me.controller.windowId = value);
            me.localeProvider && me.#ownsLocaleProvider && (me.localeProvider.windowId = value);
            me.stateProvider && (me.stateProvider.windowId = value);

            Neo.currentWorker.insertThemeFiles(value, me.__proto__);

            // An instance can name more than its class
            me.additionalThemeFiles?.forEach(name => Neo.currentWorker.insertThemeFiles(value, null, name))
        }

        // If a component gets moved into a different window, an update cycle might still be running.
        // Since the update might no longer get mapped, we want to re-enable this instance for future updates.
        if (oldValue) {
            me.isVdomUpdating = false
        }
    }

    /**
     * Triggered when accessing the data config
     * Convenience shortcut which is expensive to use, since it will generate a merged parent state providers data map.
     * @param {Object} value
     * @protected
     */
    beforeGetData(value) {
        return this.getStateProvider()?.getHierarchyData()
    }

    /**
     * @summary Creates a locale provider for a class or config. A borrowed instance keeps its window and lifetime.
     * @param {Neo.localization.Provider|Object|null} value
     * @param {Neo.localization.Provider|null}        oldValue
     * @returns {Neo.localization.Provider|null}
     * @protected
     */
    beforeSetLocaleProvider(value, oldValue) {
        let me = this;

        if (oldValue && me.#ownsLocaleProvider && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownsLocaleProvider = false;

        if (value) {
            if (value instanceof LocaleProvider) {
                return value
            }

            me.#ownsLocaleProvider = true;

            return ClassSystemUtil.beforeSetInstance(value, LocaleProvider, {component: me})
        }

        return null
    }

    /**
     * @summary Ref-counts nested `silentVdomUpdate` toggles so inner silent scopes cannot unsilence an outer batch.
     * Triggered before the silentVdomUpdate config gets changed.
     * @param {Boolean}        value    True enters a silent scope; any other value leaves one
     * @param {Boolean|Number} oldValue Prior silence depth
     * @returns {Number}
     * @protected
     */
    beforeSetSilentVdomUpdate(value, oldValue) {
        if (value === true) {
            return Neo.isNumber(oldValue) ? (oldValue + 1) : 1
        }

        return (Neo.isNumber(oldValue) && oldValue > 0) ? (oldValue - 1) : 0
    }

    /**
     * @summary Creates a `Neo.state.Provider` instance, passing the owning `windowId` default without triggering a pending `windowId` getter.
     * @param {Neo.state.Provider|Object|null} value    Incoming provider instance, class, config object, or `null`
     * @param {Neo.state.Provider|null}        oldValue Previous provider instance
     * @returns {Neo.state.Provider|null}
     * @protected
     */
    beforeSetStateProvider(value, oldValue) {
        oldValue?.destroy();

        if (value) {
            let me            = this,
                windowId      = Object.hasOwn(me[configSymbol], 'windowId') ? me[configSymbol].windowId : me.windowId,
                defaultValues = {component: me};

            if (windowId != null) {
                defaultValues.windowId = windowId
            }

            if (me.modelData) {
                defaultValues.data = me.modelData
            }

            return ClassSystemUtil.beforeSetInstance(value, 'Neo.state.Provider', defaultValues)
        }

        return null
    }

    /**
     * @summary Tears the component down, its render flight first, for classic and functional components alike.
     * With `updateParentVdom` the component first leaves its parent's vdom, and so the real DOM.
     * @param {Boolean} [updateParentVdom=false] true to remove the component from the parent vdom => real dom
     * @param {Boolean} [silent=false] true to edit the parent vdom without an update (useful for destroying multiple child items in a row)
     */
    destroy(updateParentVdom=false, silent=false) {
        let {id, parent, parentId, vnode} = this;

        if (updateParentVdom && parentId) {
            if (parentId === 'document.body') {
                Neo.applyDeltas(this.windowId, {action: 'removeNode', id: this.vdom.id})
            } else {
                let parentVdom = parent.vdom;

                VDomUtil.removeVdomChild(parentVdom, this.vdom.id);
                parent[silent ? '_vdom' : 'vdom'] = parentVdom
            }
        }

        // Destruction is a complete render-flight cancellation boundary, here because VdomLifecycle registers the
        // flights for both component families (classic and functional):
        // 1. Settle every promise parked on this component's flight (the initiator's public
        //    promiseUpdate AND merged children) with the house destroy sentinel — and remove the
        //    callback entry itself, or it leaks forever (executeCallbacks never fires for a dead
        //    owner).
        // 2. Release the in-flight registry entry: a lingering one makes every ancestor update
        //    yield to it forever (nothing can ever settle it — the reply targets a dead
        //    component), silently freezing the ancestor's delta stream.
        // 3. Re-trigger ancestors already queued behind this component — exactly once.
        VDomUpdate.rejectCallbacks(id, Neo.isDestroyed);
        VDomUpdate.unregisterInFlightUpdate(id);
        VDomUpdate.triggerPostUpdates(id);

        this.removeDomEvents();
        this.unregisterFromLocaleProvider();
        ComponentManager.unregister(this);
        this.localeProvider = null; // triggers destroy() only when owned
        this.stateProvider  = null; // triggers destroy()
        super.destroy();

        // The parent's stored vnode must stop naming a component the registry no longer knows, while the
        // DOM node stays until the parent's next update removes it: kept as the vnode it last rendered
        updateParentVdom && parent?.vnode && VNodeUtil.unlinkRetiredReferences(parent.vnode, {[id]: vnode})
    }

    /**
     * @param {String|null} value
     * @returns {String|null|undefined} `undefined` for a direction that the locale provider has written
     * @protected
     */
    getAuthoredDir(value) {
        return value === this.#attributeLocaleProvider?.getAppliedAttributes(this)?.dir ? undefined : value
    }

    /**
     * @param {String|null} value
     * @returns {String|null|undefined} `undefined` for a language that the locale provider has written
     * @protected
     */
    getAuthoredLang(value) {
        return value === this.#attributeLocaleProvider?.getAppliedAttributes(this)?.lang ? undefined : value
    }

    /**
     * Find an instance stored inside a config via optionally passing a ntype.
     * Returns this[configName] or the closest parent component with a match.
     * Used by getController(), getStateProvider() & getLocaleProvider()
     * @param {String} configName
     * @param {String} [ntype]
     * @returns {Neo.core.Base|null}
     */
    getConfigInstanceByNtype(configName, ntype) {
        let current = this,
            slow    = this,
            step    = false;

        while (current) {
            let config = current[configName];

            if (config && (!ntype || ntype === config.ntype)) {
                return config
            }

            let next = current.parentComponent;

            if (!next && current.parentId && current.parentId !== 'document.body') {
                next = current.parent || Neo.get(current.parentId)
            }

            if (!next) {
                return null
            }

            if (next === current) {
                console.error('Circular parent reference detected', current.id);
                return null
            }

            current = next;

            if (step) {
                slow = slow.parentComponent || (
                    slow.parentId && slow.parentId !== 'document.body'
                        ? (slow.parent || Neo.get(slow.parentId))
                        : null
                );

                if (slow === current) {
                    return null
                }
            }

            step = !step
        }

        return null
    }

    /**
     * Returns this component's `localeProvider`, the closest ancestor component's `localeProvider`,
     * or a linked companion opener's `localeProvider` reached via `stateProvider.parent`.
     * @param {String} [ntype]
     * @returns {Neo.localization.Provider|null}
     */
    getLocaleProvider(ntype) {
        let me       = this,
            provider = me.getConfigInstanceByNtype('localeProvider', ntype);

        if (provider) {
            return provider
        }

        if (Neo.isUsingStateProviders) {
            let stateProvider = me.getStateProvider?.(),
                seen          = new Set();

            while (stateProvider && !seen.has(stateProvider)) {
                seen.add(stateProvider);

                let ownerComponent = stateProvider.component;

                if (ownerComponent && ownerComponent !== me) {
                    provider = ownerComponent.getConfigInstanceByNtype?.('localeProvider', ntype);

                    if (provider) {
                        return provider
                    }
                }

                stateProvider = stateProvider.parent
            }
        }

        return null
    }

    /**
     * Convenience shortcut
     * @param args
     * @returns {*}
     */
    getState(...args) {
        return this.getStateProvider().getData(...args)
    }

    /**
     * Returns this.stateProvider or the closest parent stateProvider.
     * Without a stateProvider of its own, a component stays with the one it found first, also after a move.
     * @param {String} [ntype]
     * @returns {Neo.state.Provider|null}
     */
    getStateProvider(ntype) {
        if (!Neo.isUsingStateProviders) {
            return null
        }

        let me = this,
            provider;

        if (!ntype) {
            provider = me[closestProvider];

            if (provider) {
                return provider
            }
        }

        provider = me.getConfigInstanceByNtype('stateProvider', ntype);

        if (!ntype) {
            me[closestProvider] = provider
        }

        return provider
    }

    /**
     * @summary What of this component brings theme sheets: the component, and the parts it holds which are none
     * themselves. It appears once all these sheets are there.
     * @returns {Neo.core.Base[]}
     * @protected
     */
    getThemedParts() {
        return [this]
    }

    /**
     * @param args
     */
    initConfig(...args) {
        super.initConfig(...args);
        this.getStateProvider()?.createBindings(this)
    }

    /**
     * Marks this component as participating via VDOM `i18n` declarations and ensures registration
     * in its owning locale provider's `Set<Component>`.
     * @protected
     */
    markVdomI18n() {
        let me = this;

        if (!me.hasVdomI18n) {
            me.hasVdomI18n = true
        }

        me.syncLocaleRegistration()
    }

    /**
     * Synchronizes locale provider registration once all construction configs have applied.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncLocaleRegistration()
    }

    /**
     * Hook invoked by the owning `Neo.localization.Provider` when locale, catalogs, or overrides change.
     * Subclasses override this seam to update reactive widget configs (`labelText`, `placeholderText`, `tooltip`);
     * by default, schedules a VDOM update when this component carries VDOM `i18n` declarations.
     * @param {Object} payload Locale change payload (`{dir, locale, oldLocale, provider, reason}`)
     * @protected
     */
    onLocaleChange(payload) {
        let me = this;

        if (me.hasVdomI18n && me.vnodeInitialized) {
            me.update()
        }
    }

    /**
     * Captures scroll events from the main thread and syncs the logical vnode state.
     *
     * **Performance / Hot Path Note:**
     * Scroll events fire continuously. We explicitly check the most common scrolling targets
     * (the component's root, its wrapper, or its items root) in O(1) time before falling back
     * to `VNodeUtil.getById`. A full `getById` recursive tree traversal is extremely expensive
     * (O(N) where N is all DOM nodes) and will lock up the App Worker during fast scrolling
     * on complex components like Grids.
     *
     * @param {Object} data
     */
    onScrollCapture(data) {
        let me = this,
            vnode;

        if (me.vnode) {
            let targetId = data.target.id;

            // Fast Path 1: Target is the root node itself
            if (me.vnode.id === targetId) {
                vnode = me.vnode;
            }
            // Fast Path 2: Target is the logical vnode root (e.g. GridBody scroll container)
            else if (me.id === targetId) {
                // me.getVnodeRoot() returns the node assigned me.id by ensureStableIds
                let vnodeRoot = me.getVnodeRoot();
                if (vnodeRoot && vnodeRoot.id === targetId) {
                    vnode = vnodeRoot;
                }
            }
            // Fast Path 3: Target is the designated items container
            else if (me.getVnodeItemsRoot) {
                let itemsRoot = me.getVnodeItemsRoot();
                if (itemsRoot && itemsRoot.id === targetId) {
                    vnode = itemsRoot;
                }
            }

            // Fallback: Expensive full tree traversal
            if (!vnode) {
                vnode = VNodeUtil.getById(me.vnode, targetId);
            }

            if (vnode) {
                // Directly updating the persistent vnode state (plain object).
                // This does not trigger a VDOM update, but ensures the state is preserved
                // for future re-renders (e.g. unmount/remount).
                vnode.scrollTop  = data.scrollTop;
                vnode.scrollLeft = data.scrollLeft
            }
        }
    }

    /**
     * @summary Applies multiple config changes in one ref-counted silent batch and returns a promise settling with the update cycle.
     * Change multiple configs at once, ensuring that all afterSet methods get all new assigned values.
     * When nested inside an outer silent scope, `promiseUpdate()` parks its callback on the pending cycle without
     * triggering an extra render so the inner promise still resolves after the outer render completes.
     * @param {Object}  [values={}]     Config and field values to apply
     * @param {Boolean} [silent=false]  True suppresses the trailing VDOM flush
     * @returns {Promise<*>}
     */
    set(values={}, silent=false) {
        let
            me        = this,
            wasHidden = me.hidden;

        me.setSilent(values);

        if (!silent && me.needsVdomUpdate) {
            if (wasHidden && !me.hidden) {
                me.show?.(); // show() is not part of the abstract base class
                return Promise.resolve()
            }

            return me.promiseUpdate()
        }

        return Promise.resolve()
    }

    /**
     * @summary Applies multiple config changes inside a ref-counted silent VDOM scope that always balances in `finally`.
     * A silent version of set(), which does not trigger a vdom update at the end.
     * Useful for batching multiple config changes.
     * @param {Object} [values={}] Config and field values to apply
     */
    setSilent(values={}) {
        let me = this;

        me.silentVdomUpdate = true;

        try {
            super.set(values)
        } finally {
            !me.isDestroyed && (me.silentVdomUpdate = false)
        }
    }

    /**
     * Convenience shortcut
     * @param args
     */
    setState(...args) {
        this.getStateProvider().setData(...args)
    }

    /**
     * Synchronizes derived root `lang` and `dir` attributes for this component through the owning
     * locale provider instance, clearing previously applied attributes when switching or detaching.
     * @param {Neo.localization.Provider|null} provider Active locale owner, or `null` to clear derived attributes
     * @param {Object}                         [options={}]
     * @param {Boolean}                        [options.silent=false] True applies updates without triggering a VDOM flush
     * @protected
     */
    syncLocaleAttributes(provider, options={}) {
        let me           = this,
            prevProvider = me.#attributeLocaleProvider,
            nextProvider = provider && !provider.isDestroyed ? provider : null,
            prevDir      = me.dir,
            prevLang     = me.lang;

        if (prevProvider && prevProvider !== nextProvider) {
            me.#attributeLocaleProvider = null;
            prevProvider.clearTargetLocaleAttributes(me, nextProvider ? {silent: true} : options)
        }

        if (nextProvider) {
            me.#attributeLocaleProvider = nextProvider;
            nextProvider.syncTargetLocaleAttributes(me, options)
        }

        if (!options.silent && me.mounted && !me.needsVdomUpdate && (me.lang !== prevLang || me.dir !== prevDir)) {
            me.update()
        }
    }

    /**
     * Synchronizes this component's membership in its current owning locale provider's `Set<Component>`
     * and mirrors the owner's `lang` and effective `dir` when rendered outside its DOM root, optionally
     * cascading through owned descendants (including detached overlays) on reparenting or provider swaps.
     * @param {Boolean} [cascade=false] True to re-synchronize all owned descendant components as well
     * @protected
     */
    syncLocaleRegistration(cascade=false) {
        let me                 = this,
            isLocalized        = Boolean(me.localized || me.hasVdomI18n),
            needsAttributeSync = Boolean(
                me.parentId === 'document.body' ||
                me.floating ||
                me.localeProvider ||
                me.#attributeLocaleProvider
            ),
            resolvedProvider   = (!me.isDestroyed && !me.isDestroying && (isLocalized || needsAttributeSync))
                ? me.getLocaleProvider()
                : null,
            validProvider      = resolvedProvider && !resolvedProvider.isDestroyed
                ? resolvedProvider
                : null,
            nextProvider       = isLocalized ? validProvider : null,
            prevProvider       = me.#registeredLocaleProvider;

        if (prevProvider && prevProvider !== nextProvider) {
            prevProvider.unregisterComponent(me);
            me.#registeredLocaleProvider = null
        }

        if (nextProvider && nextProvider !== prevProvider) {
            nextProvider.registerComponent(me);
            me.#registeredLocaleProvider = nextProvider
        }

        if (needsAttributeSync && !me.isDestroyed && !me.isDestroying) {
            let nextAttrProvider = validProvider?.isLocaleAttributeTarget(me) ? validProvider : null;

            me.syncLocaleAttributes(nextAttrProvider)
        }

        if (isLocalized && !me.isDestroying && !me.isDestroyed) {
            let lastOwner = me.#resolvedLocaleOwner;

            me.#resolvedLocaleOwner = nextProvider;

            if (lastOwner !== undefined && lastOwner !== nextProvider && me.isConstructed) {
                me.onLocaleChange({
                    dir     : nextProvider?.getEffectiveDir() ?? null,
                    locale  : nextProvider?.getLocale() ?? (Catalog.normalizeLocale(Neo.config.locale) || 'en'),
                    provider: nextProvider,
                    reason  : 'owner'
                })
            }
        }

        if (cascade && !me.isDestroyed) {
            let queue   = [...ComponentManager.getOwnedChildren(me)],
                visited = new Set([me]),
                child;

            while (queue.length > 0) {
                child = queue.shift();

                if (!child || child.isDestroyed || visited.has(child)) {
                    continue
                }

                visited.add(child);
                child.syncLocaleRegistration?.(false);
                queue.push(...ComponentManager.getOwnedChildren(child))
            }
        }
    }

    /**
     * Translates `key` through this component's owning `Neo.localization.Provider` (falling back to
     * `Neo.localization.Catalog` when unattached), applying this component's `i18nOverrides` (Level 1)
     * and owning class `static i18n` defaults (Level 6). Opts this component into provider notifications.
     * @param {String} key               Message identifier
     * @param {Object} [paramsOrOptions] Named `{param}` map, or an options object recognized when it carries
     *                                   `params`, `default`, `override`, `overrides`, `ownerDefaults`, or `fallback`
     *                                   (pass auxiliary options such as `owner` alongside one of them, e.g. `{owner, params}`)
     * @returns {String}
     */
    t(key, paramsOrOptions) {
        let me           = this,
            provider     = me.getLocaleProvider(),
            resolvedOpts = Neo.isObject(paramsOrOptions) && (
                Object.hasOwn(paramsOrOptions, 'params') ||
                Object.hasOwn(paramsOrOptions, 'default') ||
                Object.hasOwn(paramsOrOptions, 'override') ||
                Object.hasOwn(paramsOrOptions, 'overrides') ||
                Object.hasOwn(paramsOrOptions, 'ownerDefaults') ||
                Object.hasOwn(paramsOrOptions, 'fallback')
            )
                ? {...paramsOrOptions}
                : {params: paramsOrOptions ?? null},
            overrides    = me.i18nOverrides || resolvedOpts.overrides
                ? {...me.i18nOverrides, ...resolvedOpts.overrides}
                : null;

        if (!me.localized) {
            me._localized = true
        }

        me.syncLocaleRegistration();

        let formatOpts = {
            ...resolvedOpts,
            overrides,
            owner        : resolvedOpts.owner ?? me.className ?? me.id ?? null,
            ownerDefaults: resolvedOpts.ownerDefaults ?? me.constructor.i18n ?? null
        };

        return provider ? provider.format(key, formatOpts) : Catalog.format(key, formatOpts)
    }

    /**
     * Serializes the component into a JSON-compatible object.
     * Extends the core.Base serialization with component-specific properties.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            appName       : me.appName,
            bind          : me.bind ? Object.keys(me.bind) : null,
            dir           : me.dir,
            lang          : me.lang,
            localeProvider: me.localeProvider?.toJSON(),
            mounted       : me.mounted,
            parentId      : me.parentId,
            stateProvider : me.stateProvider?.toJSON(),
            windowId      : me.windowId
        }
    }

    /**
     * Detaches this component from whichever locale provider currently tracks it.
     * @protected
     */
    unregisterFromLocaleProvider() {
        let me           = this,
            provider     = me.#registeredLocaleProvider,
            attrProvider = me.#attributeLocaleProvider;

        if (provider) {
            me.#registeredLocaleProvider = null;
            provider.unregisterComponent(me)
        }

        if (attrProvider) {
            me.#attributeLocaleProvider = null;
            attrProvider.detachAttributeTarget(me)
        }
    }

    /**
     * @summary Convenience shortcut for Neo.manager.Component.up, for classic and functional components alike.
     * @param {Object|String} config
     * @returns {Neo.component.Abstract|null} The matching instance or null
     */
    up(config) {
        return ComponentManager.up(this.id, config)
    }
}

/**
 * Fires after `focusEnter`, `focusLeave` or `focusMove`, with the same data.
 * @event focusChange
 * @param {Object}             data
 * @param {Neo.component.Base} data.component
 * @param {Object[]}           [data.oldPath] Not after `focusEnter`
 * @param {Object[]}           [data.path]    Not after `focusLeave`
 */

/**
 * Fires when the focus enters the component, its children included.
 * @event focusEnter
 * @param {Object}             data
 * @param {Neo.component.Base} data.component
 * @param {Object[]}           data.path            The DOM nodes the focus is in, from the inside out
 * @param {Object}             [data.relatedTarget] The node which lost the focus
 */

/**
 * Fires when the focus leaves the component, its children included. When it moves on to another component, `oldPath`
 * holds the nodes it is in now and `relatedTarget` the node which lost it.
 * @event focusLeave
 * @param {Object}             data
 * @param {Neo.component.Base} data.component
 * @param {Object[]}           data.oldPath         The DOM nodes the focus was in, from the inside out
 * @param {Object}             [data.relatedTarget] The node which got the focus, if any
 */

/**
 * Fires when the focus moves between two children of the component, on the closest component around both.
 * @event focusMove
 * @param {Object}             data
 * @param {Neo.component.Base} data.component
 * @param {Object[]}           data.oldPath   The DOM nodes the focus was in, from the inside out
 * @param {Object[]}           data.path      The DOM nodes it is in now
 */

export default Neo.setupClass(Abstract);
