import BaseDialog                from './Base.mjs';
import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import List                      from '../list/Base.mjs';

/**
 * @summary A reusable non-modal review dialog that presents detached original, live, and proposed values
 * alongside changed prerequisites and conflict explanations, emitting scoped reviewer decisions to its owner.
 *
 * `Neo.dialog.ChangeReview` owns no live domain records and never writes to an application's Store.
 * Hosts supply an opaque `reviewId`, a detached `review` snapshot (`{status, entries, message}`), and
 * display `labels`, then handle `keepCurrent`, `revise`, `accept`, and `discard` events.
 *
 * @class Neo.dialog.ChangeReview
 * @extends Neo.dialog.Base
 */
class ChangeReview extends BaseDialog {
    /** @member {Object} i18n English defaults and translator context for status, action, and accessible strings. */
    static i18n = {
        'neo.dialog.changeReview.accept'           : {default: 'Accept', context: 'Primary action button that submits the reviewed changes for application'},
        'neo.dialog.changeReview.baseLabel'        : {default: 'Original', context: 'Label for the value captured when the proposal was created'},
        'neo.dialog.changeReview.booleanFalse'     : {default: 'false', context: 'Display text for a boolean false comparison value'},
        'neo.dialog.changeReview.booleanTrue'      : {default: 'true', context: 'Display text for a boolean true comparison value'},
        'neo.dialog.changeReview.cancel'           : {default: 'Cancel', context: 'Secondary action button that dismisses the review without applying changes'},
        'neo.dialog.changeReview.currentLabel'     : {default: 'Current', context: 'Label for the current live value in the host'},
        'neo.dialog.changeReview.dependenciesLabel': {default: 'Changed prerequisites', context: 'Heading for prerequisite fields that changed since the proposal was drafted'},
        'neo.dialog.changeReview.emptyEntries'     : {default: 'No changes to review.', context: 'Status text shown when the review contains no entries'},
        'neo.dialog.changeReview.emptyValue'       : {default: 'Not set', context: 'Display text for null, undefined, or absent comparison values'},
        'neo.dialog.changeReview.entriesLabel'     : {default: 'Proposed changes', context: 'Accessible name for the list of reviewed changes'},
        'neo.dialog.changeReview.keepCurrent'      : {default: 'Keep current', context: 'Row action button keeping the current live value for that entry'},
        'neo.dialog.changeReview.proposedLabel'    : {default: 'Proposed', context: 'Label for the proposed new value'},
        'neo.dialog.changeReview.reasonLabel'      : {default: 'Reason', context: 'Label introducing the human-readable conflict or disagreement explanation'},
        'neo.dialog.changeReview.refusalPrefix'    : {default: 'Action refused:', context: 'Visible non-color text prefix for refusal and conflict alerts'},
        'neo.dialog.changeReview.revise'           : {default: 'Revise', context: 'Row action button requesting a revision for that entry'},
        'neo.dialog.changeReview.rowActionLabel'   : {default: '{action} for {row} ({field})', context: 'Accessible name for a row-level decision button', params: ['action', 'row', 'field']},
        'neo.dialog.changeReview.statusConflict'   : {default: 'Conflicts require attention', context: 'Summary status when one or more entries disagree with live state'},
        'neo.dialog.changeReview.statusReady'      : {default: 'Ready to apply', context: 'Summary status when the review can be accepted'},
        'neo.dialog.changeReview.statusRefused'    : {default: 'Review could not be applied', context: 'Summary status when submission was refused'},
        'neo.dialog.changeReview.statusSubmitting' : {default: 'Applying review…', context: 'Summary status while an accept submission is in flight'},
        'neo.dialog.changeReview.statusUnknown'    : {default: 'Review status pending', context: 'Summary status when review state is unknown or unresolved'},
        'neo.dialog.changeReview.statusUpdated'    : {default: 'Review updated.', context: 'Polite live-region announcement when review inputs change while open'},
        'neo.dialog.changeReview.summaryPlural'    : {default: '{count} changes to review', context: 'Plural count of entries in the review summary', params: ['count']},
        'neo.dialog.changeReview.summarySingular'  : {default: '1 change to review', context: 'Singular count of entries in the review summary'},
        'neo.dialog.changeReview.title'            : {default: 'Review changes', context: 'Default dialog header title'}
    }

