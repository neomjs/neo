import Base              from '../../../core/Base.mjs';
import NeoArray          from '../../../util/Array.mjs';
import WorkspaceDocument from '../model/WorkspaceDocument.mjs';

/**
 * @summary The header-action presentation policy of a dock workspace: what each engine action shows,
 * enables or presses for the item its header presents — published once as data on the workspace's
 * state provider, which the retained action instances bind to.
 * @description Membership is owned elsewhere — `toolbar.Base#getActionItems` and
 * `tab.header.Toolbar#isTabButton` decide which actions exist, and the projection emits them once as
 * a constant row. This class owns the second layer, as two halves:
 *
 * **Header truth as data.** {@link #publishDocument} projects the committed document onto the
 * workspace's `stateProvider` — the workspace-level node of the app's provider hierarchy, engine
 * default or consumer-owned alike — under the `dock` namespace: `dock.items.<itemId>.{closable,
 * lockable, locked, pinnable, edge}` and `dock.nodes.<tabsNodeId>.{activeItemId, items}`, plus
 * `dock.popOutAvailable` and `dock.recreateFallback`. The workspace publishes the runtime facts the
 * document does not carry: `dock.items.<itemId>.reloadable` when it resolves a pane,
 * `dock.flights.<itemId>` at a reload's or recreate's edges. Every leaf is a `core.Config` that
 * self-diffs, so publishing an unchanged document moves nothing.
 *
 * **Bindings instead of sweeps.** {@link #createActionBindings} hands the projection one formatter
 * per action config key (`hidden`, `pressed`, `disabled`), closed over the tabs node. A projected
 * action resolves the workspace's provider through the component tree, like any bound component,
 * and `state.Provider#createBinding` runs the formatter as a `core.Effect`: it reads through
 * `getData`, which registers exactly the leaf configs it touched, and re-runs only when one of them
 * changes. A commit that changes no header input — a split resize, another workspace's transaction
 * — re-evaluates no formatter (the publish itself walks the committed document once); a lock toggle
 * re-evaluates the close and lock actions of the one header that presents the item. The one
 * presentation that is not an action config — the lock's pane `inert`
 * and tab-button drag token, with their exact-restore memory in {@link #syncLockItemPresentation} —
 * is bound the same way onto the dock's own chrome: the tabs node's container binds
 * {@link #createNodeLockBinding} and presents the items whose lock changed, a rail binds
 * {@link #createRailLockBinding} for the pane it reveals.
 *
 * Command execution stays with the workspace: its `onDockHeaderAction` router and `handleDock*Action`
 * handlers are the mutation boundary whose results reach this policy as published data. The
 * workspace resolves one instance through its `dockHeaderActionPolicy` config; a replacement
 * inherits the retiring policy's restore memory ({@link #inheritRestoreState}) before the workspace
 * destroys it, so a lock the old policy applied unwinds through the new one.
 *
 * @class Neo.dashboard.dock.projection.HeaderActionPolicy
 * @extends Neo.core.Base
 */
class HeaderActionPolicy extends Base {
    static config = {
        /**
         * @member {String} className='Neo.dashboard.dock.projection.HeaderActionPolicy'
         * @protected
         */
        className: 'Neo.dashboard.dock.projection.HeaderActionPolicy',
        /**
         * The workspace whose header actions this policy presents.
         * @member {Neo.dashboard.dock.Workspace|null} workspace=null
         */
        workspace: null
    }

    /**
     * Exact pre-lock root-inert snapshots keyed by the live pane instance:
     * `{owned:Boolean, value:*}`. A WeakMap cannot prolong a retired pane's lifetime.
     * @member {WeakMap<Neo.component.Base,Object>} lockPaneState=new WeakMap()
     * @protected
     */
    lockPaneState = new WeakMap()
    /**
     * Whether each live tab button owned the SortZone's `neo-draggable` token before lock
     * suppressed it. Unlock restores that exact ownership instead of globally arming drag.
     * @member {WeakMap<Neo.component.Base,Boolean>} lockDragState=new WeakMap()
     * @protected
     */
    lockDragState = new WeakMap()

