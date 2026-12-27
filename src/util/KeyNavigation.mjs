import Base      from '../core/Base.mjs';
import Blueprint from '../core/Blueprint.mjs';
import NeoArray  from '../util/Array.mjs';

/**
 * @summary Calls a handler when a given key is pressed in a component, as its `keys` config sets it up.
 *
 * {@link Neo.component.Base} creates it from `keys`, such as `keys: {Enter: 'onEnter'}`, where a string names a method
 * of the component. Set `keys` when you create the component, and add more later with {@link #add}. Arrow and space
 * keys are written `Up`, `Down`, `Left`, `Right` and `Space`.
 * @class Neo.util.KeyNavigation
 * @extends Neo.core.Base
 */
class KeyNavigation extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.KeyNavigation'
         * @protected
         */
        className: 'Neo.util.KeyNavigation',
        /**
         * @member {String} ntype='keynav'
         * @protected
         */
        ntype: 'keynav',
        /**
         * Internally stores the component id inside _component
         * @member {Neo.component.Base|null} component_=null
         * @reactive
         */
        component_: null,
        /**
         * Set this to true in case the keydown event is supposed to bubble upwards inside the component tree
         * @member {Boolean} keyDownEventBubble=false
         */
        keyDownEventBubble: false,
        /**
         * @member {Array|null} keys_=null
         * @reactive
         */
        keys_: null,
        /**
         * The keydown listener descriptor {@link #register} added to the owner component, kept so
         * {@link #unregister} can remove the exact matching entry.
         * @member {Object|null} registeredKeydownListener=null
         * @protected
         */
        registeredKeydownListener: null
    }

    add(value) {
        this._keys.push(...this.parseKeys(value))
    }

    /**
     * @protected
     * @returns {Neo.component.Base}
     */
    beforeGetComponent() {
        return Neo.getComponent(this._component)
    }

    /**
     * @param {Neo.component.Base} value
     * @protected
     * @returns {String} the component id
     */
    beforeSetComponent(value) {
        return value?.id
    }

    /**
     * Calls {@link #unregister} before the instance is torn down.
     */
    destroy() {
        this.unregister();
        super.destroy()
    }

    /**
     * @param {Object|null} config The `keys` config of a component
     * @returns {Boolean}
     * @protected
     */
    matchesConfig(config) {
        return Blueprint.matches(this.toConfig(), config)
    }

    /**
     * @param {Object} data
     */
    onKeyDown(data) {
        // Chrome's auto-fill triggers a keydown event carrying no key, so guard on its presence.
        // A destroyed instance has no keys left, and a late keydown must not throw.
        if (data.key && Array.isArray(this.keys)) {
            let me           = this,
                upperCaseKey = data.key.toUpperCase(),
                scope;

            upperCaseKey = me.parseUpperCaseKey(upperCaseKey);

            me.keys.forEach(key => {
                scope = Neo.isString(key.scope) ? Neo.get?.(key.scope) : key.scope;

                if (key.key.toUpperCase() === upperCaseKey) {
                    if (Neo.isFunction(key.fn)) {
                        key.fn.apply(scope, [data, me.component])
                    } else {
                        // A string scope can resolve to undefined when its instance is gone.
                        scope?.[key.fn]?.apply(scope, [data, me.component])
                    }
                }
            })
        }
    }

    /**
     * @param {Object} value
     * @returns {Object}
     */
    parseKeys(value) {
        if (!Array.isArray(value)) {
            let componentId = this._component,
                keyArray    = [];

            if (componentId) {
                Object.entries(value).forEach(([key, val]) => {
                    if (key !== 'scope') {
                        keyArray.push({
                            fn   : val,
                            key,
                            scope: value.scope || componentId // todo: support VCs later on
                        })
                    }
                });

                value = keyArray
            }
        }

        return value
    }

    /**
     * Replaces specific key names, e.g. " " => SPACE
     * @param {String} key
     * @protected
     * @returns {String}
     */
    parseUpperCaseKey(key) {
        switch (key) {
            case ' ':
                key = 'SPACE';
                break
            case 'ARROWDOWN':
                key = 'DOWN';
                break
            case 'ARROWLEFT':
                key = 'LEFT';
                break
            case 'ARROWRIGHT':
                key = 'RIGHT';
                break
            case 'ARROWUP':
                key = 'UP';
                break
        }

        return key
    }

    /**
     * @param {Neo.component.Base} component
     */
    register(component) {
        let me       = this,
            listener = {
                keydown: {
                    bubble: me.keyDownEventBubble,
                    fn    : me.onKeyDown,
                    scope : me
                }
            };

        me.component = component;
        me.keys      = me.parseKeys(me.keys);

        component.addDomListeners(listener);

        me.registeredKeydownListener = listener
    }

    /**
     * Remove a key listener using the same config used when creating it
     * @param {Object} config
     */
    removeKey(config) {
        let me   = this,
            keys = me._keys,
            i    = 0,
            len  = keys.length,
            key;

        for (; i < len; i++) {
            key = keys[i];

            if (Neo.isEqual(key, config)) {
                NeoArray.remove(keys, key);
                break
            }
        }
    }

    /**
     * Remove multiple key listeners passing an array of config items
     * @param {Array} items
     */
    removeKeys(items) {
        Array.isArray(items) && items.forEach(item => this.removeKey(item))
    }

    /**
     * @summary Says the keys the way the `keys` config of a component takes them, such as `{Enter: 'onEnter'}`.
     *
     * A key with the id of another instance came from there, such as a selection model, and comes back with it. For a
     * key with another object as its scope, data has no word.
     * @param {Object} [options] See {@link Neo.core.Base#toConfig}
     * @returns {Object|undefined}
     */
    toConfig(options) {
        let {_component, _keys, component} = this,
            keys                           = _keys;

        if (Neo.isArray(keys)) {
            keys = Object.fromEntries(keys
                .filter(({scope}) => scope === _component || !Neo.isString(scope))
                .map(({fn, key, scope}) => [key, scope === _component || scope === component ? fn : Neo.emptyFn]))
        }

        return Blueprint.toData(keys, options)
    }

    /**
     * Removes the keydown listener {@link #register} added to the owner component. Safe to call
     * repeatedly, and a no-op when nothing was registered or the component cannot remove listeners.
     */
    unregister() {
        let me        = this,
            component = me.component,
            listener  = me.registeredKeydownListener;

        if (listener && component && !component.isDestroyed) {
            component.removeDomListeners?.(listener)
        }

        me.registeredKeydownListener = null
    }

    /**
     * Serializes the KeyNavigation into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            component: me.serializeConfig(me.component),
            keys     : me.serializeConfig(me.keys)
        }
    }
}

export default Neo.setupClass(KeyNavigation);