    static config = {
        /**
         * @member {String} className='Neo.dialog.ChangeReview'
         * @protected
         */
        className: 'Neo.dialog.ChangeReview',
        /**
         * @member {String} ntype='change-review'
         * @protected
         */
        ntype: 'change-review',
        /**
         * Consumer overrides merged into the footer actions container (`actions`).
         * @member {Object|null} actionsConfig_=null
         * @reactive
         */
        actionsConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-change-review-actions']
            }
        },
        /**
         * @member {String[]} cls=['neo-change-review']
         * @reactive
         */
        cls: ['neo-change-review'],
        /**
         * @member {Object} containerConfig
         */
        containerConfig: {
            layout: {ntype: 'vbox', align: 'stretch', gap: '12px'}
        },
        /**
         * Consumer overrides merged into the `Neo.list.Base` entries list (`entries`).
         * @member {Object|null} entriesConfig_=null
         * @reactive
         */
        entriesConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-change-review-entries']
            }
        },
        /**
         * @member {Object} headerConfig
         */
        headerConfig: {
            actions: ['close']
        },
        /**
         * Keyed child descriptors composed through `[isDescriptor]` and `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                summary: {
                    module     : Component,
                    [mergeFrom]: 'summaryConfig',
                    reference  : 'summary',
                    role       : 'status',
                    weight     : 10,
                    vdom       : {'aria-live': 'polite', cn: [
                        {tag: 'p', cls: ['neo-change-review-summary-text']},
                        {tag: 'p', cls: ['neo-change-review-announcement'], removeDom: true},
                        {tag: 'p', cls: ['neo-change-review-refusal'], role: 'alert', removeDom: true}
                    ]}
                },
                entries: {
                    module        : List,
                    [mergeFrom]   : 'entriesConfig',
                    itemsFocusable: true,
                    reference     : 'entries',
                    weight        : 20,
                    store         : {
                        model: {
                            fields: [
                                {name: 'id',            type: 'String'},
                                {name: 'comparisonKey', type: 'String'},
                                {name: 'key'},
                                {name: 'field',         type: 'String'},
                                {name: 'reviewId'},
                                {name: 'rowLabel',      type: 'String'},
                                {name: 'fieldLabel',    type: 'String'},
                                {name: 'baseText',      type: 'String'},
                                {name: 'currentText',   type: 'String'},
                                {name: 'proposedText',  type: 'String'},
                                {name: 'dependencies',  type: 'Array'},
                                {name: 'reason',        type: 'String'},
                                {name: 'hasConflict',   type: 'Boolean'}
                            ]
                        }
                    }
                },
                actions: {
                    module     : Container,
                    [mergeFrom]: 'actionsConfig',
                    layout     : {ntype: 'hbox', align: 'center', gap: '8px', pack: 'end'},
                    reference  : 'actions',
                    weight     : 30,
                    items      : {
                        cancel: {
                            module   : Button,
                            handler  : 'up.onCancelClick',
                            reference: 'cancel',
                            ui       : 'secondary',
                            weight   : 10
                        },
                        accept: {
                            module   : Button,
                            disabled : true,
                            handler  : 'up.onAcceptClick',
                            reference: 'accept',
                            ui       : 'primary',
                            weight   : 20
                        }
                    }
                }
            }
        },
        /**
         * Domain-supplied display labels (`{fields, rows, summary, title, ...}` or flat key map).
         * @member {Object} labels_
         * @reactive
         */
        labels_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {}
        },
        /**
         * Detached review payload `{status, entries, message}` owned by the host.
         * @member {Object|null} review_=null
         * @reactive
         */
        review_: null,
        /**
         * Opaque review identifier echoed in every decision event and checked against late responses.
         * @member {String|Number|null} reviewId_=null
         * @reactive
         */
        reviewId_: null,
        /**
         * Consumer overrides merged into the summary component (`summary`).
         * @member {Object|null} summaryConfig_=null
         * @reactive
         */
        summaryConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-change-review-summary']
            }
        }
    }

    /**
     * Maps row decision button DOM ids to `{decision, field, key}` for click handling and focus restoration.
     * @member {Map<String, Object>} #buttonTargetMap=new Map()
     * @private
     */
    #buttonTargetMap = new Map()
    /**
     * True after `confirmAccepted()` closes the dialog so `close()`/`hide()` does not emit `discard`.
     * @member {Boolean} #closedSuccessfully=false
     * @private
     */
    #closedSuccessfully = false
    /**
     * Guards against emitting `discard` more than once per open review session.
     * @member {Boolean} #discardEmitted=false
     * @private
     */
    #discardEmitted = false
    /**
     * True once the current review session was dismissed, rejecting late replies until reopened or replaced.
     * @member {Boolean} #dismissed=false
     * @private
     */
    #dismissed = false
    /**
     * Last focused control descriptor (`{type, decision, key, field}` or `{type, reference}`) for focus preservation.
     * @member {Object|null} #focusedTarget=null
     * @private
     */
    #focusedTarget = null
    /**
     * Guards against duplicate `accept` submissions for the active review.
     * @member {Boolean} #submitting=false
     * @private
     */
    #submitting = false

    /**
     * Refreshes labels, entry formatting, and action button text when `labels` changes.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetLabels(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncPresentation(false)
        }
    }

    /**
     * Refreshes the comparison list, summary, refusal state, and focus when `review` updates.
     * Ordinary host `review` refreshes preserve any active `#submitting` latch; only explicit
     * submission completion (`applyReviewResponse`, `confirmAccepted`) or review replacement
     * (`afterSetReviewId`) clears `#submitting`.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetReview(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.syncPresentation(true)
        }
    }

    /**
     * Resets submission/dismissal latches for a replacement review and refreshes presentation.
     * @param {String|Number|null} value
     * @param {String|Number|null} oldValue
     * @protected
     */
    afterSetReviewId(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && value !== oldValue) {
            me.#closedSuccessfully = false;
            me.#discardEmitted     = false;
            me.#dismissed          = false;
            me.#submitting         = false;

            if (me.isConstructed) {
                me.syncPresentation(true)
            }
        }
    }

    /**
     * Applies an asynchronous host response only when `reviewId` is explicitly provided and
     * matches the active, non-dismissed `reviewId`. Uncorrelated (`undefined`) or stale
     * responses are rejected without modifying or closing the dialog.
     * @param {Object}             data
     * @param {Boolean}            [data.closeOnSuccess=false] True to close as accepted when status is `'accepted'` or `'ready'`
     * @param {Object}             [data.labels]               Optional updated labels
     * @param {String}             [data.message]              Optional refusal or status message
     * @param {Object}             [data.review]               Updated review payload
     * @param {String|Number|null} data.reviewId               Required review identifier the response belongs to
     * @returns {Boolean} True when applied to the active review; false when uncorrelated, stale, or dismissed
     */
    applyReviewResponse({closeOnSuccess=false, labels, message, review, reviewId}={}) {
        let me = this;

        if (me.isDestroyed || me.isDestroying || me.#dismissed) {
            return false
        }

        if (reviewId === undefined || reviewId !== me.reviewId) {
            return false
        }

        if (closeOnSuccess && (review?.status === 'accepted' || review?.status === 'ready')) {
            return me.confirmAccepted(reviewId)
        }

        me.#submitting = false;

        let nextReview = review ? {...review} : (me.review ? {...me.review} : {entries: []});

        if (message !== undefined && nextReview.message === undefined) {
            nextReview.message = message
        }

        let updates = {review: nextReview};

        if (labels !== undefined) {
            updates.labels = labels
        }

        me.set(updates);
        return true
    }

    /**
     * Captures the currently focused control inside the dialog so reactive updates can restore it.
     * @returns {Object|null}
     * @protected
     */
    captureFocusedTarget() {
        return this.containsFocus ? this.#focusedTarget : null
    }

    /**
     * Emits `discard` once (unless closing after confirmed acceptance) and delegates to `Base.close()`.
     * @param {Boolean} [animate=!!this.animateTargetId]
     */
    close(animate=!!this.animateTargetId) {
        this.emitDiscardOnce();
        super.close(animate)
    }

    /**
     * Closes the dialog after owner-confirmed acceptance without emitting `discard`.
     * Requires an explicit `reviewId` matching the active review; uncorrelated (`undefined`)
     * or stale confirmations are ignored.
     * @param {String|Number|null} reviewId Required review identifier
     * @returns {Boolean} True when the active review was confirmed and closed
     */
    confirmAccepted(reviewId) {
        let me = this;

        if (me.isDestroyed || me.isDestroying || me.#dismissed || reviewId === undefined || reviewId !== me.reviewId) {
            return false
        }

        me.#closedSuccessfully = true;
        me.#submitting         = false;
        me.closeOrHide();
        return true
    }

    /**
     * Renders a single detached comparison entry using VDOM text nodes and keyed decision buttons.
     * @param {Object} record Detached `Neo.data.Model` presentation record
     * @param {Number} index  Row index in the list store
     * @returns {Object[]} VDOM children for the list item
     * @protected
     */
    createEntryItemContent(record, index) {
        let me           = this,
            keepId       = me.getRowActionId({decision: 'keepCurrent', field: record.field, key: record.key}),
            reviseId     = me.getRowActionId({decision: 'revise',      field: record.field, key: record.key}),
            keepText     = me.t('neo.dialog.changeReview.keepCurrent'),
            reviseText   = me.t('neo.dialog.changeReview.revise'),
            dependencies = Array.isArray(record.dependencies) ? record.dependencies : [],
            content;

        me.#buttonTargetMap.set(keepId, {decision: 'keepCurrent', field: record.field, key: record.key});
        me.#buttonTargetMap.set(reviseId, {decision: 'revise', field: record.field, key: record.key});

        content = [{
            tag: 'div',
            cls: ['neo-change-review-entry-header'],
            cn : [{
                tag : 'span',
                cls : ['neo-change-review-entry-row'],
                text: record.rowLabel
            }, {
                tag : 'span',
                cls : ['neo-change-review-entry-field'],
                text: record.fieldLabel
            }]
        }, {
            tag: 'dl',
            cls: ['neo-change-review-values'],
            cn : [{
                tag: 'div',
                cls: ['neo-change-review-value-pair'],
                cn : [
                    {tag: 'dt', text: me.t('neo.dialog.changeReview.baseLabel')},
                    {tag: 'dd', cls: ['neo-change-review-value-base'], text: record.baseText}
                ]
            }, {
                tag: 'div',
                cls: ['neo-change-review-value-pair'],
                cn : [
                    {tag: 'dt', text: me.t('neo.dialog.changeReview.currentLabel')},
                    {tag: 'dd', cls: ['neo-change-review-value-current'], text: record.currentText}
                ]
            }, {
                tag: 'div',
                cls: ['neo-change-review-value-pair'],
                cn : [
                    {tag: 'dt', text: me.t('neo.dialog.changeReview.proposedLabel')},
                    {tag: 'dd', cls: ['neo-change-review-value-proposed'], text: record.proposedText}
                ]
            }]
        }];

        if (dependencies.length) {
            content.push({
                tag: 'div',
                cls: ['neo-change-review-dependencies'],
                cn : [{
                    tag : 'span',
                    cls : ['neo-change-review-dependencies-label'],
                    text: me.t('neo.dialog.changeReview.dependenciesLabel')
                }, {
                    tag: 'ul',
                    cls: ['neo-change-review-dependencies-list'],
                    cn : dependencies.map(dep => ({
                        tag : 'li',
                        text: dep.summaryText
                    }))
                }]
            })
        }

        if (record.reason) {
            content.push({
                tag: 'p',
                cls: ['neo-change-review-reason'],
                cn : [{
                    tag : 'span',
                    cls : ['neo-change-review-reason-label'],
                    text: `${me.t('neo.dialog.changeReview.reasonLabel')}: `
                }, {
                    tag : 'span',
                    cls : ['neo-change-review-reason-text'],
                    text: record.reason
                }]
            })
        }

        content.push({
            tag: 'div',
            cls: ['neo-change-review-row-actions'],
            cn : [{
                tag         : 'button',
                type        : 'button',
                id          : keepId,
                cls         : ['neo-change-review-row-action', 'neo-button', 'neo-button-secondary'],
                'aria-label': me.t('neo.dialog.changeReview.rowActionLabel', {
                    action: keepText,
                    field : record.fieldLabel,
                    row   : record.rowLabel
                }),
                text        : keepText
            }, {
                tag         : 'button',
                type        : 'button',
                id          : reviseId,
                cls         : ['neo-change-review-row-action', 'neo-button', 'neo-button-secondary'],
                'aria-label': me.t('neo.dialog.changeReview.rowActionLabel', {
                    action: reviseText,
                    field : record.fieldLabel,
                    row   : record.rowLabel
                }),
                text        : reviseText
            }]
        });

        return content
    }

    /**
     * Retires internal button target tracking and delegates teardown to `Neo.dialog.Base`.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.#buttonTargetMap.clear();
        me.#dismissed     = true;
        me.#focusedTarget = null;
        super.destroy(...args)
    }

    /**
     * Emits a reviewer decision event carrying the active `reviewId` and optional row metadata.
     * @param {'accept'|'discard'|'keepCurrent'|'revise'} decision
     * @param {Object} [extra={}]
     * @protected
     */
    emitDecision(decision, extra={}) {
        let me = this;

        me.fire(decision, {
            decision,
            id      : me.id,
            reviewId: me.reviewId,
            ...extra
        })
    }

    /**
     * Emits `discard` at most once when the dialog is dismissed without confirmed acceptance.
     * @protected
     */
    emitDiscardOnce() {
        let me = this;

        if (me.#closedSuccessfully || me.#discardEmitted) {
            return
        }

        me.#discardEmitted = true;
        me.#dismissed      = true;
        me.emitDecision('discard')
    }

    /**
     * Protected formatter hook for displaying a prerequisite dependency transition.
     * @param {Object} dep   Dependency `{field, base, current}`
     * @param {Object} entry Parent review entry
     * @returns {String}
     * @protected
     */
    formatDependencySummary(dep, entry) {
        let me          = this,
            fieldLabel  = me.formatFieldLabel(dep?.field, entry),
            baseText    = me.formatValue(dep?.base, {entry, dependency: dep, role: 'base'}),
            currentText = me.formatValue(dep?.current, {entry, dependency: dep, role: 'current'});

        return `${fieldLabel}: ${baseText} → ${currentText}`
    }

    /**
     * Protected formatter hook for resolving a field's display label from `labels`.
     * @param {String} field Raw field name
     * @param {Object} entry Parent review entry
     * @returns {String}
     * @protected
     */
    formatFieldLabel(field, entry) {
        let labels = this.labels || {};

        return labels.fields?.[field] ?? labels[field] ?? String(field ?? '')
    }

    /**
     * Protected formatter hook for resolving a row's display label from `labels`.
     * @param {String|Number} key   Stable row key
     * @param {Object}        entry Review entry
     * @returns {String}
     * @protected
     */
    formatRowLabel(key, entry) {
        let labels = this.labels || {};

        return labels.rows?.[key] ?? entry?.rowLabel ?? String(key ?? '')
    }

    /**
     * Protected formatter hook distinguishing `0`, boolean `false`, and absent (`null`/`undefined`/`''`) values.
     * Consumers can override this in subclasses without altering decision payloads or review identity.
     * @param {*}      value   Comparison value to format
     * @param {Object} context Formatting metadata (`{entry, dependency, role}`)
     * @returns {String}
     * @protected
     */
    formatValue(value, context) {
        let me = this;

        if (value === null || value === undefined || value === '') {
            return me.t('neo.dialog.changeReview.emptyValue')
        }

        if (typeof value === 'boolean') {
            return value ? me.t('neo.dialog.changeReview.booleanTrue') : me.t('neo.dialog.changeReview.booleanFalse')
        }

        if (typeof value === 'number') {
            return String(value)
        }

        return String(value)
    }

    /**
     * Builds a collision-free composite identity for a comparison entry across `reviewId`,
     * caller-typed `key`, and `field` so typed keys (`1` vs `'1'`) and delimiter characters
     * (`::`, `_`) never collapse.
     * @param {Object}             opts
     * @param {*}                  opts.field
     * @param {*}                  opts.key
     * @param {String|Number|null} opts.reviewId
     * @returns {String}
     * @protected
     */
    getComparisonKey({field, key, reviewId}) {
        let me = this;

        return [
            me.getIdentityToken(reviewId, {typed: true}),
            me.getIdentityToken(key,      {typed: true}),
            me.getIdentityToken(field,    {typed: true})
        ].join('__')
    }

    /**
     * Encodes a value into a collision-free token, optionally prefixed with its JS type tag
     * so distinct types (`1` vs `'1'`, `null` vs `''`) remain distinct.
     * @param {*}       value
     * @param {Object}  [opts={}]
     * @param {Boolean} [opts.typed=false]
     * @returns {String}
     * @protected
     */
    getIdentityToken(value, {typed=false}={}) {
        let encoded = this.getSafeToken(value);

        if (!typed) {
            return encoded
        }

        let tag = value === null ? 'z' : typeof value;

        return `${tag}-${encoded}`
    }

    /**
     * Computes a deterministic DOM id for a row decision button keyed by dialog, typed row key, field, and decision.
     * @param {Object} opts
     * @param {String} opts.decision
     * @param {*}      opts.field
     * @param {*}      opts.key
     * @returns {String}
     * @protected
     */
    getRowActionId({decision, field, key}) {
        let me = this;

        return `${me.id}__row__${me.getIdentityToken(key, {typed: true})}__${me.getIdentityToken(field, {typed: true})}__${decision}`
    }

    /**
     * Encodes an arbitrary value into a collision-free DOM-id-safe token.
     * Escapes `_` as well as non-alphanumeric characters so `_${hex}_` never collides with literal `_`
     * and `__` never appears inside a single encoded token.
     * @param {*} value
     * @returns {String}
     * @protected
     */
    getSafeToken(value) {
        return Array.from(String(value ?? ''), char => {
            if (/^[a-zA-Z0-9-]$/.test(char)) {
                return char
            }

            return `_${char.codePointAt(0).toString(16)}_`
        }).join('')
    }

    /**
     * Emits `discard` once (unless closing after confirmed acceptance) and delegates to `Base.hide()`.
     * @param {Boolean} [animate=!!this.animateTargetId]
     * @returns {Promise<void>}
     */
    async hide(animate=!!this.animateTargetId) {
        this.emitDiscardOnce();
        return super.hide(animate)
    }

    /**
     * Emits `accept` for the active `review` when ready and guards against duplicate submissions.
     * Does not close the dialog; the owning host closes it via `confirmAccepted(reviewId)`.
     * @protected
     */
    onAcceptClick() {
        let me      = this,
            entries = me.getReference('entries');

        if (me.isDestroyed || me.isDestroying || me.#dismissed || me.#submitting || me.review?.status !== 'ready') {
            return
        }

        me.#submitting = true;
        me.syncActions();

        me.emitDecision('accept', {
            entries: entries?.store?.items.map(item => ({
                comparisonKey: item.comparisonKey,
                field        : item.field,
                key          : item.key
            })) || []
        })
    }

    /**
     * Dismisses the review without acceptance; `close()`/`hide()` emits `discard` once.
     * @protected
     */
    onCancelClick() {
        this.closeOrHide()
    }

    /**
     * Connects list rendering, delegated row actions, focus tracking, and initial detached review state.
     */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            entries = me.getReference('entries');

        if (entries) {
            if (!me.entriesConfig?.createItemContent) {
                entries.createItemContent = me.createEntryItemContent.bind(me)
            }

            entries.addDomListeners({
                click   : me.onRowActionClick,
                delegate: '.neo-change-review-row-action',
                scope   : me
            })
        }

        me.addDomListeners({
            focusin: me.onDialogFocusIn,
            scope  : me
        });

        me.syncPresentation(false)
    }

    /**
     * Tracks the last focused row decision button, list item, or footer button by stable identity.
     * @param {Object} data `focusin` DOM event payload
     * @protected
     */
    onDialogFocusIn(data) {
        let me      = this,
            entries = me.getReference('entries'),
            path    = data?.path || [];

        for (let i = 0, len = path.length; i < len; i++) {
            let nodeId    = path[i]?.id,
                rowTarget = nodeId && me.#buttonTargetMap.get(nodeId);

            if (rowTarget) {
                me.#focusedTarget = {type: 'rowAction', ...rowTarget};
                return
            }

            if (entries && nodeId) {
                let recordId = entries.getItemRecordId?.(nodeId),
                    record   = recordId && entries.store.get(recordId);

                if (record) {
                    me.#focusedTarget = {type: 'entry', field: record.field, key: record.key};
                    return
                }
            }

            if (nodeId === me.down({reference: 'accept'})?.id) {
                me.#focusedTarget = {type: 'button', reference: 'accept'};
                return
            }

            if (nodeId === me.down({reference: 'cancel'})?.id) {
                me.#focusedTarget = {type: 'button', reference: 'cancel'};
                return
            }
        }
    }

    /**
     * Refreshes all localized strings, labels, and entry text on live locale switches while preserving focus.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncPresentation(false)
        }
    }

    /**
     * Handles delegated clicks/activations on row-level `Keep current` and `Revise` buttons.
     * @param {Object} data Delegated DOM click payload
     * @protected
     */
    onRowActionClick(data) {
        let me       = this,
            targetId = data?.currentTarget,
            target   = targetId && me.#buttonTargetMap.get(targetId),
            entries  = me.getReference('entries'),
            record;

        if (!target || me.isDestroyed || me.isDestroying || me.#dismissed || me.#submitting) {
            return
        }

        record = entries?.store?.items.find(item => item.key === target.key && item.field === target.field);

        if (!record || record.reviewId !== me.reviewId) {
            return
        }

        me.emitDecision(target.decision, {
            comparisonKey: record.comparisonKey,
            field        : record.field,
            key          : record.key
        })
    }

    /**
     * Restores focus to the previously focused row action, list item, or footer button by stable identity.
     * @param {Object|null} target Focus descriptor captured prior to update
     * @protected
     */
    restoreFocusedTarget(target) {
        let me      = this,
            entries = me.getReference('entries');

        if (!target || !me.mounted || me.isDestroyed || me.isDestroying) {
            return
        }

        if (target.type === 'rowAction') {
            let buttonId = me.getRowActionId({decision: target.decision, field: target.field, key: target.key});

            if (me.#buttonTargetMap.has(buttonId) && entries?.mounted) {
                entries.focus(buttonId)
            }
        } else if (target.type === 'entry' && entries?.mounted) {
            let record = entries.store.items.find(item => item.key === target.key && item.field === target.field);

            if (record) {
                entries.focus(entries.getItemId(record.id))
            }
        } else if (target.type === 'button') {
            me.down({reference: target.reference})?.focus()
        }
    }

    /**
     * Resets visibility/dismissal latches when a hidden dialog is shown again while preserving
     * any in-flight `#submitting` state for the same `reviewId`.
     * @returns {Promise<void>}
     */
    show() {
        let me = this;

        me.#closedSuccessfully = false;
        me.#discardEmitted     = false;
        me.#dismissed          = false;
        me.syncActions();

        return super.show()
    }

    /**
     * Updates footer button labels and disables `Accept` whenever status is not `'ready'` or submission is in flight.
     * Keeps `Accept` disabled across intervening `review` refreshes and `hide()`/`show()` cycles for the same `reviewId`
     * until `applyReviewResponse`, `confirmAccepted`, or `reviewId` replacement clears `#submitting`.
     * @protected
     */
    syncActions() {
        let me           = this,
            acceptButton = me.down({reference: 'accept'}),
            cancelButton = me.down({reference: 'cancel'}),
            labels       = me.labels || {},
            canAccept    = !me.#submitting && me.review?.status === 'ready';

        acceptButton?.set({
            disabled: !canAccept,
            text    : labels.accept || me.t('neo.dialog.changeReview.accept')
        });

        cancelButton?.set({
            text: labels.cancel || me.t('neo.dialog.changeReview.cancel')
        })
    }

    /**
     * Rebuilds the list-owned detached Store records from `review.entries` and refreshes list items.
     * @protected
     */
    syncEntries() {
        let me         = this,
            entries    = me.getReference('entries'),
            rawEntries = Array.isArray(me.review?.entries) ? me.review.entries : [];

        if (!entries) {
            return
        }

        me.#buttonTargetMap.clear();

        entries.vdom['aria-label'] = me.labels?.entriesLabel || me.t('neo.dialog.changeReview.entriesLabel');
        entries.store.data = rawEntries.map(entry => {
            let {field, key}  = entry,
                comparisonKey = me.getComparisonKey({field, key, reviewId: me.reviewId}),
                dependencies  = Array.isArray(entry.dependencies) ? entry.dependencies.map(dep => ({
                    ...dep,
                    summaryText: me.formatDependencySummary(dep, entry)
                })) : [];

            return {
                id          : comparisonKey,
                comparisonKey,
                key,
                field,
                reviewId    : me.reviewId,
                rowLabel    : me.formatRowLabel(key, entry),
                fieldLabel  : me.formatFieldLabel(String(field ?? ''), entry),
                baseText    : me.formatValue(entry.base, {entry, role: 'base'}),
                currentText : me.formatValue(entry.current, {entry, role: 'current'}),
                proposedText: me.formatValue(entry.proposed, {entry, role: 'proposed'}),
                dependencies,
                reason      : typeof entry.reason === 'string' ? entry.reason : '',
                hasConflict : Boolean(entry.reason) || dependencies.length > 0
            }
        })
    }

    /**
     * Synchronizes title, summary, entries, and actions in one batched pass while preserving focus.
     * @param {Boolean} [announceChange=false]
     * @protected
     */
    syncPresentation(announceChange=false) {
        let me            = this,
            focusedTarget = me.captureFocusedTarget(),
            entries       = me.getReference('entries');

        me.title = me.labels?.title || me.t('neo.dialog.changeReview.title');
        me.syncSummary(announceChange);
        me.syncEntries();
        me.syncActions();

        if (focusedTarget && entries) {
            entries.promiseUpdate().then(() => me.restoreFocusedTarget(focusedTarget))
        }
    }

    /**
     * Updates the summary status, count, polite update announcement, and non-color refusal alert.
     * @param {Boolean} [announceChange=false]
     * @protected
     */
    syncSummary(announceChange=false) {
        let me        = this,
            summary   = me.getReference('summary'),
            review    = me.review || {},
            status    = me.#submitting ? 'submitting' : review.status,
            count     = Array.isArray(review.entries) ? review.entries.length : 0,
            statusKey = status === 'ready'      ? 'neo.dialog.changeReview.statusReady'
                         : status === 'conflict'   ? 'neo.dialog.changeReview.statusConflict'
                         : status === 'refused'    ? 'neo.dialog.changeReview.statusRefused'
                         : status === 'submitting' ? 'neo.dialog.changeReview.statusSubmitting'
                         : 'neo.dialog.changeReview.statusUnknown',
            countText    = count === 0 ? me.t('neo.dialog.changeReview.emptyEntries')
                         : count === 1 ? me.t('neo.dialog.changeReview.summarySingular')
                         : me.t('neo.dialog.changeReview.summaryPlural', {count}),
            summaryText  = me.labels?.summary || `${me.t(statusKey)} · ${countText}`,
            refusalText  = review.message || review.refusal || '',
            vdom         = summary?.vdom;

        if (!summary || !vdom?.cn) {
            return
        }

        vdom.cn[0].text = summaryText;

        if (announceChange) {
            vdom.cn[1].text      = me.t('neo.dialog.changeReview.statusUpdated');
            vdom.cn[1].removeDom = false
        } else {
            vdom.cn[1].removeDom = true
        }

        if (refusalText) {
            vdom.cn[2].text      = `${me.t('neo.dialog.changeReview.refusalPrefix')} ${refusalText}`;
            vdom.cn[2].removeDom = false
        } else {
            vdom.cn[2].removeDom = true
        }

        summary.update()
    }
}