    /**
     * The item a tabs node presents: the committed active item unless it is railed, then the first item
     * still in the tab flow — the same fallback `LayoutAdapter.projectTabsNode` projects.
     * @param {Object} document Committed dock workspace document
     * @param {Object} node     Tabs node descriptor
     * @returns {String|null}
     * @protected
     * @static
     */
    static effectiveActiveItemId(document, node) {
        let items = HeaderActionPolicy.tabFlowItems(document, node),
            index = items.indexOf(node?.activeItemId);

        return items[index < 0 ? 0 : index] ?? null
    }

    /**
     * The items of a tabs node that are in its tab flow: every item not railed (committed auto-hidden,
     * surfaced by its owning edge zone) — the same filter `LayoutAdapter.projectTabsNode` projects.
     * @param {Object} document Committed dock workspace document
     * @param {Object} node     Tabs node descriptor
     * @returns {String[]}
     * @protected
     * @static
     */
    static tabFlowItems(document, node) {
        return (Array.isArray(node?.items) ? node.items : []).filter(itemId => document?.items?.[itemId]?.autoHidden !== true)
    }

    /**
     * Takes over the exact-restore memory of the policy this instance replaces. The memory is
     * keyed by the live panes and tab buttons — components that outlive the policy that locked
     * them — so a replacement installed while a lock is held must inherit it, or the next unlock
     * would find empty maps and leave a pane inert, a tab button disarmed, or a delegated
     * `dockLock(true)` without its `false`. The maps transfer whole; nothing is copied.
     * @param {Neo.dashboard.dock.projection.HeaderActionPolicy|null} previous
     */
    inheritRestoreState(previous) {
        if (!previous || previous === this) return;

        this.lockPaneState = previous.lockPaneState;
        this.lockDragState = previous.lockDragState
    }

    /**
     * Releases the workspace reference; the WeakMaps retire with the instance unless a
     * replacement inherited them first ({@link #inheritRestoreState}).
     * @param {...*} args
     */
    destroy(...args) {
        this.workspace = null;
        super.destroy(...args)
    }

    /**
     * The formatter a tabs node's container binds to its `dockLockedItemIds`: the ids of the node's
     * items that are committed locked. It reads the node's published item list and each item's
     * `locked` leaf, so it re-runs when an item of this node locks or unlocks, or the node's items
     * change — and for nothing else. Ids travel whole, as array leaves: a delimiter would narrow the
     * identity domain the document validator admits. `this` is the workspace's provider.
     * @param {String} nodeId The tabs node
     * @returns {Function} `() => String[]`
     */
    createNodeLockBinding(nodeId) {
        let me = this;

        return () => {
            let provider = me.workspace?.stateProvider;

            return (provider?.getData(`dock.nodes.${nodeId}.items`) || [])
                .filter(itemId => provider?.getData(`dock.items.${itemId}.locked`) === true)
        }
    }

    /**
     * @summary Publishes what a resolved pane can serve — `dock.items.<itemId>.reloadable`, a `dockReload()`
     * contract on the instance or on its config's module prototype (the card container has not
     * instantiated the slot yet when a projection resolves) — so the reload action's binding reads it
     * instead of probing chrome on every activation. A pure `typeof`, never a resolver call.
     * @param {String} itemId
     * @param {Object|Neo.component.Base|null} pane The resolved config or instance
     * @returns {Object|Neo.component.Base|null} The same pane
     */
    publishPaneContract(itemId, pane) {
        this.workspace?.stateProvider?.setDataAtSameLevel(`dock.items.${itemId}.reloadable`, typeof (pane?.dockReload ?? pane?.module?.prototype?.dockReload) === 'function');

        return pane
    }

