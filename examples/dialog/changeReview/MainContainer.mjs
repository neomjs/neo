import Button         from '../../../src/button/Base.mjs';
import ChangeReview   from '../../../src/dialog/ChangeReview.mjs';
import Component      from '../../../src/component/Base.mjs';
import Container      from '../../../src/container/Base.mjs';
import LocaleProvider from '../../../src/localization/Provider.mjs';
import Store          from '../../../src/data/Store.mjs';
import TextField      from '../../../src/form/field/Text.mjs';
import ThemeSwitcher  from '../../../src/button/ThemeSwitcher.mjs';
import Viewport       from '../../../src/container/Viewport.mjs';

/**
 * @summary Standalone host fixture exercising `Neo.dialog.ChangeReview` across Sales Pipeline (amount)
 * and Order Review Desk (quantity/limit) scenarios using detached presentation snapshots.
 *
 * @class Neo.examples.dialog.changeReview.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.dialog.changeReview.MainContainer'
         * @protected
         */
        className: 'Neo.examples.dialog.changeReview.MainContainer',
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            layout: {ntype: 'hbox', align: 'center', gap: '8px', wrap: 'wrap'},
            items : [{
                module : Button,
                handler: 'up.openDealReadyReview',
                text   : 'Open Deal Review (No Conflict)'
            }, {
                module : Button,
                handler: 'up.openDealConflictReview',
                text   : 'Open Deal Review (9000 → 7000 Conflict)'
            }, {
                module : Button,
                handler: 'up.openOrderLimitReview',
                text   : 'Open Order Quantity Review (Reduced Limit)'
            }, {
                module : Button,
                handler: 'up.openEdgeValuesReview',
                text   : 'Open Edge Values & Multi-Field Review'
            }, {
                module : Button,
                handler: 'up.openSecondHostReview',
                text   : 'Open Custom Summary Host'
            }, {
                module : Button,
                handler: 'up.updateAndReorderReview',
                text   : 'Refresh & Reorder Open Review'
            }, {
                module : Button,
                handler: 'up.simulateStaleRefusal',
                text   : 'Deliver Stale Refusal'
            }, {
                module : Button,
                handler: 'up.confirmAcceptedReview',
                text   : 'Confirm Accepted'
            }, {
                module : Button,
                handler: 'up.replaceReviewAndSendStaleReply',
                text   : 'Replace Review & Send Stale Reply'
            }, {
                module : Button,
                handler: 'up.testStaleReplyAfterDismissal',
                text   : 'Test Stale Reply After Dismissal'
            }, {
                module : Button,
                handler: 'up.openIdentityCollisionReview',
                text   : 'Open Identity Collision Review'
            }, {
                module : Button,
                handler: 'up.refreshActiveReviewWhilePending',
                text   : 'Refresh Active Review While Pending'
            }, {
                module : Button,
                handler: 'up.hideAndReopenActiveReview',
                text   : 'Hide & Reopen Active Review'
            }, {
                module : Button,
                handler: 'up.testUncorrelatedResponses',
                text   : 'Test Uncorrelated Responses'
            }, {
                module : Button,
                handler: 'up.toggleTestLocale',
                text   : 'Switch Locale (de-DE)'
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module   : TextField,
            labelText: 'Live host note',
            name     : 'hostNote',
            reference: 'host-note',
            value    : 'Editable while review is open'
        }, {
            module   : Component,
            reference: 'decision-log',
            role     : 'status',
            vdom     : {tag: 'pre', text: 'No decisions yet.'}
        }, {
            module   : Component,
            reference: 'store-snapshot',
            vdom     : {tag: 'pre', text: ''}
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch',gap:'16px'}
         */
        layout: {ntype: 'vbox', align: 'stretch', gap: '16px'},
        /**
         * @member {Object} localeProvider
         */
        localeProvider: {
            module  : LocaleProvider,
            catalogs: {
                'de-DE': {
                    'neo.dialog.changeReview.accept'           : 'Übernehmen',
                    'neo.dialog.changeReview.baseLabel'        : 'Ursprünglich',
                    'neo.dialog.changeReview.booleanFalse'     : 'falsch',
                    'neo.dialog.changeReview.booleanTrue'      : 'wahr',
                    'neo.dialog.changeReview.cancel'           : 'Abbrechen',
                    'neo.dialog.changeReview.currentLabel'     : 'Aktuell',
                    'neo.dialog.changeReview.dependenciesLabel': 'Geänderte Voraussetzungen',
                    'neo.dialog.changeReview.emptyValue'       : 'Nicht gesetzt',
                    'neo.dialog.changeReview.keepCurrent'      : 'Aktuell behalten',
                    'neo.dialog.changeReview.proposedLabel'    : 'Vorgeschlagen',
                    'neo.dialog.changeReview.reasonLabel'      : 'Grund',
                    'neo.dialog.changeReview.refusalPrefix'    : 'Abgelehnt:',
                    'neo.dialog.changeReview.revise'           : 'Überarbeiten',
                    'neo.dialog.changeReview.statusConflict'   : 'Konflikte erfordern Prüfung',
                    'neo.dialog.changeReview.statusReady'      : 'Bereit zur Übernahme',
                    'neo.dialog.changeReview.title'            : 'Änderungen prüfen'
                }
            },
            locale: 'en-US'
        },
        /**
         * @member {Object} style={padding:'24px'}
         */
        style: {padding: '24px'}
    }

    /**
     * Active primary review dialog instance.
     * @member {Neo.dialog.ChangeReview|null} dialog=null
     * @protected
     */
    dialog = null
    /**
     * Detached mock domain Store used to verify `ChangeReview` never writes to host Stores.
     * @member {Neo.data.Store|null} domainStore=null
     * @protected
     */
    domainStore = null
    /**
     * Recorded decision events for deterministic fixture inspection.
     * @member {Object[]} recordedEvents=[]
     */
    recordedEvents = []
    /**
     * Secondary host dialog instance for isolation verification.
     * @member {Neo.dialog.ChangeReview|null} secondDialog=null
     * @protected
     */
    secondDialog = null
    /**
     * Last dismissed dialog reference retained to verify stale-response rejection after dismissal.
     * @member {Neo.dialog.ChangeReview|null} lastDismissedDialog=null
     * @protected
     */
    lastDismissedDialog = null

    /**
     * @summary Confirms acceptance for the active primary review and closes the dialog without `discard`.
     */
    confirmAcceptedReview() {
        let me = this;

        me.dialog?.confirmAccepted(me.dialog.reviewId);
        me.syncStoreSnapshot()
    }

    /**
     * @summary Cleans up active dialogs and the detached host Store.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.dialog?.destroy();
        me.secondDialog?.destroy();
        me.domainStore?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Hides and reopens the active review while keeping any pending `#submitting` state intact, then attempts `onAcceptClick`.
     */
    async hideAndReopenActiveReview() {
        let me = this;

        if (!me.dialog || me.dialog.isDestroyed) {
            return
        }

        await me.dialog.hide(false);
        await me.dialog.show();
        me.dialog.onAcceptClick()
    }

    /**
     * @summary Initializes the host's mock domain Store.
     */
    onConstructed() {
        super.onConstructed();

        this.domainStore = Neo.create(Store, {
            data: [
                {amount: 12000, id: 'deal-1', owner: 'Avery'},
                {amount: 7000,  id: 'deal-2', owner: 'Blake'}
            ],
            model: {
                fields: [
                    {name: 'id',     type: 'String'},
                    {name: 'owner',  type: 'String'},
                    {name: 'amount', type: 'Number'}
                ]
            }
        });

        this.syncStoreSnapshot()
    }

    /**
     * @summary Opens Scenario A (Avery → Morgan, no conflict) and Scenario B (Blake → Morgan, 9000 → 7000 conflict).
     * @param {Object} data
     */
    openDealConflictReview(data) {
        this.openPrimaryReview({
            animateTargetId: data?.component?.id || null,
            labels         : {
                fields: {amount: 'Amount', owner: 'Owner'},
                rows  : {'deal-1': 'Northwind Renewal', 'deal-2': 'Contoso Expansion'},
                title : 'Sales Pipeline Review'
            },
            review: {
                status : 'conflict',
                entries: [{
                    key         : 'deal-1',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [],
                    reason      : ''
                }, {
                    key         : 'deal-2',
                    field       : 'owner',
                    base        : 'Blake',
                    current     : 'Blake',
                    proposed    : 'Morgan',
                    dependencies: [{field: 'amount', base: 9000, current: 7000}],
                    reason      : 'Amount fell from 9000 to 7000 below the qualifying threshold for Morgan.'
                }]
            },
            reviewId: 'deal-conflict-1'
        })
    }

    /**
     * @summary Opens Scenario A (Avery → Morgan, ready to apply with no conflicts).
     * @param {Object} data
     */
    openDealReadyReview(data) {
        this.openPrimaryReview({
            animateTargetId: data?.component?.id || null,
            labels         : {
                fields: {owner: 'Owner'},
                rows  : {'deal-1': 'Northwind Renewal'},
                title : 'Sales Pipeline Review'
            },
            review: {
                status : 'ready',
                entries: [{
                    key         : 'deal-1',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [],
                    reason      : ''
                }]
            },
            reviewId: 'deal-ready-1'
        })
    }

    /**
     * @summary Opens a review with `0`, `false`, absent (`null`), literal HTML text, and two fields on one key.
     * @param {Object} data
     */
    openEdgeValuesReview(data) {
        this.openPrimaryReview({
            animateTargetId: data?.component?.id || null,
            labels         : {
                fields: {approved: 'Approved', note: 'Note', quantity: 'Quantity'},
                rows  : {'item-1': 'Edge Case Item'},
                title : 'Edge Values Review'
            },
            review: {
                status : 'ready',
                entries: [{
                    key         : 'item-1',
                    field       : 'quantity',
                    base        : 0,
                    current     : false,
                    proposed    : null,
                    dependencies: [],
                    reason      : ''
                }, {
                    key         : 'item-1',
                    field       : 'note',
                    base        : '<script>alert(1)</script>',
                    current     : '<b>plain</b>',
                    proposed    : '<img src=x onerror=alert(2)>',
                    dependencies: [],
                    reason      : '<b>literal reason</b>'
                }]
            },
            reviewId: 'edge-values-1'
        })
    }

    /**
     * @summary Opens a review with typed keys (`1` vs `'1'`) and delimiter characters (`::`, `_`) to verify collision-free identity.
     * @param {Object} data
     */
    openIdentityCollisionReview(data) {
        this.openPrimaryReview({
            animateTargetId: data?.component?.id || null,
            labels         : {
                fields: {c: 'Field C', 'b::c': 'Field B::C', owner: 'Owner'},
                rows  : {a: 'Row A', 'a::b': 'Row A::B'},
                title : 'Identity & Correlation Review'
            },
            review: {
                status : 'ready',
                entries: [{
                    key         : 1,
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [],
                    reason      : ''
                }, {
                    key         : '1',
                    field       : 'owner',
                    base        : 'Blake',
                    current     : 'Blake',
                    proposed    : 'Casey',
                    dependencies: [],
                    reason      : ''
                }, {
                    key         : 'a::b',
                    field       : 'c',
                    base        : 'Alpha',
                    current     : 'Alpha',
                    proposed    : 'Beta',
                    dependencies: [],
                    reason      : ''
                }, {
                    key         : 'a',
                    field       : 'b::c',
                    base        : 'Gamma',
                    current     : 'Gamma',
                    proposed    : 'Delta',
                    dependencies: [],
                    reason      : ''
                }]
            },
            reviewId: 'identity-1'
        })
    }

    /**
     * @summary Opens the Order Review Desk quantity fixture with a reduced limit prerequisite.
     * @param {Object} data
     */
    openOrderLimitReview(data) {
        this.openPrimaryReview({
            animateTargetId: data?.component?.id || null,
            labels         : {
                fields: {limit: 'Limit', quantity: 'Quantity'},
                rows  : {'order-1': 'Order #408'},
                title : 'Order Review Desk'
            },
            review: {
                status : 'conflict',
                entries: [{
                    key         : 'order-1',
                    field       : 'quantity',
                    base        : 20,
                    current     : 20,
                    proposed    : 25,
                    dependencies: [{field: 'limit', base: 30, current: 18}],
                    reason      : 'Order limit was reduced from 30 to 18; proposed quantity 25 exceeds the new limit.'
                }]
            },
            reviewId: 'order-limit-1'
        })
    }

    /**
     * @summary Creates or updates the primary `Neo.dialog.ChangeReview` instance with detached snapshot data.
     * @param {Object} config
     * @protected
     */
    openPrimaryReview({animateTargetId=null, labels, review, reviewId}) {
        let me = this;

        if (me.dialog && !me.dialog.isDestroyed) {
            me.dialog.set({labels, review, reviewId});
            me.dialog.hidden && me.dialog.show();
            return
        }

        me.dialog = Neo.create(ChangeReview, {
            animateTargetId,
            appName  : me.appName,
            labels,
            listeners: {
                accept: payload => me.recordEvent(payload),
                close : () => {
                    me.lastDismissedDialog = me.dialog;
                    me.dialog              = null
                },
                discard    : payload => me.recordEvent(payload),
                keepCurrent: payload => me.recordEvent(payload),
                revise     : payload => me.recordEvent(payload)
            },
            parentComponent: me,
            review,
            reviewId,
            theme          : me.theme,
            windowId       : me.windowId
        })
    }

    /**
     * @summary Opens a second independent `Neo.dialog.ChangeReview` with consumer `summaryConfig` overrides.
     * @param {Object} data
     */
    openSecondHostReview(data) {
        let me = this;

        me.secondDialog?.destroy();

        me.secondDialog = Neo.create(ChangeReview, {
            animateTargetId: data?.component?.id || null,
            appName        : me.appName,
            labels         : {
                fields : {quantity: 'Quantity'},
                rows   : {'order-2': 'Order #512'},
                summary: 'Custom host summary override',
                title  : 'Second Host Review'
            },
            listeners      : {
                accept     : payload => me.recordEvent(payload),
                close      : () => {me.secondDialog = null},
                discard    : payload => me.recordEvent(payload),
                keepCurrent: payload => me.recordEvent(payload),
                revise     : payload => me.recordEvent(payload)
            },
            parentComponent: me,
            review         : {
                status : 'ready',
                entries: [{
                    key         : 'order-2',
                    field       : 'quantity',
                    base        : 0,
                    current     : false,
                    proposed    : null,
                    dependencies: [],
                    reason      : ''
                }]
            },
            actionsConfig: {cls: ['custom-actions-override']},
            entriesConfig: {cls: ['custom-entries-override']},
            reviewId     : 'second-host-1',
            summaryConfig: {cls: ['custom-summary-override']},
            theme        : me.theme,
            windowId     : me.windowId
        })
    }

    /**
     * @summary Appends a decision event to `recordedEvents` and updates the visible status log.
     * @param {Object} payload
     * @protected
     */
    recordEvent(payload) {
        let me  = this,
            log = me.getReference('decision-log');

        me.recordedEvents.push(payload);

        if (log) {
            log.vdom.text = JSON.stringify(me.recordedEvents);
            log.update()
        }

        me.syncStoreSnapshot()
    }

    /**
     * @summary Pushes an ordinary `review` refresh (`status: 'ready'`) without clearing `#submitting` and attempts a duplicate `Accept`.
     */
    refreshActiveReviewWhilePending() {
        let me = this;

        if (!me.dialog || me.dialog.isDestroyed) {
            return
        }

        me.dialog.set({
            review: {
                status : 'ready',
                entries: [{
                    key         : 'deal-1',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Jordan',
                    dependencies: [],
                    reason      : ''
                }]
            }
        });

        // Repeated Accept attempt while still pending must be ignored.
        me.dialog.onAcceptClick()
    }

    /**
     * @summary Replaces the active review with a new `reviewId` and attempts a stale reply for the old `reviewId`.
     */
    replaceReviewAndSendStaleReply() {
        let me    = this,
            oldId = me.dialog?.reviewId || 'deal-ready-1';

        me.openPrimaryReview({
            labels: {
                fields: {owner: 'Owner'},
                rows  : {'deal-3': 'Fabrikam Expansion'},
                title : 'Replacement Review'
            },
            review: {
                status : 'ready',
                entries: [{
                    key         : 'deal-3',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [],
                    reason      : ''
                }]
            },
            reviewId: 'replacement-2'
        });

        // Late reply for the superseded review must be rejected.
        me.dialog?.applyReviewResponse({
            message : 'Stale reply from old review',
            review  : {status: 'refused', entries: []},
            reviewId: oldId
        })
    }

    /**
     * @summary Delivers a refusal for the active `reviewId` (simulating a stale state discovered on Accept).
     */
    simulateStaleRefusal() {
        let me = this;

        me.dialog?.applyReviewResponse({
            message: 'Deal amount changed before acceptance landed.',
            review : {
                ...(me.dialog.review || {entries: []}),
                message: 'Deal amount changed before acceptance landed.',
                status : 'refused'
            },
            reviewId: me.dialog.reviewId
        })
    }

    /**
     * @summary Publishes the current `domainStore` items so tests can prove `ChangeReview` never mutates them.
     * @protected
     */
    syncStoreSnapshot() {
        let me   = this,
            node = me.getReference('store-snapshot');

        if (node && me.domainStore) {
            node.vdom.text = JSON.stringify(me.domainStore.items.map(({amount, id, owner}) => ({amount, id, owner})));
            node.update()
        }
    }

    /**
     * @summary Exercises `applyReviewResponse` after dismissal and logs whether it was rejected (`false`).
     */
    testStaleReplyAfterDismissal() {
        let me      = this,
            applied = me.lastDismissedDialog?.applyReviewResponse({
                message : 'Late reply after dismissal',
                review  : {status: 'refused', entries: []},
                reviewId: me.lastDismissedDialog.reviewId
            }) ?? false;

        me.recordEvent({
            applied,
            decision: 'staleReplyAfterDismissal',
            reviewId: me.lastDismissedDialog?.reviewId ?? null
        })
    }

    /**
     * @summary Exercises `applyReviewResponse` and `confirmAccepted` without `reviewId` and logs their rejection.
     */
    testUncorrelatedResponses() {
        let me      = this,
            applied = me.dialog?.applyReviewResponse({
                message: 'Uncorrelated response',
                review : {status: 'refused', entries: []}
            }) ?? false,
            confirmed = me.dialog?.confirmAccepted() ?? false;

        me.recordEvent({
            applied,
            confirmed,
            decision: 'uncorrelatedResponse'
        })
    }

    /**
     * @summary Switches the host's `Neo.localization.Provider` locale between `'en-US'` and `'de-DE'`.
     */
    toggleTestLocale() {
        let provider = this.getLocaleProvider();

        if (provider) {
            provider.locale = provider.locale === 'de-DE' ? 'en-US' : 'de-DE'
        }
    }

    /**
     * @summary Reorders and refreshes entries while the primary review is open to test focus preservation.
     */
    updateAndReorderReview() {
        let me = this;

        if (!me.dialog || me.dialog.isDestroyed) {
            return
        }

        me.dialog.set({
            review: {
                status : 'conflict',
                entries: [{
                    key         : 'deal-2',
                    field       : 'owner',
                    base        : 'Blake',
                    current     : 'Blake',
                    proposed    : 'Morgan',
                    dependencies: [{field: 'amount', base: 9000, current: 6500}],
                    reason      : 'Amount dropped further to 6500.'
                }, {
                    key         : 'deal-1',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [],
                    reason      : ''
                }]
            },
            reviewId: 'deal-conflict-2'
        })
    }
}

export default Neo.setupClass(MainContainer);
