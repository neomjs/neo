import Base from '../../core/Base.mjs';

/**
 * @summary Owns native admission, connection and retirement state for one logical Group.
 * @description Sources contribute platform effects and observations. Their component lifetime does
 * not own the windows: unbind preserves committed ownership, and only explicit retirement closes
 * native resources. Resource ids and context are opaque to this owner; no document or app is imported.
 *
 * A resource is identified by its Group workspace key, minted at admission, never by the item it was
 * opened for: a popup keeps its key after that item leaves it, and the item can open another resource
 * meanwhile. Records carry the opening item as provenance only.
 * @class Neo.manager.transaction.NativeLifecycle
 * @extends Neo.core.Base
 */
class NativeLifecycle extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.transaction.NativeLifecycle'
         */
        className: 'Neo.manager.transaction.NativeLifecycle',
        /**
         * @member {String|null} groupId=null
         */
        groupId: null,
        /**
         * @member {Neo.manager.Transaction|null} manager=null
         */
        manager: null
    }

    /**
     * @member {Map<String,Object>} sources Native effects and their Group-owned runtime state.
     */
    sources = new Map()

    /**
     * @summary Whether native resources still retain this Group.
     * @returns {Boolean}
     */
    get hasResources() {
        return [...this.sources.keys()].some(sourceId => this.holdsWindow(sourceId))
    }

    /**
     * @summary Subscribes once for this Group, independently of its views.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.manager.on({
            bind        : me.onBind,
            leaseExpired: me.onLeaseExpired,
            release     : me.onRelease,
            scope       : me
        })
    }

    /**
     * @summary Reserves a Group slot before opening its platform window, with late-result cleanup.
     *
     * The slot's key is minted and reserved in one synchronous step. A gesture opens one resource for its
     * item: while its first admission is pending, a second acquisition by the same gesture opens nothing.
     * @param {String} sourceId
     * @param {Object} request The opaque resource context, carrying a nonempty itemId.
     * @returns {Promise<Object|null>}
     */
    async acquire(sourceId, request={}) {
        let me           = this,
            source       = me.sources.get(sourceId),
            {itemId}     = request,
            gestureToken = request.gestureToken ?? null;

        if (!source?.active || typeof itemId !== 'string' || !itemId) return null;

        let effects = source.effects;

        if (!await me.retryRetirements(sourceId, itemId) || !source.active) return null;
        if (gestureToken !== null && [...source.admissions.values()].some(entry =>
            entry.itemId === itemId && entry.gestureToken === gestureToken)) return null;

        let reservation = me.manager.reserve({groupId: me.groupId, workspaceKey: me.mintKey(effects.keyFor(itemId))});

        if (!reservation) return null;

        let {workspaceKey} = reservation,
            admission      = {
                connected         : false,
                connectingWindowId: null,
                ...reservation,
                gestureToken,
                itemId,
                context   : request,
                windowId  : null,
                windowName: null
            },
            vessel;

        source.admissions.set(workspaceKey, admission);

        try { vessel = await effects.open({...request, topologyIdentity: reservation}) } catch { vessel = null }

        if (!vessel) {
            source.admissions.get(workspaceKey) === admission && source.admissions.delete(workspaceKey);
            !me.isDestroyed && me.manager.revoke(reservation);
            return null
        }

        let identity = {...vessel, ...reservation, gestureToken, itemId};

        if (me.isDestroyed || !source.active || source.effects !== effects || source.admissions.get(workspaceKey) !== admission) {
            // The captured effect survives destruction of the source and of this owner.
            if (me.isDestroyed) {
                try { await effects.close(identity) } catch {}
            } else {
                await me.retire(sourceId, identity, effects.close)
            }
            return null
        }

        admission.windowName = vessel.windowName || admission.windowName;

        let connection = source.connections.get(workspaceKey);

        connection && !connection.windowName && (connection.windowName = admission.windowName);

        return identity
    }

    /**
     * @summary Clears only the admission the caller observed, never a successor for the same key.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @param {Object} [admission]
     * @returns {Boolean}
     */
    clearAdmission(sourceId, workspaceKey, admission=this.getAdmission(sourceId, workspaceKey)) {
        let source = this.sources.get(sourceId);
        return !!admission && source?.admissions.get(workspaceKey) === admission && source.admissions.delete(workspaceKey)
    }

    /**
     * @summary Removes a provisional connection.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @returns {Boolean}
     */
    clearConnection(sourceId, workspaceKey) { return this.sources.get(sourceId)?.connections.delete(workspaceKey) ?? false }

    /**
     * @summary Lists provisional connections without handing out the registry.
     * @param {String} sourceId
     * @returns {Array}
     */
    connectionEntries(sourceId) { return [...(this.sources.get(sourceId)?.connections ?? [])] }

    /**
     * @summary Requests native closure before retiring the records those effects need to read.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.manager.un({
            bind        : me.onBind,
            leaseExpired: me.onLeaseExpired,
            release     : me.onRelease,
            scope       : me
        });

        for (const source of me.sources.values()) {
            source.active = false;
            let vessels = new Map();
            for (const entries of [source.admissions, source.connections, source.owners]) {
                for (const [workspaceKey, entry] of entries) {
                    if (entry.windowName) vessels.set(JSON.stringify([entry.windowName, entry.generationToken]), {...entry, workspaceKey})
                }
            }
            let close  = source.effects.close,
                closes = new Map([...vessels].map(([key, vessel]) => [key, {vessel, close}]));
            for (const entry of source.retirements.values()) {
                closes.set(JSON.stringify([entry.vessel.windowName, entry.vessel.generationToken]), entry)
            }
            for (const entry of closes.values()) {
                try { Promise.resolve(entry.close(entry.vessel)).catch(() => {}) } catch {}
            }
        }
        me.sources.clear();
        super.destroy(...args)
    }

    /**
     * @summary Reads one pending native admission.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @returns {Object|null}
     */
    getAdmission(sourceId, workspaceKey) { return this.sources.get(sourceId)?.admissions.get(workspaceKey) ?? null }

    /**
     * @summary Reads a connection which has not yet become committed ownership.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @returns {Object|null}
     */
    getConnection(sourceId, workspaceKey) { return this.sources.get(sourceId)?.connections.get(workspaceKey) ?? null }

    /**
     * @summary Reads committed native ownership, including an unbound render target.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @returns {Object|null}
     */
    getOwner(sourceId, workspaceKey) { return this.sources.get(sourceId)?.owners.get(workspaceKey) ?? null }

    /**
     * @summary Whether one source has a window open, on its way or closing.
     * @param {String} sourceId
     * @returns {Boolean}
     */
    holdsWindow(sourceId) {
        let {admissions, connections, owners, retirements} = this.sources.get(sourceId) ?? {};
        return [admissions, connections, owners, retirements].some(entries => entries?.size > 0)
    }

    /**
     * @summary Checks the exact released Group binding, including its own expired reconnect lease.
     * @param {Object} data The manager's release or lease-expiry event.
     * @returns {Boolean}
     */
    isCurrentRelease(data) {
        let me      = this,
            binding = data?.releasedBinding,
            group   = me.manager.get(data?.groupId),
            current = group?.bindings.get(data?.workspaceKey);

        return !me.isDestroyed && data?.groupId === me.groupId && group?.nativeLifecycle === me && !!binding &&
            binding.workspaceKey === data.workspaceKey && binding.generation === data.generation &&
            binding.generationToken === data.generationToken && binding.windowId === null &&
            (binding.releasedWindowId ?? null) === (data.releasedWindowId ?? null) &&
            (current === binding || !current && binding.leaseExpired === true)
    }

    /**
     * @summary Observes reconnect-lease expiry only for the exact current release scope.
     * @param {Object} data The manager's release or lease-expiry envelope.
     * @returns {Boolean} False for a foreign, rebound or superseded scope.
     */
    isLeaseExpired(data) {
        return this.isCurrentRelease(data) && data.releasedBinding.leaseExpired === true
    }

    /**
     * @summary Resolves the key of an item's newest resource: a pending admission first, then a connection,
     * then committed ownership. An older resource opened for the same item keeps that item as provenance, so
     * the newest record answers; which window holds the item now is its document's answer, not this one.
     * @param {String} sourceId
     * @param {String} itemId
     * @returns {String|null}
     */
    keyOf(sourceId, itemId) {
        let source = this.sources.get(sourceId);
        for (const records of [source?.admissions, source?.connections, source?.owners]) {
            let match = null;
            records?.forEach((entry, workspaceKey) => { entry.itemId === itemId && (match = workspaceKey) });
            if (match) return match
        }
        return null
    }

    /**
     * @summary Mints the Group key of a new resource: the preferred key while it is free, else the first free
     * `<preferred>:<n>`. A key stays taken while the Group binds or reserves it or any source still records it,
     * so a new resource never replaces a pending, reconnecting or retained one. A released binding nothing records
     * any more is free: its window left for good, and a stale reconnect presenting the old generation token is
     * refused. A participant alone holds no key, since a document stays registered after its window closes and
     * the item's next resource takes that key again. The caller reserves the result in the same synchronous step.
     * @param {String} preferredKey
     * @returns {String}
     * @protected
     */
    mintKey(preferredKey) {
        let me    = this,
            group = me.manager.get(me.groupId),
            held  = binding => !!binding && (binding.windowId !== null || !binding.releasedWindowId),
            taken = key => held(group?.bindings.get(key)) || [...me.sources.values()].some(source =>
                source.admissions.has(key) || source.connections.has(key) || source.owners.has(key) ||
                [...source.retirements.values()].some(retirement => retirement.workspaceKey === key));

        let key = preferredKey;

        for (let n = 2; taken(key); n++) key = `${preferredKey}:${n}`;

        return key
    }

    /**
     * @summary Admits only a source's reserved slot after its asynchronous platform preparation.
     * Pending retirement rejects admission on both sides of preparation while retaining close authority.
     * @param {Object} data The Group manager's accepted generation binding.
     * @returns {Promise<void>}
     */
    async onBind(data) {
        let me = this;

        if (data.groupId !== me.groupId) return;
        for (const [sourceId, source] of me.sources) {
            let {workspaceKey} = data,
                admission      = source.admissions.get(workspaceKey);
            if (!source.active || !admission) continue;
            let {itemId} = admission,
                effects  = source.effects,
                retiring = () => [...source.retirements.values()].some(retirement => retirement.workspaceKey === workspaceKey);
            if (admission.connected || admission.connectingWindowId && admission.connectingWindowId !== data.windowId || retiring()) continue;
            admission.connectingWindowId = data.windowId;
            let context = {...effects.context?.(data), admission, data, itemId, ...data},
                accepted;
            try { accepted = await effects.prepare?.(context) } catch (error) {
                source.admissions.get(workspaceKey) === admission && (admission.connectingWindowId = null);
                throw error
            }
            if (!source.active || source.admissions.get(workspaceKey) !== admission || admission.connectingWindowId !== data.windowId) continue;
            if (accepted === false || retiring()) { admission.connectingWindowId = null; continue }
            let connection = {
                generation     : data.generation,
                generationToken: admission.generationToken,
                gestureToken   : admission.gestureToken,
                itemId,
                windowId       : data.windowId,
                workspaceKey,
                windowName     : context.activeVessel?.windowName || source.owners.get(workspaceKey)?.windowName || admission.windowName
            };
            admission.connected = true;
            admission.windowId  = data.windowId;
            if (!source.owners.has(workspaceKey)) source.connections.set(workspaceKey, connection);
            await effects.bound?.({...context, connection, owned: source.owners.has(workspaceKey)});
            if (source.owners.has(workspaceKey)) me.clearAdmission(sourceId, workspaceKey, admission)
        }
    }

    /**
     * @summary Observes awaiting closure on bound expiry and cleans up expired provisional admissions.
     * @param {Object} data The expired Group slot.
     * @returns {Promise<void>}
     */
    async onLeaseExpired(data) {
        let me = this;

        if (data.groupId !== me.groupId) return;
        for (const [sourceId, source] of me.sources) {
            if (source.active && data.generation > 0 && data.releasedBinding?.awaitingClosure && me.isCurrentRelease(data)) {
                let result = await source.effects.bindingExpired?.(data);
                if (me.isCurrentRelease(data) && typeof result?.awaitingClosure === 'boolean') {
                    data.releasedBinding.awaitingClosure = result.awaitingClosure
                }
            }
            if (data.releasedBinding && !me.isCurrentRelease(data)) continue;
            let {workspaceKey} = data,
                admission      = source.admissions.get(workspaceKey);
            if (admission?.readmit) {
                await me.releaseHeld(sourceId, workspaceKey, data);
                continue
            }
            if (!admission || admission.connected) continue;
            let {itemId} = admission,
                entry    = source.owners.get(workspaceKey),
                vessel   = {...entry, ...admission, windowName: admission.windowName || entry?.windowName};
            if (await me.retire(sourceId, vessel) && source.active) {
                await source.effects.expired?.({data, itemId, workspaceKey, entry, admission, vessel})
            }
        }
        if (me.isDestroyed) return;
        for (const source of me.sources.values()) source.active && source.effects.leaseEnded?.()
    }

    /**
     * @summary Releases native binding state while preserving the Group's committed resource ownership.
     *
     * Sources release side by side. Each detaches what it keeps from the departed window before its own first
     * await, so one source's main-thread round trip never holds another's detach past the microtasks of the
     * disconnect that released them — the App worker destroys whatever a departed window still holds after those.
     * @param {Object} data The generation that actually disconnected.
     * @returns {Promise<void>}
     */
    async onRelease(data) {
        let me = this;

        if (data.groupId !== me.groupId) return;
        if (data.releasedBinding) {
            data = {...data, releasedWindowId: data.releasedWindowId ?? data.windowId};
            if (!me.isCurrentRelease(data)) return
        }
        await Promise.all(Array.from(me.sources, ([sourceId, source]) => me.releaseSource(sourceId, source, data)))
    }

    /**
     * @summary Lists committed source records without handing out the registry.
     * @param {String} sourceId
     * @returns {Array}
     */
    ownerEntries(sourceId) { return [...(this.sources.get(sourceId)?.owners ?? [])] }

    /**
     * @summary Lists exact native closes still requiring acknowledgment.
     * @param {String} sourceId
     * @returns {Object[]}
     */
    pendingRetirements(sourceId) { return [...(this.sources.get(sourceId)?.retirements.values() ?? [])].map(entry => entry.vessel) }

    /**
     * @summary Records or withdraws committed ownership and consumes its provisional admission. A new record
     * keeps the item its resource was opened for.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @param {Object|null} entry
     * @param {Object|null} [connection=null]
     * @param {Boolean} [merge=false]
     * @returns {void}
     */
    recordOwner(sourceId, workspaceKey, entry, connection=null, merge=false) {
        let source = this.sources.get(sourceId);
        if (!source) throw new Error('native source is not registered');
        let itemId = entry?.itemId ?? connection?.itemId ?? source.owners.get(workspaceKey)?.itemId ??
            source.connections.get(workspaceKey)?.itemId ?? source.admissions.get(workspaceKey)?.itemId ?? null;
        if (merge) {
            let current = source.owners.get(workspaceKey);
            current && Object.assign(current, entry)
        } else if (entry === null) {
            source.owners.delete(workspaceKey);
            source.connections.delete(workspaceKey)
        } else {
            entry.itemId ??= itemId;
            source.owners.set(workspaceKey, entry);
            if (connection) {
                source.connections.delete(workspaceKey);
                this.clearAdmission(sourceId, workspaceKey)
            }
        }
        source.active && source.effects.ownerChanged?.({itemId, workspaceKey, entry, connection, merge})
    }

    /**
     * @summary Registers a source's effects without replacing any retained native ownership.
     * @param {String} sourceId Opaque source identity within this Group.
     * @param {Object} effects Source-owned platform and projection callbacks.
     * @param {Function} effects.keyFor Maps an opaque item id to its preferred Group workspace key.
     * @param {Function} effects.open Opens with request context and the reserved topologyIdentity.
     * @param {Function} effects.close Closes an exact vessel; false or rejection retains retry authority.
     * @param {Function} [effects.context] Supplies additional runtime context for a binding.
     * @param {Function} [effects.prepare] Asynchronous admission; false refuses the connection.
     * @param {Function} [effects.bound] Embodies the accepted connection after state publication.
     * @param {Function} [effects.ownerChanged] Observes the ownership write, never owns its registry.
     * @param {Function} [effects.unbind] Unbinds projection; false or {retained: true} retains semantic ownership,
     *     and {retained: true, readmit: true} also holds an unretired bound key for its own lineage to bind again —
     *     including while such a hold's rebind is preparing, where a window departing again re-asks and a repeated
     *     `readmit` answer places a fresh hold — until an optional `closed` promise resolves true, `retire()`
     *     confirms closure, or the lease ends (a bound generation retired via `retire()` is never held and reaches
     *     `released` at once).
     * @param {Function} [effects.released] Handles a released resource which was not retained, or a held one
     *     whose lineage did not bind again before its lease ended.
     * @param {Function} [effects.bindingExpired] Observes a formerly bound release awaiting native closure.
     * @param {Function} [effects.expired] Handles acknowledged cleanup of a provisional resource.
     * @param {Function} [effects.leaseEnded] Runs after every lease that ends in the Group, its slot settled.
     * @returns {void}
     */
    registerSource(sourceId, effects) {
        if (typeof sourceId !== 'string' || !sourceId ||
            ['keyFor', 'open', 'close'].some(key => typeof effects?.[key] !== 'function')) {
            throw new TypeError('native source requires an identity and keyFor/open/close effects')
        }
        let source = this.sources.get(sourceId);
        if (!source) {
            source = {admissions: new Map(), connections: new Map(), owners: new Map(), retirements: new Map()};
            this.sources.set(sourceId, source)
        }
        source.effects = effects;
        source.active = true
    }

    /**
     * @summary Hands a held key's committed item to `released` while its lineage has not bound again: when its
     * lease ends, or when its source learns the render target is gone for good. Nothing is closed first — a
     * window that already closed refuses a close, which would strand the item.
     * @param {String} sourceId
     * @param {String} workspaceKey
     * @param {Object} [data={}] The release or lease-expiry envelope `released` receives; falls back to the hold's
     *     captured `releaseData` envelope when empty, and ends `releasedBinding.awaitingClosure` on the current release.
     * @param {Object} [admission=this.getAdmission(sourceId, workspaceKey)]
     * @returns {Promise<Boolean>} Whether a held key was released.
     */
    async releaseHeld(sourceId, workspaceKey, data={}, admission=this.getAdmission(sourceId, workspaceKey)) {
        let me     = this,
            source = me.sources.get(sourceId);
        if (!admission?.readmit || admission.connected || admission.connectingWindowId ||
            source?.admissions.get(workspaceKey) !== admission) return false;
        let envelope = data && Object.keys(data).length ? data : (admission.releaseData ?? {});
        if (me.isCurrentRelease(envelope)) envelope.releasedBinding.awaitingClosure = false;
        me.clearAdmission(sourceId, workspaceKey, admission);
        source.active && await source.effects.released?.({data: envelope, itemId: admission.itemId, workspaceKey,
            entry: source.owners.get(workspaceKey), admission, committed: source.owners.has(workspaceKey)});
        return true
    }

    /**
     * @summary Releases one source's records of the departed window, and hands its item to `released` unless held.
     * A bound generation retired via `retire()` (`entry.retired` or an active `retirements` entry) still runs
     * `unbind` first, is never held for `readmit`, clears `awaitingClosure`, and reaches `released` at once; an
     * unretired `readmit` hold captures `releaseData` for `releaseHeld`. The departed window can itself be a
     * readmit hold's connecting one: a repeated `readmit` answer re-holds the key under a fresh record that
     * cancels the departed rebind, any other answer releases the committed item.
     * @param {String} sourceId
     * @param {Object} source
     * @param {Object} data The generation that actually disconnected.
     * @returns {Promise<void>}
     * @protected
     */
    async releaseSource(sourceId, source, data) {
        let me       = this,
            result   = source.active && await source.effects.unbind?.(data),
            retained = result === false || result?.retained === true;
        if (me.isDestroyed) return;
        if (data.releasedBinding && !me.isCurrentRelease(data)) return;
        if (me.isCurrentRelease(data) && typeof result?.awaitingClosure === 'boolean') {
            data.releasedBinding.awaitingClosure = result.awaitingClosure
        }
        let owned = [...source.owners].find(([, entry]) => entry.windowId === data.windowId),
            match = owned || [...source.connections].find(([, entry]) => entry.windowId === data.windowId)
                || [...source.admissions].find(([, entry]) => entry.connectingWindowId === data.windowId || entry.windowId === data.windowId);
        if (!match) return;
        let [workspaceKey, entry] = match,
            admission             = source.admissions.get(workspaceKey),
            itemId                = entry.itemId ?? admission?.itemId ?? null;
        source.connections.delete(workspaceKey);
        me.clearAdmission(sourceId, workspaceKey, admission);
        let retired = Boolean(entry.retired);
        for (const [key, retirement] of source.retirements) {
            let vessel = retirement.vessel;
            if (retirement.workspaceKey === workspaceKey && (vessel.generationToken
                ? vessel.generationToken === entry.generationToken : vessel.windowName === entry.windowName)) {
                retirement.released = true;
                retired = true;
                source.retirements.delete(key)
            }
        }
        // A readmit hold's connecting window can depart before its `prepare` settles: the committed item still
        // owns its key with no window, so a repeated `readmit` answer holds it again under a fresh record —
        // cancelling the departed rebind — and any other answer hands the item to `released`.
        let reconnecting   = !owned && admission === entry && admission.readmit && source.owners.has(workspaceKey),
            committed      = Boolean(owned || reconnecting),
            holdForReadmit = Boolean((owned || reconnecting) && retained && result?.readmit === true && !retired),
            stayRetained   = retained && !((owned || reconnecting) && result?.readmit === true && retired);
        if (me.isCurrentRelease(data) && !stayRetained) {
            data.releasedBinding.awaitingClosure = false
        }
        if (owned) source.owners.set(workspaceKey, {...entry, windowId: null});
        // A held render target, e.g. a reloading window: the same lineage binds again through admission, while
        // the source's `closed` answer or the lease ending first hands the item to `released` (releaseHeld).
        if (holdForReadmit) {
            let held = {
                connected      : false, connectingWindowId: null, context: null, gestureToken: null, groupId: me.groupId,
                generationToken: entry.generationToken ?? data.generationToken, itemId, readmit: true, releaseData: data,
                windowId       : null, windowName: entry.windowName ?? null, workspaceKey
            };
            source.admissions.set(workspaceKey, held);
            result.closed?.then(closed => closed === true && me.releaseHeld(sourceId, workspaceKey, data, held), () => {})
        }
        if (source.active && !stayRetained) await source.effects.released?.({data, itemId, workspaceKey,
            entry: committed ? source.owners.get(workspaceKey) : entry, admission, committed})
    }

    /**
     * @summary Retains close authority until the platform acknowledges the exact native generation. The
     * vessel names its own key and generation, so a late close of an older resource for the same item never
     * reaches the item's newer one; confirmed retirement releases a held `readmit` key via `releaseHeld` or
     * stamps `retired: true` on a still-bound owner record.
     * @param {String} sourceId
     * @param {Object} vessel
     * @param {Function} [close] The effect captured for this native generation.
     * @returns {Promise<Boolean>}
     */
    async retire(sourceId, vessel={}, close) {
        let me     = this,
            source = me.sources.get(sourceId);
        if (!source) return false;
        // A vessel naming no key is its item's newest resource; one naming its key is that one, whatever came after
        let workspaceKey = vessel.workspaceKey ?? me.keyOf(sourceId, vessel.itemId),
            key          = JSON.stringify([workspaceKey ?? vessel.itemId, vessel.windowName, vessel.generationToken ?? null]),
            retirement   = {vessel, workspaceKey, close: close ?? source.retirements.get(key)?.close ?? source.effects.close},
            closed;
        source.retirements.set(key, retirement);
        try { closed = await retirement.close(vessel) } catch { closed = false }
        if (closed === false && !retirement.released) return false;
        source.retirements.get(key) === retirement && source.retirements.delete(key);
        let matches = entry => entry && (vessel.generationToken
            ? entry.generationToken === vessel.generationToken : entry.windowName === vessel.windowName);
        if (!retirement.released && matches(source.owners.get(workspaceKey))) {
            source.owners.get(workspaceKey).retired = true
        }
        let admission = source.admissions.get(workspaceKey);
        if (matches(admission)) {
            admission.readmit
                ? await me.releaseHeld(sourceId, workspaceKey, admission.releaseData, admission)
                : source.admissions.delete(workspaceKey)
        }
        matches(source.connections.get(workspaceKey)) && source.connections.delete(workspaceKey);
        return true
    }

    /**
     * @summary Retries refused native closes before the same source opens another resource.
     * @param {String} sourceId
     * @param {String} itemId
     * @returns {Promise<Boolean>}
     */
    async retryRetirements(sourceId, itemId) {
        let source = this.sources.get(sourceId);
        for (const {vessel, close} of [...(source?.retirements.values() ?? [])]) {
            if (vessel.itemId === itemId && !await this.retire(sourceId, vessel, close)) return false
        }
        return true
    }

    /**
     * @summary Withdraws a view's effects; committed windows remain owned by the Group.
     * @param {String} sourceId
     * @returns {void}
     */
    unregisterSource(sourceId) {
        if (this.isDestroyed) return;
        let source = this.sources.get(sourceId);
        if (source) source.active = false
    }

    /**
     * @summary Latches the full asynchronous release operation on its binding until it settles.
     * @param {Object} data The exact release scope; stale scopes are refused before work starts.
     * @param {Function} work The caller revalidates after observations and in its queued write guard.
     * @returns {Promise<*>|false} Duplicate pending calls share the promise and its committed result.
     */
    withReleasedBinding(data, work) {
        if (!this.isCurrentRelease(data)) return false;
        let binding = data.releasedBinding;
        if (binding.releaseWork) return binding.releaseWork;
        let pending = Promise.resolve().then(() => this.isCurrentRelease(data) ? work() : false).finally(() => {
            if (binding.releaseWork === pending) binding.releaseWork = null
        });
        binding.releaseWork = pending;
        return pending
    }
}

export default Neo.setupClass(NativeLifecycle);