Catalog.registerDefaults(ChangeReview.i18n, 'Neo.dialog.ChangeReview');

/**
 * Fires when the reviewer submits the review via the Accept button.
 * @event accept
 * @param {Object}             data
 * @param {String}             data.decision Always `'accept'`
 * @param {Object[]}           data.entries  Array of `{comparisonKey, field, key}` snapshots
 * @param {String}             data.id       Dialog component id
 * @param {String|Number|null} data.reviewId Active review identifier
 */

/**
 * Fires once when the review is dismissed via Cancel, Escape, or the close button without acceptance.
 * @event discard
 * @param {Object}             data
 * @param {String}             data.decision Always `'discard'`
 * @param {String}             data.id       Dialog component id
 * @param {String|Number|null} data.reviewId Active review identifier
 */

/**
 * Fires when the reviewer chooses to keep the current live value for a specific entry.
 * @event keepCurrent
 * @param {Object}             data
 * @param {String}             data.comparisonKey Stable `${reviewId}::${key}::${field}` identity
 * @param {String}             data.decision      Always `'keepCurrent'`
 * @param {String}             data.field         Entry field name
 * @param {String}             data.id            Dialog component id
 * @param {String|Number}      data.key           Entry row key
 * @param {String|Number|null} data.reviewId      Active review identifier
 */

/**
 * Fires when the reviewer requests a revision for a specific entry.
 * @event revise
 * @param {Object}             data
 * @param {String}             data.comparisonKey Stable `${reviewId}::${key}::${field}` identity
 * @param {String}             data.decision      Always `'revise'`
 * @param {String}             data.field         Entry field name
 * @param {String}             data.id            Dialog component id
 * @param {String|Number}      data.key           Entry row key
 * @param {String|Number|null} data.reviewId      Active review identifier
 */

export default Neo.setupClass(ChangeReview);
