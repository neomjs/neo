import Base             from '../../../core/Base.mjs';
import Authoring        from '../model/Authoring.mjs';
import Document         from '../model/WorkspaceDocument.mjs';
import PerspectiveState from '../projection/PerspectiveState.mjs';

/**
 * @summary Owns captured perspective declarations and the lifetime of one Workspace's selection requests.
 * A Group retains identity as an auxiliary participant in the document's atomic write.
 * Projection synchronizes the public config without restoring again; pending newer intent survives.
 * Documents remain with the Workspace and its Group. This owner imports no transaction machinery.
 * @class Neo.dashboard.dock.interaction.PerspectiveSelection
 * @extends Neo.core.Base
 */
class PerspectiveSelection extends Base {
    static config = {
        /**
         * @member {String} className='Neo.dashboard.dock.interaction.PerspectiveSelection'
         * @protected
         */
        className: 'Neo.dashboard.dock.interaction.PerspectiveSelection',
        /**
         * The declaring host.
         * @member {Neo.dashboard.dock.Workspace|null} workspace=null
         */
        workspace: null
    }

    /**
     * Whether declarations have been captured.
     * @member {Boolean} initialized=false
     */
    initialized = false
    /**
     * Identity observed by the latest projection.
     * @member {String|null} publishedName=null
     */
    publishedName = null
    /**
     * Latest unresolved request, independent of projection.
     * @member {String|null} pendingName=null
     */
    pendingName = null
    /**
     * Settlement of the latest request.
     * @member {Promise} pending
     */
    pending = Promise.resolve({errors: []})
    /**
     * Captured lowered baselines.
     * @member {Map<String,Object>} #documents
     * @private
     */
    #documents = new Map()
    /**
     * Request generation.
     * @member {Number} #serial=0
     * @private
     */
    #serial = 0
    /**
     * Suppresses restoration during public synchronization.
     * @member {Boolean} #sync=false
     * @private
     */
    #sync = false
    /**
     * Marks enum compensation rather than accepted intent.
     * @member {Boolean} #rejected=false
     * @private
     */
    #rejected = false
    /**
     * Borrowed Group authority.
     * @member {Object|null} #manager=null
     * @private
     */
    #manager = null
    /**
     * Observed Group.
     * @member {String|null} #groupId=null
     * @private
     */
    #groupId = null
    /**
     * Identity for the standalone document path.
     * @member {String|null} #directName=null
     * @private
     */
    #directName = null
    /**
     * Group-owned identity participant.
     * @member {Object|null} #entry=null
     * @private
     */
    #entry = null
    /**
     * Queue-ordered identity registration.
     * @member {Promise|null} #registration=null
     * @private
     */
    #registration = null