    /**
     * The formatter a rail binds to its `dockRevealLocked`: whether the item the rail currently
     * reveals is committed locked. The rail publishes what it reveals (`dock.rails.<railId>.revealed`),
     * so the binding depends on that leaf and on the revealed item's `locked` alone.
     * @param {String} railId The rail's `dockNodeId`
     * @returns {Function}
     */
    createRailLockBinding(railId) {
        let me = this;

        return () => {
            let provider = me.workspace?.stateProvider,
                itemId   = provider?.getData(`dock.rails.${railId}.revealed`);

            return !!itemId && provider?.getData(`dock.items.${itemId}.locked`) === true
        }
    }

    /**
     * The formatter a rail binds to its `dockRevealPopOut`: whether the item the rail currently
     * reveals may pop out. It is the docked header's `pop-out` formula keyed on the revealed item
     * instead of a tabs node's active one: a vessel can open (`dock.popOutAvailable`) and the consumer
     * has not vetoed the action (`dockActionPolicy.pop-out`).
     * @param {String} railId The rail's `dockNodeId`
     * @returns {Function}
     */
    createRailPopOutBinding(railId) {
        let me = this;

        return () => {
            let provider = me.workspace?.stateProvider;

            return !!provider?.getData(`dock.rails.${railId}.revealed`)
                && provider?.getData('dock.popOutAvailable') === true
                && provider?.getData('dockActionPolicy.pop-out') !== false
        }
    }

    /**
     * The formatters the projection binds onto the engine actions of one tabs node: one function
     * per action config key, each closed over the node and reading the workspace's provider through
     * `getData`, so an `Effect` running it depends on exactly the leaves it read — the node's active
     * item and that item's fields. `this` is the provider the action resolved, the workspace's.
     *
     * Every formatter answers for the ACTIVE item: `close` hides for an unclosable or locked item,
     * `lock` hides for an unlockable one and presses while locked, `pin` hides where the collapse
     * could not complete (no owning edge — §2.7, center never rails — or `pinnable: false`),
     * `pop-out` hides while no vessel can open, `reload` hides while neither path can serve the item
     * — no `dockReload()` contract and no recreate fallback — and disables while the item has a
     * flight. Each is the expression its projection constant and its former sync computed, in one
     * place.
     *
     * **The consumer's veto rides the same formulas, from a namespace this class never writes.**
     * `dockActionPolicy.<action> === false` hides an engine action that the engine would otherwise
     * show, and nothing else about it changes: the engine keeps the action's NAME and its behaviour.
     * That separation is the point — `enableDock*Action` decides who OWNS an action (opting out
     * frees the name for a host and stops `Workspace#onDockHeaderAction` routing the intent), which
     * has to stay construction-time, while availability is runtime policy and belongs here. Without
     * this read a consumer had one choice: accept the engine's per-item policy, or re-implement the
     * action's whole behaviour to change one boolean.
     *
     * Reached through the hierarchy, not published here: `getData` resolves a key through
     * {@link Neo.state.Provider#getOwnerOfDataProperty}, so an app declaring `dockActionPolicy` on
     * its OWN provider reaches every workspace beneath it, and an unowned key reads `undefined`
     * with the engine's policy left in charge. The `dock` namespace could not serve this —
     * {@link #publishDocument} rewrites it from the committed document on every commit, so a
     * consumer write there would survive until the next commit and then vanish.
     *
     * The key may be declared up front or assigned later. An `Effect` reading an absent key touches
     * no `Config`, so `state.Provider` lets that miss depend on the key set of every provider it
     * looked in: creating the key re-runs exactly the formatters that read it while it was absent,
     * on the owner or on a descendant, and a late veto lands at once. {@link #publishDocument} still
     * seeds the leaves a formatter reads, so the first run computes from a value, not from `undefined`.
     *
     * ⚠️ Clear a veto per LEAF, never by re-assigning the namespace object. Writing a partial object
     * MERGES: present keys update and omitted keys persist, so `{close: true}` meant as "close
     * allowed, everything else default" keeps every other veto the consumer believed it had just
     * dropped. `setData('dockActionPolicy.<action>', null)` is the way to lift one.
     *
     * `dockActionPolicy.<action>` is a BOOLEAN and must stay one. The policy is workspace-wide; a
     * future per-node policy belongs on a sibling path (`dockActionPolicy.nodes.<nodeId>.<action>`,
     * node-specific winning over workspace-wide over per-item), because widening this key into a
     * record keyed by node id would turn every existing consumer's boolean read into a
     * type-ambiguous one — an additive extension either way, or a migration if the type moves.
     * @param {String} nodeId The tabs node
     * @returns {Object} `{close, lock, maximize, pin, 'pop-out', reload}` → `{configKey: formatter}`
     */
    createActionBindings(nodeId) {
        let   active = provider => provider.getData(`dock.nodes.${nodeId}.activeItemId`) || null,
              field  = (provider, itemId, key) => provider.getData(`dock.items.${itemId}.${key}`),
              // Strict `=== false`: absent, null and every other value leave the engine's own policy
              // deciding, so a consumer publishing nothing sees byte-identical headers.
              vetoed = (provider, action) => provider.getData(`dockActionPolicy.${action}`) === false;

        return {
            close: {
                hidden() {
                    const itemId = active(this);

                    return vetoed(this, 'close') || !itemId || field(this, itemId, 'closable') === false || field(this, itemId, 'locked') === true
                }
            },
            lock: {
                hidden() {
                    const itemId = active(this);

                    return vetoed(this, 'lock') || !itemId || field(this, itemId, 'lockable') === false
                },
                pressed() {
                    const itemId = active(this);

                    return !!itemId && field(this, itemId, 'locked') === true
                }
            },
            // Visibility only. The plugin owns maximization itself (`plugin.Maximize#maximizedNodeId`),
            // which is why this action projects no `pressed` formula and no active-item gate: every
            // docked node can maximize, so the veto is the only thing that can hide it.
            maximize: {
                hidden() {
                    return vetoed(this, 'maximize')
                }
            },
            pin: {
                hidden() {
                    const itemId = active(this);

                    return vetoed(this, 'pin') || !itemId || field(this, itemId, 'pinnable') === false || !field(this, itemId, 'edge')
                }
            },
            'pop-out': {
                hidden() {
                    return vetoed(this, 'pop-out') || !active(this) || this.getData('dock.popOutAvailable') !== true
                }
            },
            reload: {
                disabled() {
                    const itemId = active(this);

                    return !!itemId && !!this.getData(`dock.flights.${itemId}`)
                },
                hidden() {
                    const itemId = active(this);

                    return vetoed(this, 'reload') || !itemId || (field(this, itemId, 'reloadable') !== true && this.getData('dock.recreateFallback') !== true)
                }
            }
        }
    }

