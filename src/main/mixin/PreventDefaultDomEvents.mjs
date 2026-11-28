import Base from '../../core/Base.mjs';

const disabledInputKeys         = {},
      preventClickTargets       = [],
      preventContextmenuTargets = [],
      preventDefaultChords      = new Map(),
      preventDefaultKeys        = {};

/**
 * @summary Manages main-thread native browser default cancellation for keys, scoped keychords,
 * disabled input characters, and pointer click/contextmenu target classes on `Neo.main.DomEvents`.
 *
 * The App Worker registers target ids, keychords, or target classes ahead of user input so native
 * browser defaults (`F1` help, `Ctrl/Cmd+K` omnibar focus, `Tab` traversal, context menus) can be
 * cancelled synchronously on the main thread while still forwarding normalized DOM events to the worker.
 *
 * @class Neo.main.mixin.PreventDefaultDomEvents
 * @extends Neo.core.Base
 */
class PreventDefaultDomEvents extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.mixin.PreventDefaultDomEvents'
         * @protected
         */
        className: 'Neo.main.mixin.PreventDefaultDomEvents'
    }

    /**
     * @summary Returns the registered click-prevention class list.
     * @returns {String[]}
     */
    static getPreventClickTargets() {
        return preventClickTargets
    }

    /**
     * @summary Returns the registered contextmenu-prevention class list.
     * @returns {String[]}
     */
    static getPreventContextmenuTargets() {
        return preventContextmenuTargets
    }

    /**
     * @summary Checks whether `key` is blocked from mutating the input element `targetId`.
     * @param {String} targetId Target DOM element id
     * @param {String} key      `KeyboardEvent.key` value
     * @returns {Boolean}
     */
    static hasDisabledInputKey(targetId, key) {
        return Boolean(disabledInputKeys[targetId]?.includes(key))
    }

    /**
     * @summary Checks whether `event` matches any active document-wide keychord registered via
     * {@link #registerPreventDefaultChords}.
     * @param {KeyboardEvent} event Native browser keyboard event
     * @returns {Boolean}
     */
    static hasMatchingPreventDefaultChord(event) {
        let chord, chords, keyLower, modOk;

        if (preventDefaultChords.size === 0 || typeof event.key !== 'string') {
            return false
        }

        keyLower = event.key.toLowerCase();

        for (chords of preventDefaultChords.values()) {
            for (chord of chords) {
                modOk = chord.ctrlOrMeta
                    ? (event.ctrlKey || event.metaKey)
                    : (Boolean(chord.ctrlKey) === Boolean(event.ctrlKey) && Boolean(chord.metaKey) === Boolean(event.metaKey));

                if (
                    modOk &&
                    Boolean(chord.altKey) === Boolean(event.altKey) &&
                    Boolean(chord.shiftKey) === Boolean(event.shiftKey) &&
                    String(chord.key).toLowerCase() === keyLower
                ) {
                    return true
                }
            }
        }

        return false
    }

    /**
     * @summary Checks whether `event` matches a node-scoped {@link #registerPreventDefaultKeys} entry or
     * a document-wide {@link #registerPreventDefaultChords} scope.
     * @param {String}        preventId Resolved target id (`'document.body'` or element `id`)
     * @param {KeyboardEvent} event     Native browser keyboard event
     * @returns {Boolean}
     */
    static hasPreventDefaultKeyOrChord(preventId, event) {
        return Boolean(preventDefaultKeys[preventId]?.includes(event.key)) || this.hasMatchingPreventDefaultChord(event)
    }

    /**
     * @summary Registers characters whose native input insertion is suppressed on `data.id`.
     * @param {Object}   data       Registration payload
     * @param {String[]} data.chars Blocked character values
     * @param {String}   data.id    Target input element id
     */
    registerDisabledInputChars(data) {
        disabledInputKeys[data.id] = data.chars
    }

    /**
     * @summary Cancels the browser default for matching document-wide keychords under `scopeId` while still
     * forwarding the `keydown` event to the App Worker, without overwriting other scopes or {@link #registerPreventDefaultKeys}.
     * @param {Object}   data         Registration payload
     * @param {Object[]} data.chords  Keychord descriptors (`{key, ctrlOrMeta?, ctrlKey?, metaKey?, altKey?, shiftKey?}`)
     * @param {String}   data.scopeId Unique registration scope identifier
     */
    registerPreventDefaultChords(data) {
        data?.scopeId && Array.isArray(data.chords) && preventDefaultChords.set(data.scopeId, data.chords)
    }

    /**
     * @summary Cancels the browser default of `keys` while the node `id` is the keydown target, while still
     * delivering the `keydown` event to the App Worker.
     * @param {Object}   data      Registration payload
     * @param {String}   data.id   Target element id or `'document.body'`
     * @param {String[]} data.keys `KeyboardEvent.key` values
     */
    registerPreventDefaultKeys(data) {
        preventDefaultKeys[data.id] = data.keys
    }

    /**
     * @summary Registers CSS class names whose `click` or `contextmenu` browser defaults should be cancelled.
     * @param {Object}          data      Registration payload
     * @param {String[]|String} data.cls  Target CSS class name(s)
     * @param {String}          data.name Event name (`'click'` or `'contextmenu'`)
     */
    registerPreventDefaultTargets(data) {
        let preventArray = data.name === 'click'
            ? preventClickTargets
            : (data.name === 'contextmenu' ? preventContextmenuTargets : null);

        if (!Array.isArray(data.cls)) {
            data.cls = [data.cls]
        }

        preventArray && data.cls.forEach(cls => {
            !preventArray.includes(cls) && preventArray.push(cls)
        })
    }

    /**
     * @summary Releases disabled input characters previously registered on `data.id`.
     * @param {Object} data    Unregistration payload
     * @param {String} data.id Target input element id
     */
    unregisterDisabledInputChars(data) {
        delete disabledInputKeys[data.id]
    }

    /**
     * @summary Releases a scoped keychord registration added via {@link #registerPreventDefaultChords}.
     * @param {Object} data         Unregistration payload
     * @param {String} data.scopeId Unique registration scope identifier
     */
    unregisterPreventDefaultChords(data) {
        data?.scopeId && preventDefaultChords.delete(data.scopeId)
    }

    /**
     * @summary Releases node-scoped `preventDefault` keys previously registered on `data.id`.
     * @param {Object} data    Unregistration payload
     * @param {String} data.id Target element id or `'document.body'`
     */
    unregisterPreventDefaultKeys(data) {
        delete preventDefaultKeys[data.id]
    }
}

export default Neo.setupClass(PreventDefaultDomEvents);
