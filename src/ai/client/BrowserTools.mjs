import Base from '../../core/Base.mjs';

/**
 * @summary Scopes the four readers and any application-authorized edits to one document visit.
 *
 * The App worker loads this class on demand. The owning Client supplies the current visit and its writer,
 * and dispatches each read through its regular services. Reads of a Dock peer stay inside its bound view.
 * @class Neo.ai.client.BrowserTools
 * @extends Neo.core.Base
 */
class BrowserTools extends Base {
    static config = {
        /**
         * @member {String} className='Neo.ai.client.BrowserTools'
         * @protected
         */
        className: 'Neo.ai.client.BrowserTools',
        /**
         * @member {Neo.ai.Client|null} client=null Registry and document lifetime owner
         */
        client: null
    }

    /** @member {Neo.ai.client.BrowserWriter|null} writer Local edit owner for explicitly writable visits. */
    writer = null

    /**
     * @summary Flattens the admitted tree, checking that each parent still owns its children.
     * @param {Object}      data
     * @param {Object[]}    data.entries    Output in traversal order
     * @param {Object}      data.node       Current node
     * @param {String|null} [data.parentId] Parent within this subtree
     * @returns {Boolean} Whether every link still holds
     * @protected
     */
    appendNode({entries, node, parentId=null}) {
        if (parentId !== null && Neo.getComponent(node.id)?.parentId !== parentId) return false;

        entries.push({id: node.id, className: node.className, parentId});
        return !node.items || node.items.every(child => this.appendNode({entries, node: child, parentId: node.id}))
    }

    /**
     * @summary Keeps whole entries within the browser answer budget. Refuses a page that cannot advance.
     * @param {Object}   data
     * @param {Object[]} data.entries Candidates starting at the requested offset
     * @param {String}   data.key     Result property
     * @param {Object}   data.summary Target, offset and total count
     * @returns {Object|undefined} Bounded page or refusal
     * @protected
     */
    boundReply({entries, key, summary}) {
        let {count, offset} = summary,
            items           = [],
            result          = {...summary, [key]: items, truncated: offset < count};

        for (let item of entries) {
            items.push(item);
            result.truncated = offset + items.length < count;
            if (JSON.stringify(result).length > 1500) {
                items.pop();
                result.truncated = true;
                break
            }
        }

        if ((!result.truncated || items.length) && JSON.stringify(result).length <= 1500) return result
    }

    /**
     * @summary Release the optional writer and its Dock listener.
     */
    destroy() {
        this.writer?.destroy();
        super.destroy()
    }

    /**
     * @summary Selects an admitted tool after the Client checks the document and its port.
     * @param {Object} data
     * @param {Object} data.input Browser arguments
     * @param {String} data.name  Registered tool
     * @param {Object} data.visit Current document
     * @returns {Promise<Object|undefined>} A page or refusal
     */
    async execute({input, name, visit}) {
        if (!Neo.isObject(input) || !visit.ready || !this.client.isWebMcpCurrent(visit)) return;

        let me = this,
            {offset=0} = input;

        if (!Number.isSafeInteger(offset) || offset < 0) return;

        switch (name) {
            case 'get_component_tree':
            case 'query_component': return me.readComponents({input, name, visit});
            case 'inspect_store'  : return me.inspectStore(input, visit);
            case 'list_stores'    : return me.listStores(input, visit)
            default:
                if (visit.offered?.has(name)) return me.writer.execute({input, name, visit})
        }
    }

