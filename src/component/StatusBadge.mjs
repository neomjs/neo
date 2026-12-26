import {isDescriptor} from '../core/ConfigSymbols.mjs';
import Base           from './Base.mjs';
import NeoArray       from '../util/Array.mjs';

/**
 * @summary Compact status indicator pairing a semantic state class with optional glyphs and text.
 *
 * Uses the deep-merged {@link #states} preset map with direct reactive overrides for {@link #text},
 * {@link #iconCls}, and {@link #trailingIconCls} (`false`/`''` hides a glyph; `null` restores preset).
 * @class Neo.component.StatusBadge
 * @extends Neo.component.Base
 */
class StatusBadge extends Base {
    static config = {
        /**
         * @member {String} className='Neo.component.StatusBadge'
         * @protected
         */
        className: 'Neo.component.StatusBadge',
        /**
         * @member {String} ntype='status-badge'
         * @protected
         */
        ntype: 'status-badge',
        /**
         * @member {String[]} baseCls=['neo-status-badge']
         * @protected
         */
        baseCls: ['neo-status-badge'],
        /**
         * Explicit leading glyph CSS class(es); `null` falls back to preset, `false`/`''` hides.
         * @member {String|String[]|Boolean|null} iconCls_=null
         * @reactive
         */
        iconCls_: null,
        /**
         * Semantic state key mapped to `neo-state-<state>` and {@link #states}.
         * @member {String|null} state_='neutral'
         * @reactive
         */
        state_: 'neutral',
        /**
         * Deep-merged state preset map (`{iconCls, text, trailingIconCls}`).
         * @member {Object} states_
         * @reactive
         */
        states_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                alert  : {iconCls: 'fa fa-triangle-exclamation', text: 'Alert'},
                error  : {iconCls: 'fa fa-xmark',                text: 'Error'},
                info   : {iconCls: 'fa fa-info',                 text: 'Info'},
                neutral: {iconCls: 'fa fa-circle',               text: 'Neutral'},
                success: {iconCls: 'fa fa-check',                text: 'Success'}
            }
        },
        /**
         * Explicit trailing glyph CSS class(es); `null` falls back to preset, `false`/`''` hides.
         * @member {String|String[]|Boolean|null} trailingIconCls_=null
         * @reactive
         */
        trailingIconCls_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'span', cls: ['neo-state-glyph'], 'aria-hidden': 'true', removeDom: true},
            {tag: 'span', cls: ['neo-state-text'],  removeDom: true},
            {tag: 'span', cls: ['neo-state-glyph'], 'aria-hidden': 'true', removeDom: true}
        ]}
    }

    /**
     * @member {String[]} #iconTokens=[]
     * @private
     */
    #iconTokens = []
    /**
     * @member {String[]} #trailingIconTokens=[]
     * @private
     */
    #trailingIconTokens = []

    /**
     * @param {String|String[]|Boolean|null} value
     * @param {String|String[]|Boolean|null} oldValue
     * @protected
     */
    afterSetIconCls(value, oldValue) {
        let me = this;

        me.#iconTokens = me.syncIconNode({
            node     : me.getIconNode(),
            oldTokens: me.#iconTokens,
            value    : me.resolveIcon(value, 'iconCls')
        });
        me.update()
    }

    /**
     * @summary Updates the semantic state class and refreshes preset-derived slots in one VDOM update.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetState(value, oldValue) {
        let me = this;

        me.syncDisplay(true);

        if (oldValue || value) {
            me.removeAddCls(oldValue ? `neo-state-${oldValue}` : [], value ? `neo-state-${value}` : [])
        } else {
            me.update()
        }
    }

    /**
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetStates(value, oldValue) {
        this.syncDisplay()
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetText(value, oldValue) {
        let me = this;

        me.syncTextNode();
        me.update()
    }

    /**
     * @param {String|String[]|Boolean|null} value
     * @param {String|String[]|Boolean|null} oldValue
     * @protected
     */
    afterSetTrailingIconCls(value, oldValue) {
        let me = this;

        me.#trailingIconTokens = me.syncIconNode({
            node     : me.getTrailingIconNode(),
            oldTokens: me.#trailingIconTokens,
            value    : me.resolveIcon(value, 'trailingIconCls')
        });
        me.update()
    }

    /**
     * @summary Deep-merges runtime `states` updates onto the existing map while preserving built-in presets.
     * @param {Object|null} value
     * @param {Object|undefined} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetStates(value, oldValue) {
        if (oldValue && value) {
            return Neo.mergeConfig(oldValue, value, 'deep')
        }

        return value ?? Neo.clone(this.constructor.config.states, true)
    }

    /**
     * @returns {Object}
     */
    getIconNode() {
        return this.getVdomRoot().cn[0]
    }

    /**
     * @returns {Object}
     */
    getLabelNode() {
        return this.getVdomRoot().cn[1]
    }

    /**
     * @returns {Object}
     */
    getTrailingIconNode() {
        return this.getVdomRoot().cn[2]
    }

    /**
     * @summary Normalizes a string or array of icon CSS class tokens into a flat non-empty token array.
     * @param {String|String[]|Boolean|null} value
     * @returns {String[]}
     * @protected
     */
    normalizeIconTokens(value) {
        if (!value) {
            return []
        }

        if (Array.isArray(value)) {
            return value.flatMap(item => typeof item === 'string' ? item.trim().split(/\s+/) : []).filter(Boolean)
        }

        return typeof value === 'string' ? value.trim().split(/\s+/).filter(Boolean) : []
    }

    /**
     * @summary Resolves an icon slot value against the active state preset (`false`/`''` suppresses preset; `null` falls back).
     * @param {String|String[]|Boolean|null} explicitValue
     * @param {String} presetKey
     * @returns {String|String[]|null}
     * @protected
     */
    resolveIcon(explicitValue, presetKey) {
        if (explicitValue === false || explicitValue === '') {
            return null
        }

        if (explicitValue != null) {
            return explicitValue
        }

        return this.states?.[this.state]?.[presetKey] ?? null
    }

    /**
     * @summary Synchronizes both glyph nodes and the text node, optionally suppressing the trailing `update()` call.
     * @param {Boolean} [silent=false]
     * @protected
     */
    syncDisplay(silent=false) {
        let me = this;

        me.#iconTokens = me.syncIconNode({
            node     : me.getIconNode(),
            oldTokens: me.#iconTokens,
            value    : me.resolveIcon(me.iconCls, 'iconCls')
        });
        me.#trailingIconTokens = me.syncIconNode({
            node     : me.getTrailingIconNode(),
            oldTokens: me.#trailingIconTokens,
            value    : me.resolveIcon(me.trailingIconCls, 'trailingIconCls')
        });
        me.syncTextNode();

        if (!silent) {
            me.update()
        }
    }

    /**
     * @summary Replaces class tokens on a glyph VNode and hides it when no tokens remain.
     * @param {Object} data
     * @param {Object} data.node
     * @param {String[]} data.oldTokens
     * @param {String|String[]|Boolean|null} data.value
     * @returns {String[]}
     * @protected
     */
    syncIconNode({node, oldTokens, value}) {
        let nextTokens = this.normalizeIconTokens(value).filter(token => token !== 'neo-state-glyph');

        oldTokens.length > 0 && NeoArray.remove(node.cls, oldTokens);

        if (nextTokens.length === 0) {
            node.removeDom = true
        } else {
            node.removeDom = false;
            NeoArray.add(node.cls, nextTokens)
        }

        return nextTokens
    }

    /**
     * @summary Updates `.neo-state-text` from explicit `text` or the active state's preset label.
     * @protected
     */
    syncTextNode() {
        let me        = this,
            labelNode = me.getLabelNode(),
            resolved  = me.text !== null ? me.text : (me.states?.[me.state]?.text ?? '');

        labelNode.text      = resolved;
        labelNode.removeDom = !resolved
    }
}

export default Neo.setupClass(StatusBadge);
