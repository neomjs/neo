import Action             from '../../../../../src/manager/Action.mjs';
import Button             from '../../../../../src/button/Base.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import Container          from '../../../../../src/container/Base.mjs';
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import Provider           from '../../../../../src/state/Provider.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import Viewport           from '../../../../../src/container/Viewport.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

/**
 * @summary Button subclass whose `beforeSetText` expands a trigger string past the history payload budget.
 * @class Test.Playwright.Component.ActionUndo.ExpandingButton
 * @extends Neo.button.Base
 */
class ExpandingButton extends Button {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.ActionUndo.ExpandingButton'
         * @protected
         */
        className: 'Test.Playwright.Component.ActionUndo.ExpandingButton',
        /**
         * @member {String} ntype='action-undo-expanding-button'
         * @protected
         */
        ntype: 'action-undo-expanding-button'
    }

    /**
     * @param {String|null} value
     * @returns {String|null}
     * @protected
     */
    beforeSetText(value) {
        return value === 'expand' ? 'ø'.repeat(40000) : value
    }
}

ExpandingButton = Neo.setupClass(ExpandingButton);

/**
 * @summary Mounted container harness exercising real DOM clicks, child order, and Undo/Redo on reversible component actions.
 * @class Test.Playwright.Component.ActionUndo.View
 * @extends Neo.container.Viewport
 */
class ActionUndoView extends Viewport {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.ActionUndo.View'
         * @protected
         */
        className: 'Test.Playwright.Component.ActionUndo.View',
        /**
         * @member {Object|null} command_=null
         * @reactive
         */
        command_: null,
        /**
         * @member {String} id='action-undo-view'
         */
        id: 'action-undo-view',
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: Provider,
            data  : {
                approveCalls: 0,
                status      : 'pending'
            }
        },
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Container,
            id       : 'action-undo-bar',
            layout   : {ntype: 'hbox'},
            reference: 'bar',
            items    : [{
                module   : Button,
                handler  : {on: 'state', set: {status: 'pending'}},
                id       : 'action-undo-clear',
                reference: 'clear-btn',
                text     : 'Clear decision'
            }, {
                module   : Component,
                bind     : {text: data => data.status},
                id       : 'action-undo-status',
                reference: 'status-label'
            }]
        }]
    }

    /**
     * @member {Object|null} aiClient=null
     * @protected
     */
    aiClient = null
    /**
     * @member {Object[]} barEvents=[]
     * @protected
     */
    barEvents = []
    /**
     * @member {String} lastResultJson='{}'
     * @protected
     */
    lastResultJson = '{}'
    /**
     * @member {Neo.component.Base|null} occupant=null
     * @protected
     */
    occupant = null
    /**
     * @member {Object} writer={agentId:'visitor',sessionId:'mounted-1'}
     * @protected
     */
    writer = {agentId: 'visitor', sessionId: 'mounted-1'}

    /**
     * @returns {String}
     */
    get stateJson() {
        let me    = this,
            bar   = me.getReference('bar'),
            sp    = me.getStateProvider(),
            stack = me.aiClient?.transactionService.stackOf({id: me.writer}) ?? {committed: [], redo: []};

        return JSON.stringify({
            approveCalls  : sp.getData('approveCalls'),
            barEvents     : me.barEvents,
            barItemIds    : bar.items.map(item => item.id),
            committedCount: stack.committed.length,
            redoCount     : stack.redo.length,
            status        : sp.getData('status')
        })
    }

    /**
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    async afterSetCommand(value, oldValue) {
        if (!value) return;

        let me      = this,
            bar     = me.getReference('bar'),
            service = me.aiClient.services.instance,
            result;

        if (value.op === 'run') {
            result = await Action.run({
                action    : value.action,
                client    : me.aiClient,
                context   : me.writer,
                host      : bar,
                index     : value.index ?? null,
                reversible: true,
                writer    : 'agent'
            })
        } else if (value.op === 'undo') {
            result = await service.undo({}, me.writer)
        } else if (value.op === 'redo') {
            result = await service.redo({}, me.writer)
        } else if (value.op === 'setGrants') {
            Neo.appsByName[me.appName][0].actionGrants = value.grants;
            result = {ok: true}
        } else if (value.op === 'occupy') {
            me.occupant = bar.insert(1, {module: Button, id: 'action-undo-occupant', text: 'Occupant'});
            result = {id: me.occupant.id}
        } else if (value.op === 'clearOccupant') {
            if (me.occupant && !me.occupant.isDestroyed) {
                bar.remove(me.occupant);
                me.occupant = null
            }
            result = {ok: true}
        } else if (value.op === 'installPersonAdder') {
            let btn = bar.insert(0, {
                module   : Button,
                handler  : {create: {ntype: 'button', text: 'Person tail'}, in: 'bar'},
                id       : 'action-undo-person-adder',
                reference: 'person-adder',
                text     : 'Add tail'
            });
            result = {id: btn.id}
        } else if (value.op === 'removeTail') {
            let last = bar.items.at(-1);
            if (last) {
                bar.remove(last)
            }
            result = {removedId: last?.id ?? null}
        } else if (value.op === 'resetEvents') {
            me.barEvents = [];
            result = {ok: true}
        }

        await bar.promiseUpdate();
        me.lastResultJson = JSON.stringify({result, seq: value.seq})
    }

    /**
     * @param {Boolean} updateParentVdom
     * @param {Boolean} silent
     */
    destroy(updateParentVdom, silent) {
        let me = this;

        me.aiClient?.services.instance.destroy();
        me.aiClient?.transactionService.destroy();
        me.aiClient?.writeGuard.destroy();
        super.destroy(updateParentVdom, silent)
    }

    /**
     * Named approval handler exercised across Undo/Redo cycles.
     */
    onApprove() {
        let sp = this.getStateProvider();

        sp.setData({
            approveCalls: sp.getData('approveCalls') + 1,
            status      : 'approved-by-callback'
        })
    }

    /**
     * Wires the local AI client, grants, and bar structural event listeners once constructed.
     */
    onConstructed() {
        super.onConstructed();

        let me  = this,
            bar = me.getReference('bar'),
            ts  = Neo.create(TransactionService),
            wg  = Neo.create(WriteGuard),
            c   = {
                services          : {},
                transactionService: ts,
                writeGuard        : wg,
                handleRequest     : (method, params, context) => c.services.instance[Neo.snakeToCamel(method)](params, context)
            };

        c.services.instance = Neo.create(InstanceService, {client: c});
        me.aiClient         = c;

        Neo.appsByName[me.appName][0].actionGrants = {
            agent : ['create', 'remove', 'set'],
            person: ['create', 'remove', 'set']
        };

        bar.on('insert', ({index, item}) => me.barEvents.push({index, id: item?.id ?? null, type: 'insert'}));
        bar.on('remove', ({index, item}) => me.barEvents.push({index, id: item?.id ?? null, type: 'remove'}))
    }
}

ActionUndoView = Neo.setupClass(ActionUndoView);

/** @summary Boots the mounted Action Undo component test viewport. */
export const onStart = () => Neo.app({
    mainView: ActionUndoView,
    name    : 'Test.Playwright.ActionUndo'
});