    /**
     * @summary Resolve the one live Dock participant for an opted-in document, independent of application name.
     * @param {Object} visit Browser document and current view
     * @returns {Object|null} Current owner and generation
     * @protected
     */
    getDock(visit) {
        let {root, windowId} = visit,
            manager          = Neo.manager.Transaction,
            slot             = manager?.findByWindow(windowId);

        if (!slot) return null;

        let {generation, groupId, workspaceKey} = slot,
            binding                             = manager.getBinding(groupId, workspaceKey),
            peers                               = manager.participantKeys(groupId).map(key => manager.getParticipant(groupId, key))
                .filter(item => item?.bindingKey === workspaceKey && item.nativeWindow?.windowId?.() === windowId),
            peer                                = peers.length === 1 ? peers[0] : null,
            view                                = peer && Neo.getComponent(peer.componentId),
            owner                               = view?.rootWorkspace ?? view;

        if (binding?.generation !== generation || binding.windowId !== windowId || !owner || owner.isDestroyed ||
            view.parent !== root || view.windowId !== windowId || view.isDestroying || view.isDestroyed ||
            owner.workspaceSet?.getParticipantForBinding(workspaceKey)?.participant !== peer) return null;
        return {owner, view, groupId, generation, workspaceKey}
    }

    /**
     * @summary Return only stores published by the current root and displayed in an admitted document.
     * @param {Object} visit Source document
     * @returns {Map} Store id to its current presentation
     * @protected
     */
    getStores(visit) {
        let me     = this,
            result = new Map(),
            dock   = me.getDock(visit),
            owner  = dock?.owner ?? visit.root,
            stores = Object.values(owner.getStateProvider()?.stores || {}).filter(store =>
                store?.isStore && !store.isDestroyed && !store.isDestroying && Neo.get(store.id) === store);

        if (!dock) {
            let view  = visit.mode === 'write' && visit.app.webMcp?.view,
                panes = view ? visit.root.down({className: view, mounted: true}, false) : [];

            for (let store of stores) {
                let matches = panes.filter(item => item.store === store && me.isDescendant(item, visit.root));
                result.set(store.id, {store, visit, component: matches.length === 1 ? matches[0] : undefined})
            }
            return result
        }

        for (let [target, current] of me.getViews(visit, dock)) {
            for (let item of current.view.down({mounted: true}, false)) {
                if (item.windowId !== target.windowId || !item.isConfig('store')) continue;
                let store = item.store;

                if (stores.includes(store) && !result.has(store.id)) {
                    result.set(store.id, {store, visit: target, generation: current.generation, component: item})
                }
            }
        }
        return result
    }

    /**
     * @summary Describe the tools for this visit. A subtree id narrows the worker's existing scope.
     * @param {Object} [visit] Current document
     * @returns {Object[]} Browser descriptors
     */
    getTools(visit) {
        let me          = this,
            annotations = {readOnlyHint: true, untrustedContentHint: true},
            text        = {type: 'string', minLength: 1, maxLength: 160},
            offset      = {type: 'integer', minimum: 0},
            page        = {rootId: text, offset};

        let tools = [{
            annotations,
            name       : 'list_stores',
            description: 'List the live stores and their counts. Continue with offset plus stores.length while the view stays unchanged.',
            inputSchema: {type: 'object', additionalProperties: false, properties: {offset}}
        }, {
            annotations,
            name       : 'inspect_store',
            description: 'Read a page of records from a listed store. Continue with offset plus items.length while the view stays unchanged.',
            inputSchema: {
                type      : 'object', additionalProperties: false, required: ['storeId'],
                properties: {
                    offset,
                    storeId: text,
                    limit  : {type: 'integer', minimum: 1, maximum: 10}
                }
            }
        }, {
            annotations,
            name       : 'query_component',
            description: 'Find visible components by id, className, ntype or reference in this app and its shared Dock panes. Narrow with a returned component id as rootId. Continue with offset plus components.length while the view stays unchanged.',
            inputSchema: {
                type      : 'object', additionalProperties: false, required: ['selector'],
                properties: {...page, selector: {
                    type      : 'object', additionalProperties: false, minProperties: 1,
                    properties: {id: text, className: text, ntype: text, reference: text}
                }}
            }
        }, {
            annotations,
            name       : 'get_component_tree',
            description: 'Read visible components as parent-linked nodes. Start at this window or a returned component id. Root depth is 1, default depth 3. Continue with offset plus nodes.length while the view stays unchanged.',
            inputSchema: {
                type      : 'object', additionalProperties: false,
                properties: {...page, depth: {type: 'integer', minimum: 1, maximum: 6}}
            }
        }];

        if (visit?.mode === 'write' && visit.app.webMcp) {
            me.writer ??= Neo.create(Neo.ai.client.BrowserWriter, {client: me.client});
            let edits = me.writer.describe(visit.app);
            visit.offered = new Set(edits.map(tool => tool.name));
            tools.push(...edits)
        }

        return tools
    }

