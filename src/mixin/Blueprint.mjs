import Base          from '../core/Base.mjs';
import CoreBlueprint from '../core/Blueprint.mjs';
import IdGenerator   from '../core/IdGenerator.mjs';

/**
 * The attributes that HTML and WAI-ARIA define as a list of ids
 * @type {String[]}
 */
const idLists = [
    'aria-controls', 'aria-describedby', 'aria-details', 'aria-errormessage', 'aria-flowto', 'aria-labelledby', 'aria-owns', 'for', 'headers'
];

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
     * @summary Cleans a component's own markup, or the root attributes left after a subclass removes its chrome.
     * @param {Object} value
     * @returns {Object}
     * @protected
     */
    cleanBlueprintVdom(value) {
        let me    = this,
            data  = me.removeGeneratedIds(Neo.clone(value, true, true)),
            style = Object.entries(data.style || {}).filter(([name, item]) =>
                [me._style, me._wrapperStyle, me.getEngineStyles()].every(styles => styles?.[name] !== item));

        return Object.fromEntries(Object.entries({...data, style: Object.fromEntries(style)}).filter(([key, item]) =>
            !['cls', 'id', 'removeDom'].includes(key) && !CoreBlueprint.isBlank(item) && !(me.isConfig(key) && me[`_${key}`] === item)))
    }

    /**
     * @param {String[]|null} value
     * @returns {String[]|null}
     * @protected
     */
    getAuthoredCls(value) {
        return this.withoutEngineCls('cls', value)
    }

    /**
     * @summary The DOM listeners somebody passed in, and those which name their handler.
     * A listener with a function that nobody passed in was registered by the component's own class.
     * @param {Object[]|null} value
     * @returns {Object[]|null}
     * @protected
     */
    getAuthoredDomListeners(value) {
        let getFunctions = listener => Object.values(listener || {}).map(item => item?.fn || item).filter(Neo.isFunction),
            written      = [this.originalConfig?.domListeners].flat().flatMap(getFunctions);

        return value?.filter(listener => getFunctions(listener).every(fn => written.includes(fn))) ?? null
    }

    /**
     * @summary The style without what `scrollable`, `hidden` with `hideMode: 'visibility'` and the plugins write there.
     * A plugin names the styles it writes into its owner with `getOwnerStyle()`, see {@link Neo.plugin.Popover}.
     * @param {Object|null} value
     * @returns {Object}
     * @protected
     */
    getAuthoredStyle(value) {
        let {_hidden, _plugins, _scrollable} = this,
            overflow                         = `overflow${Neo.isString(_scrollable) ? Neo.capitalize(_scrollable) : ''}`,
            plugins                          = Object.assign({}, ..._plugins?.map(plugin => plugin.getOwnerStyle?.()) || []);

        return this.withoutEngineStyles({
            engine: {...plugins, ..._hidden && {visibility: 'hidden'}, ..._scrollable && {[overflow]: 'auto'}},
            key   : 'style',
            value
        })
    }

    /**
     * @param {String|null} value
     * @returns {String|null} `null` for a theme that comes from the container, unless its items get another one
     * @protected
     */
    getAuthoredTheme(value) {
        let me = this;

        return me.ownsTheme === false && !me.parent?.getSlotDefaults?.(me)?.theme ? null : value
    }

    /**
     * @summary The markup somebody gave to a component that has none of its own, without generated ids and without what
     * other configs write into the root.
     * @param {Object} value
     * @returns {Object|undefined}
     * @protected
     */
    getAuthoredVdom(value) {
        // A plain component has no structure, so whatever stands in its vdom was put there. Other classes draw their own.
        let me = this;

        if (me.className === 'Neo.component.Base' || me.originalConfig?.vdom) {
            return me.cleanBlueprintVdom(value)
        }
    }

    /**
     * @param {String[]|null} value
     * @returns {String[]|null}
     * @protected
     */
    getAuthoredWrapperCls(value) {
        return this.withoutEngineCls('wrapperCls', value)
    }

    /**
     * @summary The wrapper style without what the class, `style` and both layouts write there: the one of the parent
     * and the component's own.
     * @param {Object|null} value
     * @returns {Object}
     * @protected
     */
    getAuthoredWrapperStyle(value) {
        let me = this,
            // With a single node, `style` is written over the wrapper style, also where it clears something
            covered = me.vdom === me.getVdomRoot() ? Object.keys(me._style || {}).map(name => [name, value?.[name] ?? null]) : [];

        return me.withoutEngineStyles({
            engine: {...me.getEngineStyles(), ...Object.fromEntries(covered)},
            key   : 'wrapperStyle',
            value
        })
    }

    /**
     * @summary The defaults of the class, with those of the slot in the parent container on top.
     *
     * The hooks of both styles say only what differs from the class, so for them a class gives nothing.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let slot     = this.parent?.getSlotDefaults?.(this),
            baseline = super.getBlueprintBaseline({
                style       : null,
                wrapperStyle: null,
                ...slot && {...slot, className: CoreBlueprint.resolveClass(slot)?.prototype.className},
                ...config
            });

        if (Neo.isString(baseline.cls))        baseline.cls        = [baseline.cls];
        if (Neo.isString(baseline.wrapperCls)) baseline.wrapperCls = [baseline.wrapperCls];

        return baseline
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
     * @summary The styles that the class, the layout of the parent and the component's own layout write into the root.
     * @returns {Object}
     * @protected
     */
    getEngineStyles() {
        let me = this;

        return {
            ...me.constructor.config._vdom?.style,
            ...me.parent?.layout?.getItemStyle(me),
            ...me._layout?.getContainerStyle()
        }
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
     * @summary Removes the ids that the Engine gave to a node and its children, and every attribute that names one, such as
     * `aria-labelledby`. They are other ones next time. Out of a list of ids, only those go.
     * @param {Object} node Gets changed
     * @returns {Object}
     * @protected
     */
    removeGeneratedIds(node) {
        let me = this;

        if (node.id === me.id) {
            delete node.id
        }

        Object.entries(node).forEach(([key, value]) => {
            if (Neo.isString(value) && key !== 'html' && key !== 'text') {
                let ids    = idLists.includes(key) ? value.split(/\s+/) : [value],
                    chosen = ids.filter(id => !IdGenerator.isGenerated(id));

                if (chosen.length === 0) {
                    delete node[key]
                } else if (chosen.length < ids.length) {
                    node[key] = chosen.join(' ')
                }
            }
        });

        node.cn?.forEach(child => {
            Neo.isObject(child) && me.removeGeneratedIds(child)
        });

        return node
    }

    /**
     * @summary The class names somebody wrote into a config. One that was passed in stays in any case.
     * @param {String}        key
     * @param {String[]|null} value
     * @returns {String[]|null}
     * @protected
     */
    withoutEngineCls(key, value) {
        let me      = this,
            own     = [...me.baseCls || [], ...me.getStateCls()],
            written = [me.originalConfig?.[key], me.constructor.config[key]].flat();

        return (Neo.isString(value) ? [value] : value)?.filter(name => written.includes(name) || !name.startsWith('neo-') && !own.includes(name)) ?? null
    }

    /**
     * @summary The styles somebody wrote into a config. One that was passed in stays in any case.
     *
     * A default style that is gone counts as `null`. The node decides whether it is gone: a new `style` without the key
     * leaves it there, see `style_` in {@link Neo.component.Base}.
     * @param {Object}      data
     * @param {Object}      data.engine The styles which the Engine writes into the same config
     * @param {String}      data.key
     * @param {Object|null} data.value
     * @returns {Object}
     * @protected
     */
    withoutEngineStyles({engine, key, value}) {
        let me       = this,
            defaults = me.constructor.config[key] || {},
            drawn    = (key === 'style' ? me.getVdomRoot() : me.vdom).style || {},
            gone     = Object.keys(defaults).filter(name => (drawn[name] ?? null) === null).map(name => [name, null]),
            written  = me.originalConfig?.[key]   || {};

        return Object.fromEntries([...gone, ...Object.entries(value || {})].filter(([name, item]) =>
            (item ?? null) !== (defaults[name] ?? null) && (Object.hasOwn(written, name) || item !== engine[name])))
    }
}

export default Neo.setupClass(Blueprint);
