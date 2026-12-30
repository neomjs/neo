import Action         from '../../manager/Action.mjs';
import Projection     from './BrowserProjection.mjs';
import Service        from './Service.mjs';
import {generateUUID} from '../../util/UUID.mjs';

/**
 * @summary Translate a document's literal choices into one leased, reversible edit on its own live view.
 * @class Neo.ai.client.BrowserWriter
 * @extends Neo.ai.client.Service
 */
class BrowserWriter extends Service {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.ai.client.BrowserWriter'
    }

    /**
     * @summary Observe changes of document even when the destination does not participate.
     * @param {Object} config Service configuration
     */
    construct(config) {
        super.construct(config);
        Neo.manager.Transaction?.on({bind: this.onBind, scope: this})
    }

    /**
     * @summary Check the actual source, destination and the inverse verb before publishing either direction.
     * @param {Object} data Source visit, presentation and local edit evidence
     * @protected
     */
    authorize({visit, shown, entry}) {
        let {client} = this, {policy, parent, pane, store, structural} = entry,
            tools    = client.browserTools,
            host     = shown.visit,
            dock     = tools.getDock(host);

        if (visit.mode !== 'write' || host.mode !== 'write' || !visit.ready || !host.ready ||
            !client.isWebMcpCurrent(visit) || !client.isWebMcpCurrent(host) ||
            store !== shown.store || pane !== shown.component || pane.className !== policy.view ||
            !tools.isDescendant(pane, host.root) || !pane.hasNtype('grid-container') ||
            (dock?.owner ?? host.root).getStateProvider().stores[policy.store] !== store ||
            Action.resolveApp(pane) !== host.app || parent && (parent.parent !== pane || parent.reference !== policy.parent ||
                !tools.isDescendant(parent, pane))) throw new Error('Changed view');

        for (let app of new Set([visit.app, host.app])) {
            let writer = app.webMcp?.writer ?? 'agent';
            if (!['agent', 'remote'].includes(writer) || !Neo.isEqual(policy, app.webMcp)) throw new Error('Changed policy');
            for (let verb of structural ? ['create', 'remove', 'set'] : ['set']) Action.assertGrant({app, verb, writer})
        }
        if (structural) Action.assertCanInstall({config: policy.button, host: parent, writer: policy.writer ?? 'agent'})
    }

    /**
     * @summary Compare slot, siblings, registration, handler and text even while history has custody of a detached item.
     * @param {Object} entry Local edit evidence
     * @param {Object} state Expected button endpoint
     * @returns {Boolean}
     * @protected
     */
    checkButton({button, parent, policy, siblings, index}, state) {
        let items = parent.items.slice();
        if (state.present && items.splice(index, 1)[0] !== button) return false;
        return items.length === siblings.length && items.every((item, i) => item === siblings[i]) &&
            !items.some(item => item.reference === policy.button.reference) &&
            (!button ? !state.present : Neo.getComponent(button.id) === button && !button.isDestroyed && !button.isDestroying &&
                (state.present ? button.parent === parent : !button.parentId) && button.text === state.text &&
                button.className === policy.button.className && button.reference === policy.button.reference &&
                Neo.isEqual(button.handler, policy.button.handler))
    }

    /**
     * @summary Expose only operations with a permitted inverse. Literal choices come from the application.
     * @param {Neo.controller.Application} app Application declaring the tools
     * @returns {Object[]}
     */
    describe(app) {
        let me     = this, {button, directions, filters, parent, sort, view, writer='agent'} = app.webMcp,
            grants = app.actionGrants?.[writer],
            id     = {type: 'string', minLength: 1, maxLength: 160},
            tools  = [];

        if (!['agent', 'remote'].includes(writer) || !Array.isArray(grants) || !grants.includes('set') ||
            !Array.isArray(filters) || !filters.length || !filters.every(item => Neo.isObject(item) &&
                Object.keys(item).length === 2 && typeof item.property === 'string' && typeof item.value === 'string') ||
            !Array.isArray(directions) || !directions.length || !directions.every(item => ['ASC', 'DESC'].includes(item)) ||
            button?.className !== 'Neo.button.Base' || !Array.isArray(button.labels) || !button.labels.length ||
            !button.labels.every(label => typeof label === 'string') || button.handler?.on !== 'state' ||
            !Neo.isObject(button.handler.set) || Object.keys(button.handler).length !== 2) return tools;

        let properties = {
            text   : {type: 'string', enum: button.labels},
            filters: {type: 'array', enum: filters.map(filter => [filter])},
            sorters: {type: 'array', enum: directions.map(direction => [{property: sort, direction}])}
        };

        tools.push(me.tool({name: 'set_instance_properties',
            description: 'Use the '+view+' Store id from list_stores for filters, sorters or both. Use the button id for text alone.',
            properties : {id, properties: {type: 'object', minProperties: 1, additionalProperties: false, properties}}}));

        if (grants.includes('create') && grants.includes('remove')) {
            tools.push(me.tool({name: 'create_instance',
                description: 'Find the parent with query_component selector reference '+parent+' under the listed viewId. Add the saved button once. Poll query_component by returned id until mounted. Never repeat a committed create.',
                properties : {parentId: id, reference: {type: 'string', enum: [button.reference]}}}),
                me.tool({name: 'remove_component', description: 'Remove the saved '+button.reference+' button by id.', properties: {id}}))
        }
        for (let action of ['undo', 'redo']) {
            tools.push(me.tool({name: action, description: 'Apply one '+action+' for this visit. Expiry discards only the named entry. A refusal keeps it.', properties: {}}))
        }
        return tools
    }

    /**
     * @summary Stop listening when the Client leaves.
     */
    destroy() {
        Neo.manager.Transaction?.un({bind: this.onBind, scope: this});
        super.destroy()
    }

    /**
     * @summary Reserve history before writing. A failed publication is distinguishable from a preflight refusal.
     * @param {Object} data Operation parameters
     * @returns {Object}
     */
    execute({input, name, visit}) {
        let me           = this, {client} = me, {transactionService: history, browserTools: tools} = client,
            {writer: id} = visit, replay = name === 'undo' || name === 'redo',
            tx           = replay && history.peekReplay({action: name, id}),
            txId         = replay ? tx?.txId : generateUUID(),
            refused      = {status: 'refused', reason: 'Unavailable'},
            started      = false, reserved = false, acquisition, entry;

        if (visit.busy || !client.isWriterPair(id) || history.openTxId({id}) || history.maxStackDepth < 1) return refused;
        visit.busy = true;
        try {
            if (replay && Object.keys(input).length) return refused;
            if (replay && !tx) return {status: 'refused', reason: 'Empty history'};
            let stores = tools.getStores(visit);
            entry = replay ? visit.evidence?.get(txId) : me.plan({input, name, stores, visit});
            if (!entry || entry.history !== history || replay && (!Neo.isEqual(tx.originWriter, id) ||
                !history.isReplayCurrent({action: name, id, tx}))) return refused;

            let {store, parent, before, after, placement} = entry,
                shown                                     = stores.get(store.id),
                from                                      = name === 'undo' ? after : before,
                to                                        = name === 'undo' ? before : after;

            if (!shown) return refused;
            me.authorize({visit, shown, entry});
            let dock = tools.getDock(shown.visit);
            if (dock?.owner !== placement.owner || dock?.groupId !== placement.groupId) return refused;

            if (shown.visit.visitId !== placement.visitId || dock?.generation !== placement.generation) {
                if (!dock || dock.view !== dock.owner || shown.visit !== visit || !placement.retired) return refused;
                if (placement.replaced) {
                    if (!history.retireReplay({action: name, id, tx})) return refused;
                    me.prune(visit);
                    return {status: 'expired', reason: 'Presentation replaced', txId}
                }
            }

            if (parent ? !me.checkButton(entry, from) : !Projection.matches(entry, from) || !Projection.possible(entry, to)) return refused;

            let target = parent ?? store;
            acquisition = me.assertWritable(id, target.id);
            if (!replay) {
                if (!history.begin({id, txId}).ok) return refused;
                reserved = true;
                let op = {
                    sequenceId: txId, originWriter: id, targetSubtreePath: [target.id], label: name,
                    forward   : me.operation(entry, after), reverse: me.operation(entry, before)
                };
                if (!history.record({id, txId, op}).ok) return refused
            }

            started = true;
            if (parent) me.publishButton({entry, from, to});
            else if (!Projection.apply({entry, from, to})) throw new Error('Projection interrupted');

            let live = tools.getStores(visit).get(store.id);
            if (!tools.isCurrentStore(shown, live)) throw new Error('Presentation changed');
            me.authorize({visit, shown: live, entry});
            if (client.transactionService !== history || parent && !me.checkButton(entry, to)) throw new Error('Changed target');

            if (replay) {
                if (!history.isReplayCurrent({action: name, id, tx})) throw new Error('Cursor changed');
                if (name === 'undo') history.undo({id});
                else history.redo({id})
            } else {
                if (!history.commit({id, txId}).ok) throw new Error('Commit interrupted');
                reserved = false;
                visit.evidence ??= new Map();
                visit.evidence.set(txId, entry);
                me.prune(visit)
            }
            me.finishWritable(acquisition);
            acquisition = null;
            return {status: 'committed', txId, id: parent ? entry.button.id : store.id,
                ...name === 'create_instance' && {mountedAtCommit: !!entry.button.mounted}}
        } catch {
            return started ? {status: 'interrupted', reason: 'Read back before any further edit', txId} : refused
        } finally {
            if (reserved) {
                history.abort({id, txId});
                if (entry.detached && !entry.button.parentId) entry.button.destroy()
            }
            if (acquisition) me.failWritable(acquisition, 'Browser edit failed', started ? 'unknown' : 'pre-mutation');
            visit.busy = false
        }
    }

    /**
     * @summary Record rebinding even when the new page never opens a browser visit.
     * @param {Object} data Operation parameters
     * @protected
     */
    onBind({groupId, workspaceKey, generation}) {
        for (let visit of this.client.webMcpVisits.values()) {
            for (let {placement} of visit.evidence?.values() ?? []) {
                if (placement.groupId === groupId && placement.workspaceKey === workspaceKey &&
                    generation > placement.generation) placement.replaced = true
            }
        }
    }

    /**
     * @summary A new sharing visit in the same document also breaks continuity.
     * @param {Object} target Document visit
     */
    onVisit(target) {
        for (let visit of this.client.webMcpVisits.values()) {
            for (let {placement} of visit.evidence?.values() ?? []) {
                if (placement.windowId === target.windowId && placement.visitId !== target.visitId) placement.replaced = true
            }
        }
    }

    /**
     * @summary Only transport literal endpoints. Order and live component custody never enter exported rows.
     * @param {Object} entry Local edit evidence
     * @param {Object} state Expected button endpoint
     * @returns {Object}
     * @protected
     */
    operation(entry, state) {
        let {order, ...values} = state;
        return {id: entry.parent?.id ?? entry.store.id, values}
    }

    /**
     * @summary Resolve one declared view, its Store and optional direct child from the admitted inventory.
     * @param {Object} data Operation parameters
     * @returns {Object|undefined}
     * @protected
     */
    plan({input, name, stores, visit}) {
        let {client} = this, {id, parentId, properties, reference} = input,
            policy   = structuredClone(visit.app.webMcp),
            create   = name === 'create_instance',
            remove   = name === 'remove_component',
            fields   = create ? ['parentId', 'reference'] : remove ? ['id'] : ['id', 'properties'];

        if (!['create_instance', 'remove_component', 'set_instance_properties'].includes(name) ||
            !fields.every(key => Object.hasOwn(input, key)) || Object.keys(input).length !== fields.length ||
            !client.browserTools.isWord(create ? parentId : id) || !create && !remove && !Neo.isObject(properties)) return;

        for (let shown of stores.values()) {
            let {component: pane, store, visit: target} = shown;
            if (!pane || pane.className !== policy.view) continue;
            let dock      = client.browserTools.getDock(target),
                placement = {owner: dock?.owner, groupId: dock?.groupId, workspaceKey: dock?.workspaceKey,
                    generation: dock?.generation, visitId: target.visitId, windowId: target.windowId},
                entry = {pane, placement, policy, store, history: client.transactionService};

            if (id === store.id && !remove) {
                if (Projection.capture(entry, properties)) return entry;
                return
            }

            let parent = pane.items.find(item => item.reference === policy.parent),
                config = policy.button;
            if (!parent?.hasNtype('toolbar') || !parent.isContainer || config.className !== 'Neo.button.Base' ||
                Action.getVerb(config.handler) !== 'set' || config.handler.on !== 'state') continue;
            let button = parent.items.find(item => item.reference === config.reference),
                index  = button ? parent.items.indexOf(button) : parent.items.length,
                text   = button ? button.text : config.labels[0];

            if (create ? parent.id !== parentId || button || reference !== config.reference :
                !button || button.id !== id || !config.labels.includes(text)) continue;
            if (!create && !remove && (!Object.hasOwn(properties, 'text') || Object.keys(properties).length !== 1 || !config.labels.includes(properties.text) ||
                properties.text === text)) return;

            return {...entry, parent, button, index, siblings: parent.items.filter(item => item !== button),
                structural: create || remove, before: {present: !create, text},
                after     : {present: !remove, text: create || remove ? text : properties.text}}
        }
    }

    /**
     * @summary Drop local evidence on branch divergence, eviction and exact expiry.
     * @param {Object} visit Source browser visit
     * @param {Boolean} all Release both branches on retirement
     * @protected
     */
    prune(visit, all=false) {
        let {committed, redo} = this.client.transactionService.stackOf({id: visit.writer}),
            retained          = new Set(all ? [] : [...committed, ...redo].map(tx => tx.txId));

        for (let [key, entry] of visit.evidence ?? []) {
            if (retained.has(key)) continue;
            visit.evidence.delete(key);
            let {button} = entry;
            if (entry.detached && !button.parentId && !button.isDestroyed) button.destroy()
        }
    }

    /**
     * @summary Keep the same live instance across removal and insertion, preserving the application's action.
     * @param {Object} data Local evidence and the two endpoints
     * @protected
     */
    publishButton({entry, from, to}) {
        let {button, index, parent, policy} = entry;
        if (!to.present) {
            entry.detached = parent.remove(button, false) === button
        }
        else if (from.present) button.text = to.text;
        else {
            let {className, reference, handler} = policy.button;
            entry.button = parent.insert(index, button ?? {className, reference, handler: structuredClone(handler), text: to.text});
            entry.detached = false
        }
    }

    /**
     * @summary Mark only the recorded destination visit retired and release this writer's local custody.
     * @param {Object} target Document visit
     */
    release(target) {
        for (let visit of this.client.webMcpVisits.values()) {
            for (let {placement} of visit.evidence?.values() ?? []) {
                if (placement.visitId === target.visitId) placement.retired = true
            }
        }
        this.prune(target, true)
    }

    /**
     * @summary Construct a closed browser schema.
     * @param {Object} data Name, description and permitted arguments
     * @returns {Object}
     * @protected
     */
    tool({name, description, properties}) {
        return {name, description, annotations: {readOnlyHint: false, untrustedContentHint: true},
            inputSchema: {type: 'object', additionalProperties: false, required: Object.keys(properties), properties}}
    }
}

export default Neo.setupClass(BrowserWriter);
