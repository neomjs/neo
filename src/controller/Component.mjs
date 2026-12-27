import Base              from './Base.mjs';
import {isDescriptor}    from '../core/ConfigSymbols.mjs';
import {resolveCallback} from '../util/Function.mjs';

/**
 * @summary Holds the event handlers of a view, and finds its components, state and stores.
 *
 * Extend it and set your class as the `controller` of a component. When a listener or handler in that view is a string,
 * the method of this name runs: from the component itself, this controller, or the next controller above. Use
 * {@link #getReference} for a component with a `reference`, {@link #getStore}, {@link #getState} and {@link #setState}
 * for the state provider, and override {@link #onComponentConstructed} to start.
 *
 * @class Neo.controller.Component
 * @extends Neo.controller.Base
 */
class Component extends Base {
    static config = {
        /**
         * @member {String} className='Neo.controller.Component'
         * @protected
         */
        className: 'Neo.controller.Component',
        /**
         * @member {String} ntype='component-controller'
         * @protected
         */
        ntype: 'component-controller',
        /**
         * @member {Neo.component.Base|null} component={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        component: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Explicit parent controller override. When `null`, {@link #getParent} resolves the closest ancestor controller dynamically.
         * @member {Neo.controller.Component|null} parent_={[isDescriptor]: true, blueprint: 'reference', value: null}
         * @reactive
         */
        parent_: {[isDescriptor]: true, blueprint: 'reference', value: null},
        /**
         * @member {Object} references={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        references: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {String|null} windowId={[isDescriptor]: true, blueprint: false, value: null}
         */
        windowId: {[isDescriptor]: true, blueprint: false, value: null}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me          = this,
            {component} = me;

        me.references = {};

        if (component.isConstructed) {
            me.onComponentConstructed()
        } else {
            component.on('constructed', () => {
                me.onComponentConstructed()
            }, me, {once: true})
        }
    }

    /**
     * @summary Resolves the handler scope on the component, this controller, or its dynamic parent controller chain.
     * @param {String}                  handlerName Method name to resolve
     * @param {Neo.component.Base|null} [component] Component to check before walking the controller chain
     * @returns {Neo.controller.Component|Boolean|null}
     */
    getHandlerScope(handlerName, component) {
        let me = this,
            handlerCb;

        if (component) {
            // Look for this function *name* first in the Component itself.
            // If we find it, return true so calling code knows not to continue to search.
            handlerCb = resolveCallback(handlerName, component);

            // Handler fn is resolved in the Component or its own parent chain.
            // Return a status indicating that we do not need an early binding
            if (handlerCb.fn) {
                return true
            }
        }

        return Neo.isFunction(me[handlerName]) ?
            me : me.getParent()?.getHandlerScope(handlerName) || null
    }

    /**
     * @summary Returns the explicit `parent` override or resolves the closest ancestor component's controller dynamically.
     * @returns {Neo.controller.Component|null}
     */
    getParent() {
        return this.parent || this.component?.parent?.getController() || null
    }

    /**
     * todo: update changed references (e.g. container.remove() then container.add() using the same key)
     * @param {String} name
     * @returns {*}
     */
    getReference(name) {
        let me        = this,
            component = me.references[name];

        if (!component) {
            component = me.component.down({reference: name});

            if (component) {
                me.references[name] = component
            }
        }

        return component || null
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
     * sameLevelOnly=false will return the closest stateProvider inside the component parent tree,
     * in case there is none on the same level.
     * @param {Boolean} [sameLevelOnly=false]
     */
    getStateProvider(sameLevelOnly=false) {
        let {component} = this;
        return sameLevelOnly ? component.stateProvider : component.getStateProvider()
    }

    /**
     * Convenience shortcut for accessing state.Provider based data.Stores
     * @param {String} key
     * @returns {Neo.data.Store}
     */
    getStore(key) {
        return this.getStateProvider().getStore(key)
    }

    /**
     * Override this method inside your view controllers as a starting point in case you need references
     * (instead of using onConstructed() inside your controller)
     */
    onComponentConstructed() {}

    /**
     * Will get called by component.Base: destroy() in case the component has a reference config
     * @param {Neo.component.Base} component
     */
    removeReference(component) {
        let me           = this,
            {references} = me,
            key;

        for (key in references) {
            if (component === references[key]) {
                delete references[key];
                break
            }
        }

        me.getParent()?.removeReference(component)
    }

    /**
     * Convenience shortcut
     * @param args
     */
    setState(...args) {
        this.getStateProvider().setData(...args)
    }
}

export default Neo.setupClass(Component);