    /**
     * @summary Publishes the header truth a committed document carries onto the workspace's provider, under
     * `dock`: per item `closable`, `lockable`, `locked`, `pinnable` and the owning `edge`
     * ({@link Neo.dashboard.dock.model.WorkspaceDocument#findOwningEdge}, the derivation the
     * projection rails by); per tabs node the item it presents and its items in tab flow; the
     * workspace's `popOutAvailable` and `recreateFallback`. Leaves self-diff, so an unchanged
     * document evaluates nothing. These leaves belong to this workspace's provider, including
     * when a popup inherits application data from its parent's provider.
     *
     * The workspace publishes at the commit boundary — a retained action whose inputs changed
     * re-evaluates there — and again as it projects, which is a no-op after a commit and the one
     * publish a statically projected shell gets, so a header's bindings read committed truth on
     * their first run either way. The mount path of a never-refreshed shell publishes once more
     * before it registers the chrome. A transferred item leaves this workspace's catalog, but a
     * retained pane may still read this provider; its former edge retires to `null`.
     * @param {Object|null} document The committed document
     */
    publishDocument(document) {
        let me          = this,
            {workspace} = me,
            provider    = workspace?.stateProvider,
            flights     = {},
            items       = {},
            nodes       = {};

        if (!provider) return;

        Object.entries(document?.items || {}).forEach(([itemId, item]) => {
            items[itemId] = {
                closable: item?.closable !== false,
                edge    : WorkspaceDocument.findOwningEdge(document, itemId) || null,
                lockable: item?.lockable !== false,
                locked  : item?.locked   === true,
                pinnable: item?.pinnable !== false
            };

            // Seeded so a binding's first run computes from a value rather than `undefined`. The
            // flight is owned by the workspace's reload path, so an existing value is never touched.
            !provider.getDataConfig(`dock.flights.${itemId}`) && (flights[itemId] = null)
        });

        let priorItems = provider.getDataConfig('dock.items')?.get() || {};

        Object.keys(priorItems).forEach(itemId => {
            !Object.hasOwn(items, itemId) && (items[itemId] = {edge: null})
        });

        Object.entries(document?.nodes || {}).forEach(([nodeId, node]) => {
            if (node?.type === 'tabs') {
                nodes[nodeId] = {
                    activeItemId: HeaderActionPolicy.effectiveActiveItemId(document, node),
                    items       : HeaderActionPolicy.tabFlowItems(document, node)
                }
            }
        });

        provider.setDataAtSameLevel({
            dock: {
                ...(Object.keys(flights).length > 0 && {flights}),
                items,
                nodes,
                popOutAvailable : workspace.dockPopOutActionActive === true,
                recreateFallback: workspace.hasDockRecreateFallback() === true
            }
        })
    }