    /**
     * @summary A visit sees its own app and the live presentations bound to the same Dock owner and Group.
     * @param {Object}      visit  Source document
     * @param {Object|null} [dock] Source binding
     * @returns {Map} Visits to their current bindings
     * @protected
     */
    getViews(visit, dock=this.getDock(visit)) {
        let me       = this,
            {client} = me,
            views    = new Map();

        if (!visit.ready || !client.isWebMcpCurrent(visit)) return views;
        if (!dock) return views.set(visit, null);

        for (let target of client.webMcpVisits.values()) {
            if (!target.ready || !client.isWebMcpCurrent(target)) continue;
            let current = me.getDock(target);

            if (current?.owner === dock.owner && current.groupId === dock.groupId) views.set(target, current)
        }
        return views
    }

    /**
     * @summary Reads records only from the same Store instance that the visit may list.
     * @param {Object} input Store id, optional offset and limit
     * @param {Object} visit Source document
     * @returns {Promise<Object|undefined>} Complete records in display order or refusal
     * @protected
     */
    async inspectStore(input, visit) {
        let me       = this,
            {client} = me,
            {storeId, offset=0, limit=5} = input;

        if (!Object.keys(input).every(key => ['storeId', 'offset', 'limit'].includes(key)) ||
            !me.isWord(storeId) || !Number.isInteger(limit) || limit < 1 || limit > 10) return;

        let shown = me.getStores(visit).get(storeId),
            store = shown?.store;

        if (!store || Neo.get(storeId) !== store || offset > store.count) return;

        let {count} = store,
            context = {...visit.writer, webMcpStores: [store]},
            {items} = await client.handleRequest('inspect_store', {storeId, offset, limit}, context);

        if (!client.isWebMcpCurrent(visit) || !me.isCurrentStore(shown, me.getStores(visit).get(storeId)) ||
            store.count !== count) return;

        return me.boundReply({entries: items, key: 'items', summary: {
            rootId: shown.visit.root.id, windowId: shown.visit.windowId, count, offset, storeId
        }})
    }

    /**
     * @summary Checks the Store, presenting document and Dock binding again after registry dispatch.
     * @param {Object} shown Presentation used for the request
     * @param {Object} live  Presentation currently admitted
     * @returns {Boolean}
     * @protected
     */
    isCurrentStore(shown, live) {
        return live?.store === shown.store && live.visit === shown.visit && live.generation === shown.generation &&
            live.component === shown.component
    }

    /**
     * @summary Admit only a current component whose owner chain reaches the selected live subtree.
     * @param {Neo.component.Base} item Component to check
     * @param {Neo.component.Base} root Subtree root
     * @returns {Boolean}
     * @protected
     */
    isDescendant(item, root) {
        return !!item && !item.isDestroyed && !item.isDestroying && item.windowId === root.windowId &&
            Neo.getComponent(item.id) === item && (item === root || item.up({id: root.id}) === root) && item.isVisible
    }

    /**
     * @summary Checks the bounded identifiers and selector values accepted by the descriptors.
     * @param {*} value Supplied identifier
     * @returns {Boolean}
     * @protected
     */
    isWord(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 160
    }

