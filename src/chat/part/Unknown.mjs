import Catalog        from '../../localization/Catalog.mjs';
import Component      from '../../component/Base.mjs';
import {isDescriptor} from '../../core/ConfigSymbols.mjs';

/**
 * @summary Fallback renderer for unregistered chat message part types.
 *
 * Displays the part's raw `type` label inside an accessible disclosure button and renders the formatted
 * JSON payload on demand, collapsed by default. Toggling {@link #expanded} fires `expandedChange` so
 * {@link Neo.chat.MessageView} can preserve open state across pooled row reuse.
 *
 * @class Neo.chat.part.Unknown
 * @extends Neo.component.Base
 */
class Unknown extends Component {
    /**
     * @member {Object} i18n English defaults and translator context for fallback part disclosure labels.
     */
    static i18n = {
        'neo.chat.part.unknown.label': {
            context: 'Summary label on the disclosure button of an unregistered chat message part; {type} is the raw part type string',
            default: 'Part: {type}',
            params : ['type']
        },
        'neo.chat.part.unknown.toggleCollapse': {
            context: 'Action hint shown on an expanded unregistered chat message part disclosure button',
            default: 'Hide JSON'
        },
        'neo.chat.part.unknown.toggleExpand': {
            context: 'Action hint shown on a collapsed unregistered chat message part disclosure button',
            default: 'Show JSON'
        },
        'neo.chat.part.unknown.unnamedType': {
            context: 'Fallback type label when an unregistered chat message part has no type string',
            default: 'unknown'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.part.Unknown'
         * @protected
         */
        className: 'Neo.chat.part.Unknown',
        /**
         * @member {String} ntype='chat-part-unknown'
         * @protected
         */
        ntype: 'chat-part-unknown',
        /**
         * @member {String[]} baseCls=['neo-chat-part-unknown']
         * @protected
         */
        baseCls: ['neo-chat-part-unknown'],
        /**
         * True reveals the formatted raw JSON payload beneath the disclosure header.
         * @member {Boolean} expanded_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        expanded_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * Unregistered message part rendered by this component.
         * @member {Object|null} part_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Owning message record reference for context.
         * @member {Object|null} record={[isDescriptor]: true, blueprint: false, value: null}
         */
        record: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'button', 'aria-expanded': 'false', cls: ['neo-chat-part-unknown-toggle'], type: 'button', cn: [
                {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-part-unknown-chevron']},
                {tag: 'span', cls: ['neo-chat-part-unknown-label']},
                {tag: 'span', cls: ['neo-chat-part-unknown-hint']}
            ]},
            {tag: 'pre', cls: ['neo-chat-part-unknown-body'], removeDom: true, cn: [
                {tag: 'code', cls: ['neo-chat-part-unknown-code']}
            ]}
        ]}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click   : me.onToggleClick,
            delegate: '.neo-chat-part-unknown-toggle',
            scope   : me
        })
    }

    /**
     * @summary Updates disclosure DOM state and fires `expandedChange` on runtime toggles.
     * @param {Boolean} value    New expanded state
     * @param {Boolean} oldValue Previous expanded state
     * @protected
     */
    afterSetExpanded(value, oldValue) {
        let me       = this,
            expanded = Boolean(value);

        me.toggleCls('neo-expanded', expanded);

        if (me.isConstructed) {
            me.syncVdom()
        }

        if (oldValue !== undefined) {
            me.fire('expandedChange', {
                component: me,
                expanded,
                part     : me.part,
                record   : me.record
            })
        }
    }

    /**
     * @summary Updates the rendered type label and JSON preview when the part changes.
     * @param {Object|null} value    New part object
     * @param {Object|null} oldValue Previous part object
     * @protected
     */
    afterSetPart(value, oldValue) {
        if (this.isConstructed) {
            this.syncVdom()
        }
    }

    /**
     * @summary Serializes a part object into pretty-printed JSON for inspection without throwing on circular data.
     * @param {Object|null} part Message part object
     * @returns {String}
     * @protected
     */
    formatPart(part) {
        if (part === null || part === undefined) {
            return ''
        }

        try {
            return JSON.stringify(part, null, 2)
        } catch {
            return String(part)
        }
    }

    /**
     * @summary Returns the display type name for the current part.
     * @param {Object|null} part Message part object
     * @returns {String}
     * @protected
     */
    getPartTypeLabel(part) {
        let type = part?.type;

        return typeof type === 'string' && type.length > 0
            ? type
            : this.t('neo.chat.part.unknown.unnamedType')
    }

    /**
     * @summary Populates initial disclosure labels once construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncVdom()
    }

    /**
     * @summary Re-resolves localized disclosure labels when the owning locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncVdom()
        }
    }

    /**
     * @summary Toggles the collapsed/expanded state when the disclosure button is activated.
     * @protected
     */
    onToggleClick() {
        this.expanded = !this.expanded
    }

    /**
     * @summary Synchronizes the disclosure header, ARIA attributes, and raw JSON body in VDOM.
     * @protected
     */
    syncVdom() {
        let me         = this,
            expanded   = Boolean(me.expanded),
            root       = me.getVdomRoot(),
            toggleNode = root.cn[0],
            bodyNode   = root.cn[1],
            bodyId     = `${me.id}__body`,
            typeLabel  = me.getPartTypeLabel(me.part);

        toggleNode['aria-expanded'] = String(expanded);
        toggleNode.cn[1].text       = me.t('neo.chat.part.unknown.label', {type: typeLabel});
        toggleNode.cn[2].text       = me.t(expanded
            ? 'neo.chat.part.unknown.toggleCollapse'
            : 'neo.chat.part.unknown.toggleExpand'
        );

        bodyNode.id        = bodyId;
        bodyNode.removeDom = !expanded;

        if (expanded) {
            toggleNode['aria-controls'] = bodyId;
            bodyNode.cn[0].text         = me.formatPart(me.part)
        } else {
            delete toggleNode['aria-controls'];
            bodyNode.cn[0].text = ''
        }

        me.update()
    }
}

/**
 * Fires when this fallback part is expanded or collapsed.
 * @event expandedChange
 * @param {Object}               data
 * @param {Neo.chat.part.Unknown} data.component
 * @param {Boolean}              data.expanded
 * @param {Object|null}          data.part
 * @param {Object|null}          data.record
 */

Catalog.registerDefaults(Unknown.i18n, 'Neo.chat.part.Unknown');
export default Neo.setupClass(Unknown);
