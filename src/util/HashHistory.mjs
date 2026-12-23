import Base       from '../core/Base.mjs';
import Observable from '../core/Observable.mjs';

/**
 * @summary Keeps the recent route changes of each window and fires `change` for each new one.
 *
 * {@link Neo.controller.Base} listens to it and runs its route handlers. `first()`, `second()` and `getAt()` read
 * entries back, up to `maxItems` (50) per window.
 * @class Neo.util.HashHistory
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 * @singleton
 */
class HashHistory extends Base {
    /**
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.util.HashHistory'
         * @protected
         */
        className: 'Neo.util.HashHistory',
        /**
         * @member {Number} maxItems=50
         * @protected
         */
        maxItems: 50,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Storing one stack per windowId
         * @member {Object} stacks={}
         * @protected
         */
        stacks: {}
    }

    /**
     * Convenience shortcut
     * @param {Number} [windowId]
     * @returns {Object}
     */
    first(windowId) {
        return this.getAt(0, windowId)
    }

    /**
     * @param {Number} index
     * @param {Number} [windowId]
     * @returns {Number}
     */
    getAt(index, windowId) {
        return this.getStack(windowId)[index]
    }

    /**
     * @param {Number} [windowId]
     * @returns {Number}
     */
    getCount(windowId) {
        return this.getStack(windowId).length
    }

    /**
     * @summary Resolves a window's history without registering an anonymous stack on a cold read.
     * An omitted windowId selects the first known window. Before any window is known, the returned
     * empty array is not stored. Once a window is selected, its registered stack keeps its identity.
     * @param {Number|String} [windowId]
     * @returns {Object[]}
     */
    getStack(windowId) {
        let me       = this,
            {stacks} = me,
            stackId  = windowId || Object.keys(stacks)[0],
            stack    = stacks[stackId];

        if (stackId === undefined) {
            return []
        }

        if (!stack) {
            stacks[stackId] = stack = []
        }

        return stack
    }

    /**
     * @summary Pushes a route entry onto the window's history stack unless both `hashString` and `search` match top-of-stack.
     * @param {Object} data
     * @param {String} [data.appName]
     * @param {Object} data.hash
     * @param {String} data.hashString
     * @param {Object} [data.query]
     * @param {String} [data.search]
     * @param {Number|String} data.windowId
     */
    push(data) {
        let me         = this,
            {windowId} = data,
            stack      = me.getStack(windowId),
            top        = stack[0];

        if (!top || top.hashString !== data.hashString || (top.search ?? '') !== (data.search ?? '')) {
            delete data[windowId];
            stack.unshift(data);

            if (stack.length > me.maxItems) {
                stack.pop()
            }

            me.fire('change', data, stack[1] || null)
        }
    }

    /**
     * Convenience shortcut
     * @param {Number} [windowId]
     * @returns {Object}
     */
    second(windowId) {
        return this.getAt(1, windowId)
    }

    /**
     * @summary Updates the active top-of-stack entry's `fragment` in place without pushing an entry or firing `change`.
     * @param {Object} [data={}]
     * @param {String} [data.fragment]
     * @param {String} data.hashString
     * @param {Number|String} data.windowId
     * @returns {Boolean}
     */
    updateFragment({fragment, hashString, windowId} = {}) {
        const top = windowId != null ? this.first(windowId) : null;

        if (!top || top.windowId !== windowId || top.hashString !== hashString) {
            return false
        }

        if (fragment) {
            top.fragment = fragment
        } else {
            delete top.fragment
        }

        return true
    }
}

/**
 * Fires after a route entry becomes the new top of its window's history stack.
 * @event change
 * @param {Object} data The new route entry
 * @param {String} [data.appName]
 * @param {String[]} [data.appNames] The app names associated with the route report
 * @param {String} [data.fragment] The in-page fragment in pathname router mode
 * @param {Object} data.hash The parsed route values
 * @param {String} data.hashString The serialized route
 * @param {String} [data.historyKey] The browser Navigation API entry key, when available
 * @param {Object} [data.query] The parsed query values in pathname router mode
 * @param {String} [data.search] The associated search string
 * @param {Number|String} data.windowId
 * @param {Object|null} oldData The previous top route entry, or null
 */

export default Neo.setupClass(HashHistory);