    /**
     * @summary Lists the source document's published Stores and their current presentations.
     * @param {Object} input Optional offset
     * @param {Object} visit Source document
     * @returns {Promise<Object|undefined>} Complete Store descriptions or refusal
     * @protected
     */
    async listStores(input, visit) {
        if (!Object.keys(input).every(key => key === 'offset')) return;

        let me       = this,
            {client} = me,
            {offset=0} = input,
            visible    = me.getStores(visit),
            count      = visible.size;

        if (offset > count) return;

        let stores            = [...visible.values()].slice(offset).map(item => item.store),
            context           = {...visit.writer, webMcpStores: stores},
            {stores: entries} = await client.handleRequest('list_stores', {}, context);

        if (!client.isWebMcpCurrent(visit)) return;

        let current = me.getStores(visit);

        if (current.size !== count) return;
        for (let item of entries) {
            let shown = visible.get(item.id);

            if (!shown || !me.isCurrentStore(shown, current.get(item.id))) return;
            item.windowId = shown.visit.windowId;
            item.rootId   = shown.visit.root.id;
            if (shown.component && shown.component.className === visit.app?.webMcp?.view) {
                item.view = shown.component.className;
                item.viewId = shown.component.id
            }
        }

        return me.boundReply({entries, key: 'stores', summary: {
            rootId: visit.root.id, windowId: visit.windowId, count, offset
        }})
    }

    /**
     * @summary Read component identity through the registry. A tree is a page of whole parent-linked nodes.
     * @param {Object} data
     * @param {Object} data.input Closed browser input
     * @param {String} data.name  Registered reader
     * @param {Object} data.visit Current document
     * @returns {Promise<Object|undefined>} No answer when the source or a presentation changed
     * @protected
     */
    async readComponents({input, name, visit}) {
        let me     = this,
            tree   = name === 'get_component_tree',
            fields = tree ? ['rootId', 'depth', 'offset'] : ['rootId', 'selector', 'offset'],
            {depth=3, offset=0, rootId, selector} = input;

        if (!Object.keys(input).every(key => fields.includes(key)) || rootId !== undefined && !me.isWord(rootId) ||
            !Number.isInteger(depth) || depth < 1 || depth > 6) return;
        if (!tree && (!Neo.isObject(selector) || !Object.keys(selector).length ||
            !Object.entries(selector).every(([key, value]) => ['className', 'id', 'ntype', 'reference'].includes(key) && me.isWord(value)))) return;

        let views    = me.getViews(visit),
            requests = [],
            entries  = [],
            summary  = {sourceWindowId: visit.windowId, sourceRootId: visit.root.id, offset};

        for (let [target, dock] of views) {
            if (tree && !rootId && visit !== target) continue;
            // A Dock peer shares only its bound view. The window can contain unrelated UI alongside it.
            let scope = target === visit ? visit.root : dock.view,
                start = rootId ? scope.down({id: rootId}) : scope;

            if (scope.windowId !== target.windowId || !me.isDescendant(start, scope) || !me.isWord(start.id)) continue;
            let components = new Set(start.down({mounted: true}, false).filter(item => me.isDescendant(item, start)));

            requests.push({target, dock, scope, start, components})
        }
        if (!requests.length || rootId && requests.length !== 1) return;

        let results = await Promise.all(requests.map(({components, start}) => {
                let params = tree ? {rootId: start.id, depth, lean: true} : {rootId: start.id, selector, returnProperties: ['ntype']};
                return me.client.handleRequest(name, params, {...visit.writer, webMcpComponents: components})
            })),
            live = me.getViews(visit);

        for (let [index, {target, dock, scope, start, components}] of requests.entries()) {
            let {windowId, root} = target,
                binding          = live.get(target),
                owner            = {windowId, rootId: root.id},
                result           = results[index];

            if (!live.has(target) || binding?.owner !== dock?.owner || binding?.groupId !== dock?.groupId ||
                binding?.generation !== dock?.generation || binding?.view !== dock?.view ||
                scope.windowId !== windowId || !me.isDescendant(start, scope)) return;

            for (let item of components) if (!me.isDescendant(item, start)) return;
            if (tree) {
                Object.assign(summary, owner, {startId: start.id});
                if (!result.tree || !me.appendNode({entries, node: result.tree})) return
            } else {
                for (let {id, className, properties} of result.components) {
                    entries.push({...owner, id, className, ntype: properties.ntype})
                }
            }
        }
        if (offset > entries.length) return;
        summary.count = entries.length;
        return me.boundReply({entries: entries.slice(offset), key: tree ? 'nodes' : 'components', summary})
    }
}

export default Neo.setupClass(BrowserTools);
