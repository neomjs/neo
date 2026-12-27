import Base          from '../core/Base.mjs';
import CoreBlueprint from '../core/Blueprint.mjs';

/**
 * @summary Tells what somebody wrote into a component's configs from what the Engine keeps in the same place.
 *
 * A component adds its own classes to `cls`, layouts write into `wrapperStyle`, and a container hands its theme down.
 * {@link Neo.core.Base#toConfig} leaves all of that out, since it comes back by itself when the component is built again.
 *
 * Each `getAuthored<Key>()` cleans one config, see {@link Neo.core.Base#getBlueprintValue}. A class that adds a class
 * name without the `neo-` prefix overrides {@link #getStateCls}.
 * @class Neo.mixin.Blueprint
 * @extends Neo.core.Base
 */
class Blueprint extends Base {
    static config = {
        /**
         * @member {String} className='Neo.mixin.Blueprint'
         * @protected
         */
        className: 'Neo.mixin.Blueprint'
    }

    /**
     * @param {String[]|null} value
     * @returns {String[]|undefined}
     * @protected
     */
    getAuthoredCls(value) {
        return this.withoutEngineCls('cls', value)
    }

    /**
     * @summary The DOM listeners somebody passed in, and those which name their handler.
     * A listener with a function that nobody passed in was registered by the component's own class.
     * @param {Object[]|null} value
     * @returns {Object[]|undefined}
     * @protected
     */
    getAuthoredDomListeners(value) {
        let getFunctions = listener => Object.values(listener || {}).map(item => item?.fn || item).filter(Neo.isFunction),
            written      = [this.originalConfig?.domListeners].flat().flatMap(getFunctions);

        return value?.filter(listener => getFunctions(listener).every(fn => written.includes(fn)))
    }

    /**
     * @param {Object|null} value
     * @returns {Object|undefined}
     * @protected
     */
    getAuthoredStyle(value) {
        // `hideMode: 'visibility'` hides a component with a style
        return this.withoutEngineStyles({engine: this._hidden ? {visibility: 'hidden'} : {}, key: 'style', value})
    }

    /**
     * @param {String|null} value
     * @returns {String|null|undefined} `undefined` for a theme that came from the container
     * @protected
     */
    getAuthoredTheme(value) {
        return this.ownsTheme === false ? undefined : value
    }

    /**
     * @summary The markup somebody gave to a component that has none of its own.
     * It comes without generated ids, and without what other configs write into the root.
     * @param {Object} value
     * @returns {Object|undefined}
     * @protected
     */
    getAuthoredVdom(value) {
        let me = this,
            data, style;

        // A plain component has no structure, so whatever stands in its vdom was put there. Other classes draw their own.
        if (me.className !== 'Neo.component.Base' && !me.originalConfig?.vdom) {
            return
        }

        data  = me.removeGeneratedIds(Neo.clone(value, true, true));
        style = Object.entries(data.style || {}).filter(([name, item]) =>
            me._style?.[name] !== item && me._wrapperStyle?.[name] !== item);

        data = Object.fromEntries(Object.entries({...data, style: Object.fromEntries(style)}).filter(([key, item]) =>
            key !== 'cls' && key !== 'removeDom' && !CoreBlueprint.isBlank(item) && !(me.isConfig(key) && me[`_${key}`] === item)));

        return CoreBlueprint.isBlank(data) ? undefined : data
    }

    /**
     * @param {String[]|null} value
     * @returns {String[]|undefined}
     * @protected
     */
    getAuthoredWrapperCls(value) {
        return this.withoutEngineCls('wrapperCls', value)
    }

    /**
     * @summary The wrapper style without what the class, `style` and both layouts write there: the one of the parent
     * and the component's own.
     * @param {Object|null} value
     * @returns {Object|undefined}
     * @protected
     */
    getAuthoredWrapperStyle(value) {
        let me = this;

        return me.withoutEngineStyles({
            engine: {
                ...me.constructor.config._vdom?.style,
                ...me.parent?.layout?.getItemStyle(me),
                ...me._layout?.getContainerStyle(),
                ...me._style
            },
            key: 'wrapperStyle',
            value
        })
    }

    /**
     * @summary The defaults of the class, with those of the slot in the parent container on top.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let slot = this.parent?.getSlotDefaults?.(this);

        return super.getBlueprintBaseline(slot ?
            {...slot, className: CoreBlueprint.resolveClass(slot)?.prototype.className, ...config} : config)
    }

    /**
     * @summary Adds `vdom`, which is no config, and leaves out what a binding writes: `bind` says more than the value.
     * @returns {String[]}
     * @protected
     */
    getBlueprintKeys() {
        let bound = this._bind || {};

        return [...new Set([...super.getBlueprintKeys(), 'vdom'])].filter(key => !Object.hasOwn(bound, key))
    }

    /**
     * @summary The class names without the `neo-` prefix that this class adds to `cls` by itself, in whatever state.
     * @returns {String[]}
     * @protected
     */
    getStateCls() {
        return []
    }

    /**
     * @summary Removes the ids that a node got from its component or from the vdom engine. They are new ones next time.
     * @param {Object} node Gets changed
     * @returns {Object}
     * @protected
     */
    removeGeneratedIds(node) {
        let me = this;

        if (node.id === me.id || node.id?.startsWith(`${me.id}__`) || node.id?.startsWith('neo-vnode-')) {
            delete node.id
        }

        node.cn?.forEach(child => {
            Neo.isObject(child) && me.removeGeneratedIds(child)
        });

        return node
    }

    /**
     * @summary The class names somebody wrote into a config. One that was passed in stays in any case.
     * @param {String}        key
     * @param {String[]|null} value
     * @returns {String[]|undefined}
     * @protected
     */
    withoutEngineCls(key, value) {
        let me      = this,
            own     = [...me.baseCls || [], ...me.getStateCls()],
            written = [me.originalConfig?.[key], me.constructor.config[key]].flat();

        return value?.filter(name => written.includes(name) || !name.startsWith('neo-') && !own.includes(name))
    }

    /**
     * @summary The styles somebody wrote into a config. One that was passed in stays in any case, and a default style
     * that is gone counts as `null`.
     * @param {Object}      data
     * @param {Object}      data.engine The styles which the Engine writes into the same config
     * @param {String}      data.key
     * @param {Object|null} data.value
     * @returns {Object|undefined}
     * @protected
     */
    withoutEngineStyles({engine, key, value}) {
        let me       = this,
            defaults = me.constructor.config[key] || {},
            written  = me.originalConfig?.[key]   || {},
            styles   = Object.keys({...defaults, ...value})
                .map(name => [name, value?.[name] ?? null])
                .filter(([name, item]) =>
                    item !== (defaults[name] ?? null) && (Object.hasOwn(written, name) || item !== engine[name]));

        return styles.length > 0 ? Object.fromEntries(styles) : undefined
    }
}

export default Neo.setupClass(Blueprint);