    /**
     * @summary Reads semantic identity independently of observer delivery.
     * @member {String|null} committedName
     */
    get committedName() { return this.#entry?.capture().value.name ?? this.#directName }

    /**
     * @summary The declared names: what a saved record may equal but never take.
     * @member {String[]} names
     */
    get names() { return [...this.#documents.keys()] }

    /**
     * @summary Refuses unknown names against the captured set.
     * @param {String} value
     * @returns {String}
     */
    accept(value) {
        let me = this;

        me.#rejected = false;
        if (me.#documents.has(value)) return value;
        me.#rejected = true;
        console.error('Supported values for activePerspective are:', ...me.#documents.keys());
        return me.committedName
    }

    /**
     * @summary Registers auxiliary identity on the Group queue without admitting a nested write.
     * A replacement retains a name it declares, otherwise captures its initialized baseline.
     * The live owner supplies validation; the Group retains identity independently of view lifetime.
     * @returns {Promise<void>}
     */
    attachGroup() {
        let me      = this,
            host    = me.workspace,
            manager = host.workspaceSet?.manager ?? host.transactionManager ?? Neo.manager?.Transaction,
            groupId = host.topologyGroupId,
            group, identityKey, key;

        if (me.#manager === manager && me.#groupId === groupId && me.#registration) return me.#registration;
        me.#directName = me.committedName;
        me.#entry      = null;
        me.#manager    = manager;
        me.#groupId    = groupId;
        if (!groupId || !manager) return Promise.resolve();
        group       = manager.get(groupId);
        key         = me.workspaceKey();
        identityKey = me.identityKey();
        if (!group || !key) return Promise.reject(new Error('dock participant not registered'));
        me.#registration = manager.enqueue(group, () => {
            if (me.isDestroyed || host.isDestroyed) throw new Error('perspective workspace destroyed');
            let participant = manager.getParticipant(groupId, key),
                entry;
            if (!participant || participant.componentId && participant.componentId !== host.id) {
                throw new Error('perspective workspace replaced')
            }
            entry = manager.getParticipant(groupId, identityKey);
            if (entry && entry.perspectiveSelection !== true) throw new Error('perspective participant key already in use');
            if (!entry) {
                let state = {value: Object.freeze({name: me.#directName}), revision: 0};
                entry = {
                    domain              : 'dock',
                    perspectiveSelection: true,
                    capture             : () => ({
                        value     : entry.owner && !entry.owner.#documents.has(state.value.name)
                            ? {name: entry.owner.#directName} : state.value,
                        revision  : state.revision,
                        generation: manager.getBinding(groupId, key)?.generation ?? 0
                    }),
                    prepare: value => {
                        if (!value || !entry.owner?.#documents.has(value.name)) throw new Error('unknown declared perspective');
                        return {name: value.name}
                    },
                    adopt     : value => {state.value = value; state.revision++},
                    compensate: captured => {state.value = captured.value; state.revision = captured.revision}
                };
                if (!manager.registerParticipant({groupId, workspaceKey: identityKey, participant: entry})) {
                    throw new Error('perspective participant could not register')
                }
            }
            entry.owner      = me;
            me.#entry        = entry;
            me.publishedName = me.committedName;
            if (me.pendingName === null) me.sync(me.committedName);
            PerspectiveState.publishDocument(host, host.dockModel)
        }).catch(error => {
            me.#registration = null;
            throw error
        });
        return me.#registration
    }

    /**
     * @summary Captures declarations after the host's complete construction chain.
     * A value is zones, lowered with the host's `panes`, or an already-lowered document admitted as its
     * own baseline. A baseline is never registered, so it may hold a pane a sibling workspace owns.
     * @returns {Object|String|String[]} The active declaration: zones or a lowered document.
     */
    capture() {
        let me       = this,
            host     = me.workspace,
            supplied = host.dockModel !== null,
            declared = host.perspectives === null
                ? {[Authoring.defaultPerspectiveName]: host.zones ?? {type: 'edge-zone'}}
                : Neo.clone(host.perspectives, true, true),
            first, name;

        if (!declared || typeof declared !== 'object' || Array.isArray(declared) || !Object.keys(declared).length) {
            throw new TypeError('perspectives must be a nonempty map of names to zones or documents')
        }
        for (const [entryName, value] of Object.entries(declared)) {
            if (!entryName.trim()) throw new TypeError('perspective names must not be empty');
            let result = supplied && host.perspectives === null
                ? {document: Document.clone(host.dockModel), errors: []}
                : Authoring.isDocument(value) ? Authoring.fromDocument(value) : Authoring.fromZones(host.panes ?? {}, value);
            if (result.errors.length) throw new TypeError(`perspectives.${entryName}: ${result.errors.join('; ')}`);
            me.#documents.set(entryName, Document.clone(result.document))
        }
        first = me.#documents.keys().next().value;
        name  = host.activePerspective ?? first;
        if (!me.#documents.has(name)) {
            console.error('Supported values for activePerspective are:', ...me.#documents.keys());
            name = first
        }
        me.#directName         = me.publishedName = name;
        host.activePerspective = name;
        return declared[name]
    }

    /**
     * @summary Attaches a registered document owner without admitting a selection write.
     * @returns {void}
     */
    connect() {
        let me = this,
            pending;

        if (!me.initialized || !me.workspace.workspaceSet?.has(me.workspaceKey())) return;
        pending = me.attachGroup().then(() => ({errors: []}), error => ({errors: [error.message]}));
        if (me.pendingName === null) me.pending = pending
    }

    /**
     * @summary Releases the view's reference; the Group retains its identity participant.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.#entry?.owner === me) me.#entry.owner = null;
        super.destroy(...args)
    }

    /**
     * @summary Reads a fresh copy of a captured baseline.
     * @param {String} name
     * @returns {Object|null}
     */
    document(name) { return this.#documents.has(name) ? Document.clone(this.#documents.get(name)) : null }

    /**
     * @summary Reads selection metadata only for this participant.
     * @param {Object} context
     * @returns {String|null}
     */
    identity(context) {
        let me     = this,
            replay = context.cursorAction === 'undo' || context.cursorAction === 'redo',
            entry  = replay ? context.replayRow ?? context.row : context.descriptor,
            name   = context.cursorAction === 'undo' ? entry?.before : entry?.after,
            origin;

        if (entry?.operation === 'restorePerspective' && entry.workspaceKey === me.workspaceKey() && me.#documents.has(name)) return name;
        // A snapshot restore carries its declared origin in the descriptor. Under a Group the identity
        // participant adopted that origin with the document, so committedName already reads it.
        origin = replay ? undefined : context.descriptor?.declaredPerspective;
        return me.#documents.has(origin) ? origin : null
    }

    /**
     * @summary Names this document's auxiliary identity slot.
     * @returns {String}
     */
    identityKey() { return `$perspective:${this.workspaceKey()}` }

    /**
     * @summary A config write admits intent unless it is synchronization from accepted truth.
     * @param {String} value
     */
    onIntent(value) {
        let me       = this,
            rejected = me.#rejected;

        me.#rejected = false;
        if (!me.#sync && !rejected) me.restore(value)
    }

    /**
     * @summary The identity change a Group write adopts beside a restored snapshot's document: its
     * declared origin when this workspace declares it, else nothing — an originless snapshot, or one
     * captured under a name this workspace does not declare, retains the last committed or
     * initialized declared baseline.
     * @param {Object|null} metadata The snapshot's `metadata`
     * @returns {{workspaceKey: String, input: {name: String}}|null}
     */
    originChange(metadata) {
        let name = metadata?.declaredPerspective;

        return this.#documents.has(name) ? {workspaceKey: this.identityKey(), input: {name}} : null
    }

    /**
     * @summary Projects carried identity without overwriting a newer pending request.
     * @param {Object} context
     */
    project(context) {
        // Under a Group the adopted identity participant is the truth for every projection, so a
        // hydrate that changed it publishes, and one that did not retains the baseline.
        let me   = this,
            name = me.identity(context) ?? (me.#entry ? me.committedName : null);

        if (name === null) return;
        if (!me.#entry) me.#directName = name;
        me.publishedName = name;
        if (me.pendingName === null || me.pendingName === name) me.sync(name)
    }

    /**
     * @summary The origin a snapshot carries: the accepted-write identity, never a published leaf.
     * An auto-save captures before projection, and the identity participant adopts with the document.
     * @returns {{declaredPerspective: String}}
     */
    provenance() { return {declaredPerspective: this.committedName} }

    /**
     * @summary Restores a captured document; foreign-owned panes refuse before any adoption.
     * The callback captures the before-name inside the existing Group queue. It admits no write itself.
     * @param {String} name
     * @returns {Promise<{document:Object,errors:String[]}>}
     */
    restore(name = this.committedName) {
        let me       = this,
            host     = me.workspace,
            document = me.document(name),
            serial   = ++me.#serial,
            pending;

        me.pendingName = name;
        PerspectiveState.publishPending(host, name);
        try {
            if (!document) throw new Error(`unknown declared perspective "${name}"`);
            let key = me.workspaceKey(),
                set = host.workspaceSet;
            if (set && host.topologyGroupId) {
                if (!key) throw new Error('dock participant not registered');
                pending = me.attachGroup().then(() => me.#manager.write({
                    groupId: host.topologyGroupId,
                    cause  : 'perspective',
                    changes: [{workspaceKey: key, input: document},
                        {workspaceKey: me.identityKey(), input: {name}}],
                    descriptor       : {operation: 'restorePerspective', workspaceKey: key, after: name},
                    prepareDescriptor: ({descriptor}) => {
                        if (me.isDestroyed || host.isDestroyed) throw new Error('perspective workspace destroyed');
                        if (me.#entry.owner !== me) throw new Error('perspective workspace replaced');
                        for (const sibling of set.ids().filter(id => id !== key)) {
                            if (Object.keys(set.getDocument(sibling)?.items ?? {}).some(id => Object.hasOwn(document.items, id))) {
                                throw new Error(`perspective restore would duplicate a pane owned by "${sibling}"`)
                            }
                        }
                        return {...descriptor, before: me.committedName}
                    }
                }))
            } else {
                pending = host.onDockZoneDocumentChange({
                    descriptor: {
                        operation: 'restorePerspective', workspaceKey: key,
                        before   : me.committedName, after: name
                    },
                    document,
                    source    : host
                });
                me.#directName = name
            }
        } catch (error) { pending = Promise.reject(error) }
        me.pending = Promise.resolve(pending).then(() => {
            if (!me.isDestroyed && !host.isDestroyed && serial === me.#serial) {
                me.pendingName = null;
                PerspectiveState.publishPending(host, null);
                me.sync(me.committedName)
            }
            return {document: host.dockModel, errors: []}
        }, error => {
            if (!me.isDestroyed && !host.isDestroyed && serial === me.#serial) {
                me.pendingName = null;
                PerspectiveState.publishPending(host, null);
                me.sync(me.committedName)
            }
            return {document: host.dockModel, errors: [error.message]}
        });
        return me.pending
    }

    /**
     * @summary Public synchronization preserves Effects and two-way bindings.
     * @param {String} name
     */
    sync(name) {
        let me = this;

        if (me.isDestroyed || me.workspace.isDestroyed) return;
        me.#sync = true;
        try { me.workspace.activePerspective = name } finally { me.#sync = false }
    }

    /**
     * @summary Resolves the host's document participant without owning a registry.
     * @returns {String|undefined}
     */
    workspaceKey() {
        let host = this.workspace,
            set  = host.workspaceSet;

        return host.workspaceKey ?? set?.ids().find(key => set.getParticipant(key)?.componentId === host.id)
    }
}

export default Neo.setupClass(PerspectiveSelection);
