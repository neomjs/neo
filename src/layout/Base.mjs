import Base           from '../core/Base.mjs';
import NeoArray       from '../util/Array.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary The base class for all other layouts, usable directly to create a container without a layout.
 * @class Neo.layout.Base
 * @extends Neo.core.Base
 */
class Layout extends Base {
    static config = {
        /**
         * @member {String} className='Neo.layout.Base'
         * @protected
         */
        className: 'Neo.layout.Base',
        /**
         * @member {String} ntype='layout-base'
         * @protected
         */
        ntype: 'layout-base',
        /**
         * The name of the App this layout belongs to
         * @member {String|null} appName_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        appName_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The id of the Container instance this layout is bound to
         * @member {String|null} containerId={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        containerId: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * A layout specific CSS selector which gets added to Container the layout is bound to.
         * @member {String|null} containerCls_=null
         * @protected
         * @reactive
         */
        containerCls_: null,
        /**
         * Identifier for all classes that extend layout.Base
         * @member {Boolean} isLayout=true
         * @protected
         */
        isLayout: true,
        /**
         * @member {Number|null} windowId_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        windowId_: {[isDescriptor]: true, blueprint: false, value: null}
    }

    /**
     * @returns {Neo.container.Base|null}
     */
    get container() {
        let {containerId} = this;

        // the instance might not be registered yet
        return Neo.getComponent(containerId) || Neo.get(containerId)
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        value && Neo.currentWorker.insertThemeFiles(value, this.__proto__)
    }

    /**
     * Placeholder method
     * @param {Neo.component.Base} item
     * @param {Number} index
     * @protected
     */
    applyChildAttributes(item, index) {}

    /**
     * @summary Adds `containerCls` to the bound container's `wrapperCls`, logging and returning early if detached.
     * @param {Boolean} silent=false
     * @protected
     */
    applyRenderAttributes(silent=false) {
        let me                        = this,
            {container, containerCls} = me;

        if (!container) {
            Neo.logError(me.className + ': applyRenderAttributes -> container not yet created', me.containerId);
            return
        }

        if (containerCls) {
            container[silent ? 'setSilent' : 'set']({wrapperCls: NeoArray.add(container.wrapperCls, containerCls)})
        }
    }

    /**
     * @summary The styles this layout writes into its container. {@link Neo.core.Base#toConfig} leaves them out.
     * @returns {Object}
     * @protected
     */
    getContainerStyle() {
        return {}
    }

    /**
     * @summary The styles this layout gives to an item that brings none of its own. {@link Neo.core.Base#toConfig} leaves
     * them out.
     * @param {Neo.component.Base} item
     * @returns {Object}
     * @protected
     */
    getItemStyle(item) {
        return {}
    }

    /**
     * Returns the container stateProvider or its closest parent stateProvider
     * @param {String} [ntype]
     * @returns {Neo.state.Provider|null}
     */
    getStateProvider(ntype) {
        return this.container.getStateProvider(ntype)
    }

    /**
     * Applies all class configs to this instance
     * @param {Object} config
     * @param {Boolean} [preventOriginalConfig] True prevents the instance from getting an originalConfig property
     */
    initConfig(config, preventOriginalConfig) {
        super.initConfig(config, preventOriginalConfig);

        let me = this;

        me.bind && me.container.getStateProvider()?.createBindings(me)
    }

    /**
     * Placeholder method
     * @param {Neo.component.Base} item
     * @param {Number} index
     * @protected
     */
    removeChildAttributes(item, index) {}

    /**
     * @summary Removes `containerCls` from the bound container's `wrapperCls`, logging and returning early if detached.
     * @protected
     */
    removeRenderAttributes() {
        let me                        = this,
            {container, containerCls} = me;

        if (!container) {
            Neo.logError(me.className + ': removeRenderAttributes -> container not yet created', me.containerId);
            return
        }

        if (containerCls) {
            container.wrapperCls = NeoArray.remove(container.wrapperCls, containerCls)
        }
    }

    /**
     * @summary Applies multiple layout configs inside a balanced container silent-VDOM scope and returns a promise settling with the container's update cycle.
     * Change multiple configs at once, ensuring that all afterSet methods get all new assigned values.
     * @param {Object}  [values={}]    Config and field values to apply
     * @param {Boolean} [silent=false] True suppresses the trailing container VDOM flush
     * @returns {Promise<*>}
     */
    set(values={}, silent=false) {
        let {container} = this;

        if (!container) {
            super.set(values);
            return Promise.resolve()
        }

        container.silentVdomUpdate = true;

        try {
            super.set(values)
        } finally {
            !container.isDestroyed && (container.silentVdomUpdate = false)
        }

        if (silent || !container.needsVdomUpdate) {
            return Promise.resolve()
        } else {
            return container.promiseUpdate()
        }
    }

    /**
     * Convenience shortcut calling set() with the silent flag
     * @param {Object} values={}
     */
    setSilent(values={}) {
        return this.set(values, true)
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            appName     : me.appName,
            containerCls: me.containerCls,
            containerId : me.containerId,
            windowId    : me.windowId
        }
    }
}

export default Neo.setupClass(Layout);