    /**
     * Applies or restores one item's lock presentation without changing model state.
     *
     * The content half is delegable, the reload precedent: a pane implementing
     * `dockLock(locked)` owns what locked means for its content — a form disables its fields, a
     * grid turns cell editing off, a stream keeps scrolling — and the engine writes no `inert` for
     * it. The probe is a pure `typeof` on the live card, never a resolver call. The hook fires
     * once per transition, recorded in the same per-pane state as the inert snapshot, so a reactor
     * that runs on every `locked` change never re-locks a pane its author already locked.
     * Without the hook the engine's inert default stands, byte-identical, with its exact-restore
     * clause.
     * @param {Object} data
     * @param {Neo.tab.header.Button|null} [data.button]
     * @param {Boolean} data.locked
     * @param {Neo.component.Base|null} [data.pane]
     */
    syncLockItemPresentation({button=null, locked, pane=null}={}) {
        let me = this;

        if (pane && !pane.isDestroyed) {
            let {vdom}  = pane,
                held    = me.lockPaneState.get(pane),
                changed = false,
                prior;

            if (locked && !held) {
                if (typeof pane.dockLock === 'function') {
                    me.lockPaneState.set(pane, {delegated: true});
                    pane.dockLock(true)
                } else {
                    me.lockPaneState.set(pane, {owned: Object.hasOwn(vdom, 'inert'), value: vdom.inert});
                    changed    = vdom.inert !== true;
                    vdom.inert = true
                }
            } else if (!locked && held) {
                prior = held;
                me.lockPaneState.delete(pane);

                // Reverse along the path that locked: the record decides, never the current probe,
                // so a pane cannot be handed an unlock it never received a lock for.
                if (prior.delegated) {
                    pane.dockLock(false)
                } else {
                    prior.owned ? (vdom.inert = prior.value) : delete vdom.inert;
                    changed = true
                }
            }

            if (pane.cls?.includes('neo-dock-pane-locked') !== locked) {
                let cls = [...pane.cls || []];

                NeoArray.toggle(cls, 'neo-dock-pane-locked', locked);
                pane.setSilent({cls});
                changed = true
            }

            changed && pane.update()
        }

        if (button && !button.isDestroyed) {
            let was = button.wrapperCls?.includes('neo-draggable'),
                next;

            if (locked) {
                !me.lockDragState.has(button) && me.lockDragState.set(button, was);
                next = false
            } else if (me.lockDragState.has(button)) {
                next = me.lockDragState.get(button);
                me.lockDragState.delete(button)
            } else {
                return
            }

            if (was !== next) {
                let cls = [...button.wrapperCls];

                NeoArray.toggle(cls, 'neo-draggable', next);
                button.wrapperCls = cls
            }
        }
    }

}

export default Neo.setupClass(HeaderActionPolicy);
