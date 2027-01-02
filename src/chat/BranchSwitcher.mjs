import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';

/**
 * @summary Inline previous/next version stepper bound to {@link Neo.chat.Branches} for switching sibling message versions.
 *
 * Composes keyed `previous`, `label`, and `next` slots using `[mergeFrom]` (`previousConfig`, `labelConfig`,
 * `nextConfig`) without overriding `createItems()`. Stays hidden whenever the referenced message has at most
 * one sibling version, updates reactively as virtualized {@link Neo.chat.MessageRows} recycles rows across
 * different messages, and supports keyboard navigation (`Enter`, `Space`, `ArrowLeft`, `ArrowRight`) while
 * preserving focus inside the switcher when reaching either boundary.
 *
 * @class Neo.chat.BranchSwitcher
 * @extends Neo.container.Base
 */
class BranchSwitcher extends Container {
    /**
     * Canonical English defaults and translator context owned by `Neo.chat.BranchSwitcher`.
     * @member {Object.<String, {context: String, default: String, params?: String[]}>} i18n
     * @static
     */
    static i18n = {
        'neo.chat.branchSwitcher.ariaLabel': {
            context: 'Accessible group label for the message version switcher control',
            default: 'Message versions'
        },
        'neo.chat.branchSwitcher.next': {
            context: 'Accessible name for the button that displays the next version of a chat message',
            default: 'Next version'
        },
        'neo.chat.branchSwitcher.previous': {
            context: 'Accessible name for the button that displays the previous version of a chat message',
            default: 'Previous version'
        },
        'neo.chat.branchSwitcher.version': {
            context: 'Visible and spoken label showing the currently displayed message version out of all versions',
            default: 'Version {current} of {total}',
            params : ['current', 'total']
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.BranchSwitcher'
         * @protected
         */
        className: 'Neo.chat.BranchSwitcher',
        /**
         * @member {String} ntype='chat-branch-switcher'
         * @protected
         */
        ntype: 'chat-branch-switcher',
        /**
         * @member {String[]} baseCls=['neo-chat-branch-switcher','neo-container']
         */
        baseCls: ['neo-chat-branch-switcher', 'neo-container'],
        /**
         * {@link Neo.chat.Branches} instance providing sibling version metadata and path selection.
         * Reactive so pooled message views update seamlessly when bound or swapped.
         * @member {Neo.chat.Branches|null} branches_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        branches_: {
            [isDescriptor]: true,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Hidden by default until {@link #branches} reports more than one sibling for {@link #messageId}.
         * @member {Boolean} hidden=true
         * @reactive
         */
        hidden: true,
        /**
         * Keyed child slots (`previous`, `label`, `next`) customizable declaratively via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                previous: {
                    [mergeFrom]: 'previousConfig',
                    baseCls    : ['neo-chat-branch-switcher-button', 'neo-chat-branch-switcher-previous', 'neo-button'],
                    handler    : 'up.onPreviousClick',
                    module     : Button,
                    reference  : 'previous',
                    weight     : 10
                },
                label: {
                    [mergeFrom]: 'labelConfig',
                    baseCls    : ['neo-chat-branch-switcher-label'],
                    module     : Component,
                    reference  : 'label',
                    tag        : 'span',
                    weight     : 20
                },
                next: {
                    [mergeFrom]: 'nextConfig',
                    baseCls    : ['neo-chat-branch-switcher-button', 'neo-chat-branch-switcher-next', 'neo-button'],
                    handler    : 'up.onNextClick',
                    module     : Button,
                    reference  : 'next',
                    weight     : 30
                }
            }
        },
        /**
         * Deep-merged configuration overrides applied to the `label` slot via `[mergeFrom]`.
         * Construction-time config read when the child is created.
         * @member {Object|null} labelConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        labelConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Object} layout={align:'center',ntype:'hbox'}
         */
        layout: {
            align: 'center',
            ntype: 'hbox'
        },
        /**
         * Participates in its owning locale provider's `Set<Component>` registry.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Identifier of the message whose sibling versions this switcher controls.
         * Reactive because virtualized rows recycle across different message records.
         * @member {String|Number|null} messageId_=null
         * @reactive
         */
        messageId_: null,
        /**
         * Deep-merged configuration overrides applied to the `next` button slot via `[mergeFrom]`.
         * Construction-time config read when the child is created.
         * @member {Object} nextConfig={[isDescriptor]: true, clone: 'deep', merge: 'deep', value: Object}
         */
        nextConfig: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                iconCls        : 'fa fa-chevron-right',
                ui             : 'ghost',
                useRippleEffect: false
            }
        },
        /**
         * Deep-merged configuration overrides applied to the `previous` button slot via `[mergeFrom]`.
         * Construction-time config read when the child is created.
         * @member {Object} previousConfig={[isDescriptor]: true, clone: 'deep', merge: 'deep', value: Object}
         */
        previousConfig: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                iconCls        : 'fa fa-chevron-left',
                ui             : 'ghost',
                useRippleEffect: false
            }
        },
        /**
         * Semantic ARIA group role for the inline version stepper.
         * @member {String} role='group'
         * @reactive
         */
        role: 'group'
    }

    /**
     * Last localized accessible labels applied to built-in buttons so app-supplied overrides survive locale switches.
     * @member {Object} #appliedLabels={}
     * @private
     */
    #appliedLabels = {}
    /**
     * Listener descriptor registered on {@link #branches} for symmetric cleanup on swap or destroy.
     * @member {Object|null} #branchListeners=null
     * @private
     */
    #branchListeners = null
    /**
     * True once keyboard navigation listeners have been attached to this switcher.
     * @member {Boolean} #keydownWired=false
     * @private
     */
    #keydownWired = false

    /**
     * @summary Rebinds branch change listeners and refreshes stepper state when {@link #branches} changes.
     * @param {Neo.chat.Branches|null} value    Incoming branches manager
     * @param {Neo.chat.Branches|null} oldValue Previous branches manager
     * @protected
     */
    afterSetBranches(value, oldValue) {
        let me = this;

        me.unbindBranches(oldValue);

        if (value && !value.isDestroyed) {
            me.#branchListeners = {
                pathChange    : me.onBranchesChange,
                scope         : me,
                siblingsChange: me.onBranchesChange,
                updateKey     : me.onBranchesUpdateKey
            };
            value.on(me.#branchListeners);
            me.isConstructed && me.wireKeyDown()
        }

        me.isConstructed && (value || !me.hidden) && me.syncState()
    }

    /**
     * @summary Refreshes stepper visibility, label, and disabled flags when {@link #messageId} changes.
     * @param {String|Number|null} value    Incoming message id
     * @param {String|Number|null} oldValue Previous message id
     * @protected
     */
    afterSetMessageId(value, oldValue) {
        let me = this;

        if (me.isConstructed && (me.branches?.isBranched || !me.hidden)) {
            me.syncState()
        }
    }

    /**
     * @summary Removes branch listeners prior to destroying the switcher.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        this.unbindBranches(this.branches);
        super.destroy(...args)
    }

    /**
     * @summary Moves keyboard focus to the preferred stepper button (falling back to the opposite button if disabled).
     * @param {'next'|'previous'} preferred Preferred button reference to focus
     * @protected
     */
    focusStepperButton(preferred) {
        let me       = this,
            fallback = preferred === 'next' ? 'previous' : 'next',
            target   = me.getReference(preferred);

        if (!target || target.isDestroyed || target.disabled) {
            target = me.getReference(fallback)
        }

        if (target && !target.isDestroyed && !target.disabled && !me.hidden && me.mounted) {
            target.focus?.()
        }
    }

    /**
     * @summary Refreshes stepper state whenever {@link #branches} emits `pathChange` or `siblingsChange`.
     * @protected
     */
    onBranchesChange() {
        !this.isDestroyed && this.syncState()
    }

    /**
     * @summary Follows a streaming record's canonical key change in place when it matches {@link #messageId}.
     * @param {Object}        data
     * @param {String|Number} data.newKey
     * @param {String|Number} data.oldKey
     * @protected
     */
    onBranchesUpdateKey({newKey, oldKey}) {
        let me = this;

        if (!me.isDestroyed && me.messageId === oldKey) {
            me.messageId = newKey
        }
    }

    /**
     * @summary Wires keyboard navigation (`ArrowLeft` / `ArrowRight`) and initial stepper state after child creation.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        if (me.branches) {
            me.wireKeyDown();
            me.syncState()
        }
    }

    /**
     * @summary Handles `ArrowLeft` and `ArrowRight` keyboard navigation between sibling message versions.
     * @param {Object} data DOM keydown event payload
     * @protected
     */
    onKeyDown(data) {
        if (data.key === 'ArrowLeft') {
            this.step(-1, true)
        } else if (data.key === 'ArrowRight') {
            this.step(1, true)
        }
    }

    /**
     * @summary Refreshes localized version text and accessible labels when the active locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        let me = this;

        super.onLocaleChange(payload);
        !me.isDestroyed && me.isConstructed && me.syncState()
    }

    /**
     * @summary Advances to the next sibling version when the Next button is activated.
     * @param {Object} [data] Button click event payload
     */
    onNextClick(data) {
        this.step(1, data?.detail === 0)
    }

    /**
     * @summary Moves to the previous sibling version when the Previous button is activated.
     * @param {Object} [data] Button click event payload
     */
    onPreviousClick(data) {
        this.step(-1, data?.detail === 0)
    }

    /**
     * @summary Selects the sibling offset by `delta` (`-1` or `+1`) and preserves keyboard focus inside the stepper.
     * @param {Number}  delta               Direction to move (`-1` for previous, `+1` for next)
     * @param {Boolean} [preserveFocus=false] True to keep keyboard focus on a live enabled stepper button
     * @returns {Boolean} True when a different sibling was selected
     * @protected
     */
    step(delta, preserveFocus=false) {
        let me         = this,
            {branches} = me;

        if (!branches || me.messageId == null) {
            return false
        }

        let info = branches.siblings(me.messageId);

        if (info.count <= 1) {
            return false
        }

        let currentIndex = info.activeIndex >= 0
                ? info.activeIndex
                : info.items.findIndex(item => item.id === me.messageId),
            nextIndex    = currentIndex + delta;

        if (currentIndex < 0 || nextIndex < 0 || nextIndex >= info.count) {
            return false
        }

        let target    = info.items[nextIndex],
            preferred = delta > 0 ? 'next' : 'previous',
            selected  = Boolean(target && branches.select(target.id));

        if (selected) {
            me.messageId = target.id;
            me.syncState();

            if (preserveFocus || me.containsFocus) {
                me.promiseUpdate().then(() => {
                    !me.isDestroyed && me.focusStepperButton(preferred)
                })
            }
        }

        return selected
    }

    /**
     * @summary Synchronizes hidden state, localized `"Version X of Y"` text, and button disabled/ARIA attributes.
     * @protected
     */
    syncState() {
        let me         = this,
            {branches} = me,
            info       = branches && me.messageId != null ? branches.siblings(me.messageId) : null,
            count      = info?.count || 0;

        if (count <= 1) {
            me.hidden = true;
            return
        }

        let activeIndex = info.activeIndex >= 0
                ? info.activeIndex
                : Math.max(0, info.items.findIndex(item => item.id === me.messageId)),
            current     = activeIndex + 1,
            prevBtn     = me.getReference('previous'),
            nextBtn     = me.getReference('next'),
            labelCmp    = me.getReference('label'),
            prevLabel   = me.t('neo.chat.branchSwitcher.previous'),
            nextLabel   = me.t('neo.chat.branchSwitcher.next'),
            groupLabel  = me.t('neo.chat.branchSwitcher.ariaLabel'),
            versionText = me.t('neo.chat.branchSwitcher.version', {current, total: count});

        if (me.vdom['aria-label'] !== groupLabel) {
            me.vdom['aria-label'] = groupLabel
        }

        if (prevBtn && !prevBtn.isDestroyed) {
            let patch = {disabled: activeIndex <= 0};

            if (me.previousConfig?.ariaLabel === undefined && (!prevBtn.ariaLabel || prevBtn.ariaLabel === me.#appliedLabels.previous)) {
                patch.ariaLabel            = prevLabel;
                me.#appliedLabels.previous = prevLabel
            }

            prevBtn.set(patch)
        }

        if (nextBtn && !nextBtn.isDestroyed) {
            let patch = {disabled: activeIndex >= count - 1};

            if (me.nextConfig?.ariaLabel === undefined && (!nextBtn.ariaLabel || nextBtn.ariaLabel === me.#appliedLabels.next)) {
                patch.ariaLabel        = nextLabel;
                me.#appliedLabels.next = nextLabel
            }

            nextBtn.set(patch)
        }

        if (labelCmp && !labelCmp.isDestroyed) {
            labelCmp.text = versionText
        }

        me.hidden = false;
        me.update()
    }

    /**
     * @summary Unsubscribes branch listeners from `branches`.
     * @param {Neo.chat.Branches|null} branches Previously bound branches manager
     * @protected
     */
    unbindBranches(branches) {
        let me = this;

        if (branches && !branches.isDestroyed && me.#branchListeners) {
            branches.un(me.#branchListeners)
        }

        me.#branchListeners = null
    }
    /**
     * @summary Lazily attaches keyboard arrow navigation listeners once a {@link #branches} instance is bound.
     * @protected
     */
    wireKeyDown() {
        let me = this;

        if (!me.#keydownWired) {
            me.#keydownWired = true;
            me.addDomListeners({
                keydown: me.onKeyDown,
                scope  : me
            })
        }
    }
}

Catalog.registerDefaults(BranchSwitcher.i18n, 'Neo.chat.BranchSwitcher');

export default Neo.setupClass(BranchSwitcher);
