import Component               from '../../component/Base.mjs';
import Authoring               from './model/Authoring.mjs';
import Container               from '../../container/Base.mjs';
import NeoArray                from '../../util/Array.mjs';
import {isDescriptor}          from '../../core/ConfigSymbols.mjs';
import ClassSystemUtil         from '../../util/ClassSystem.mjs';
import HeaderActionPolicy      from './projection/HeaderActionPolicy.mjs';
import HeaderActions           from './plugin/HeaderActions.mjs';
import LayoutAdapter           from './projection/LayoutAdapter.mjs';
import Maximize                from './plugin/Maximize.mjs';
import MotionSignal            from './projection/MotionSignal.mjs';
import NativeVesselTransaction from './window/NativeVesselTransaction.mjs';
import PreviewProducer         from './interaction/PreviewProducer.mjs';
import PerspectiveSelection    from './interaction/PerspectiveSelection.mjs';
import PerspectiveState        from './projection/PerspectiveState.mjs';
import ProjectionCycle         from './projection/Cycle.mjs';
import Reconciler              from './projection/Reconciler.mjs';
import StateProvider           from '../../state/Provider.mjs';
import TearOut                 from './window/TearOut.mjs';
import ParticipationLifecycle  from './window/ParticipationLifecycle.mjs';
import WorkspaceDocument       from './model/WorkspaceDocument.mjs';
import Operations              from './model/Operations.mjs';
import PreviewContract         from './model/PreviewContract.mjs';
import TopologySeams           from './window/TopologySeams.mjs';

// The workspace classes already warned that a torn-out window has no way back (see projectDockModel)
const unreachableReturnWarned = new Set();

/**
 * @summary The engine-owned dock workspace host: the reducer-container that owns one committed
 * `dockZone.v1` document and turns it into a live projection through the single sanctioned
 * mutation path.
 *
 * Every docking workspace needs the same loop: a pure reducer over the committed document
 * ({@link #applyDockZoneOperation}), a view-sync that stores the next document and re-projects it
 * ({@link #onDockZoneDocumentChange}), a projection of the document into ordinary container configs
 * ({@link #projectDockModel} over {@link Neo.dashboard.dock.projection.LayoutAdapter}), and a reconciliation
 * that hands the surviving live panes into the next projection instead of recreating them
 * ({@link #refreshDockWorkspace} over {@link Neo.dashboard.dock.projection.Reconciler}, bracketed by
 * the FLIP motion signal). Before this class, each consumer wrote that loop by hand; this class owns
 * it once. A basic consumer declares initial {@link #panes} and {@link #zones}. Named arrangements
 * use {@link #perspectives} and {@link #activePerspective}; {@link #resetPerspective} re-applies
 * the committed baseline. Advanced consumers
 * specialize the existing template hooks:
 *
 * - {@link #resolvePane} — custom live component or config resolution beyond declared panes;
 * - {@link #resolveRevealPane} — the same resolution for auto-hide reveal overlays;
 * - {@link #getPreservedItemIds} — consumer-held panes that must survive a projection they are
 *   absent from (the engine adds its own tear-out handles independently);
 * - {@link #beforeRefreshDockWorkspace} — app chrome that syncs on every re-projection;
 * - {@link #getDockProjectionOptions} — extra adapter options: the hover-reveal opt-in, a
 *   drag-affordance layer's cross-zone seams, tear-out policy;
 * - {@link #getRefreshOptions} — the reconciler's geometry-only / retained-topology fast paths.
 *
 * With {@link #enableDockTearOutLifecycle}, the workspace also composes
 * {@link Neo.dashboard.dock.window.TearOut} and owns the cross-window half of the same truth: exact
 * gesture admission, pre-terminal versus committed connection state, placement capture before
 * `detachItem`, same-instance semantic return after physical disconnect, and exact-once teardown.
 * Host/flow/admission-token checks run before the optional {@link #admitTearOutConnection} policy
 * hook; applications contribute only platform vessel open/close, live-pane resolution, optional
 * grant policy, lifecycle observers, and continuations for window routes unrelated to tear-out.
 * The default is inert, so existing Workstation/Demo hosts keep their application lifecycle until
 * their own explicit migration leaves.
 *
 * A workspace that publishes a `crossWindowSortGroup` composes its default cross-window
 * {@link Neo.dashboard.dock.window.Participation} — declinable through {@link #dockParticipation},
 * bound and re-bound by this façade's own window, set and projection seams; a host adds seams through
 * {@link #getDockParticipationConfig} and re-derives no registration lifecycle of its own. The
 * opt-in is the published sort group, not the tear-out flag: a vessel workspace that returns through
 * its close policy participates without the lifecycle.
 *
 * The class satisfies the dock-holder contract Neural Link tooling resolves against
 * (`getDockZoneDocument()` / `applyDockZoneOperation()` / `onDockZoneDocumentChange()`, see
 * `src/ai/client/DockService.mjs`) and the `owner` duck-type of
 * {@link Neo.dashboard.dock.interaction.DragAffordances} (`dockModel` plus the reducer and the view-sync), so an
 * agent, a splitter, a rail, a drag gesture and a tour runner all commit through one path.
 *
 * After initial construction, the committed document advances through {@link #onDockZoneDocumentChange}
 * (or Group adoption), and every re-projection is ONE atomic ownership transaction —
 * commits schedule off the SETTLED tail of {@link #refreshPromise}, so a later commit can never
 * start a second staged shell before the first settled, and a FAILED transaction stays observable
 * on its own {@link #refreshPromise} snapshot without suppressing any later one. A configured
 * {@link #dockHostReference} that resolves to no live host rejects the refresh loudly: the
 * committed truth already advanced, and settling silently would freeze stale chrome over it.
 *
 * The projection mounts into the dock host — this container itself by default, or a dedicated child
 * named by {@link #dockHostReference} when a consumer keeps persistent overlay siblings (a preview
 * renderer, drop indicators) beside the projected shell. {@link #dockShellIndex} names the shell's
 * index inside that host, so app chrome may precede it.
 *
 * Theme scope — two classes, two jobs: the projected tree carries `.neo-dashboard` on every zone
 * (the adapter stamps it), and that projected class is the DEFAULT CARRIER — the engine re-declares
 * its `--dock-*` defaults there so the affordance floor reaches a projected zone in a host that has
 * adopted nothing; a value set on an outer scope is shadowed by the nested projected one. This
 * class's own `neo-dock-workspace` baseCls appears exactly once per workspace and is the OVERRIDE
 * ANCHOR a consumer's token values scope to. The defaults never move onto the root. The dock motion
 * and token contract lives in the `Neo.dashboard.Container` theme file, which this class declares
 * as an additional theme dependency; a subclass that declares its own `additionalThemeFiles`
 * replaces the list and must keep that entry.
 *
 * ## The façade contract
 *
 * This class is a FAÇADE: it owns cross-concern ordering and the one mutation boundary, and it owns
 * no concern outright. Everything it fronts — classification, presentation policy, declinable
 * stateful affordances, the engine actions' execution, the tear-out gesture machine, multi-window
 * lifecycle — belongs to a named owner beside it. The contract below is stated rather than inferred, because an inferred façade
 * becomes a forwarding shell one method at a time: each extraction guesses which callbacks the host
 * still owes, and the guesses do not have to agree.
 *
 * **There are TWO contracts here, not one, and naming the adapter does not retire the protocol.**
 *
 * *The generic participant protocol* is what `Neo.manager.Transaction` executes, and it is enforced
 * rather than documented: a registered participant must expose `capture`, `prepare`, `adopt` and
 * `compensate` as functions or its transaction is refused outright. Its shape carries the
 * atomicity guarantees:
 *
 * - `capture()` is **synchronous** and must return `{value, generation, revision}` — a promise or a
 *   missing key throws. A capture that could await would let the heap move under the transaction it
 *   is snapshotting.
 * - `prepare(input, captured, context)` may be asynchronous. It is the only phase that may be.
 * - `adopt` and `compensate` are **synchronous by requirement**. Adoption across participants is
 *   all-or-nothing, and a compensation that could await is a window in which a half-adopted
 *   topology is observable.
 * - `project(context)` runs post-commit, outside the atomic section.
 *
 * *The dock adapter* is `window/WorkspaceSet`, which composes those four out of callbacks a
 * workspace registers at bind time — never by being imported, and never by exposing its fields:
 *
 * - `getDocument()` — the participant's current committed document. Registration never READS it;
 *   the first transaction establishes the reference, so binding cannot mint a phantom revision.
 * - `setDocument(value)` — the adapter's adoption write, invoked inside the synchronous adopt phase
 *   above. A participant that refuses adoption refuses the whole transaction, never half of it.
 * - `getRevision()` — optional. Supplied when a host tracks its own revision; omitted, the adapter
 *   derives one by identity comparison across observations.
 * - `project(context)` — the post-commit presentation callback. It receives the transaction
 *   **context**, not a document: the committed value is read from `context.snapshot`, and the
 *   adapter adds `preserveItemIds` naming the panes owned by sibling participants, so a source
 *   refresh cannot destroy a pane before its destination adopts it, plus `isCurrent()`, false once
 *   a newer commit adopted this participant's next document. It must return the projection
 *   promise and must NOT admit another document write — projection observes the committed document,
 *   it does not advance it. That is {@link #onDockZoneDocumentChange} being the sole mutation path,
 *   restated at the seam where a participant could otherwise break it.
 *
 * The distinction is load-bearing: a host reading the adapter list alone would believe adoption may
 * await, and the protocol above is precisely what forbids it.
 *
 * **The import direction is two-way, and only one half is intuitive.** The topology manager must not
 * import dock concepts — that keeps it general. The other half has a price tag: this module lands in
 * every single-window application, so one static import of the topology manager would pull the whole
 * multi-window machinery into a download that never opens a second window. The manager IS reachable
 * from here, through a DYNAMIC import — that lazy edge is the boundary, not an accident, and the
 * distinction is measured rather than asserted (see the import-direction arm, which walks the static
 * closure in both directions and treats the dynamic edge as the feature it protects).
 *
 * **Native lifecycle belongs to the Group.** Its NativeLifecycle owner holds admissions, connections,
 * committed native ownership and retained close attempts. This façade registers platform effects
 * and projection callbacks; it keeps no competing native registry. Participant `dispose` callbacks
 * release owned components when the Group explicitly retires, independently of window unbind.
 *
 * @class Neo.dashboard.dock.Workspace
 * @extends Neo.container.Base
 * @see Neo.dashboard.dock.projection.HeaderActionPolicy
 * @see Neo.dashboard.dock.projection.LayoutAdapter
 * @see Neo.dashboard.dock.projection.Reconciler
 * @see Neo.dashboard.dock.model.WorkspaceDocument
 * @see learn/agentos/DockZoneModel.md
 * @see learn/guides/uibuildingblocks/DockLayouts.md
 */
class Workspace extends Container {
    static config = {
        /**
         * A topology restore resolves its holder as the component carrying the dock document, so
         * the seams must be here; their implementation is not.
         * @member {Neo.core.Base[]} mixins=[TopologySeams]
         */
        mixins: [TopologySeams],
        /**
         * @member {String} className='Neo.dashboard.dock.Workspace'
         * @protected
         */
        className: 'Neo.dashboard.dock.Workspace',
        /**
         * @member {String} ntype='dock-workspace'
         * @protected
         */
        ntype: 'dock-workspace',
        /**
         * The dock motion/token contract (`--dock-transition-*`, reveal keyframes, splitter
         * cursors) lives in the `Neo.dashboard.Container` theme file — the projected dock tree is
         * plain containers, so per-class loading never fetches it; the workspace declares the
         * dependency. A subclass declaring its own list must repeat this entry.
         * @member {String[]} additionalThemeFiles=['Neo.dashboard.Container']
         */
        additionalThemeFiles: ['Neo.dashboard.Container'],
        /**
         * @member {String[]} baseCls=['neo-dock-workspace']
         */
        baseCls: ['neo-dock-workspace'],
        /**
         * Reference name of the child container the projection mounts into, for consumers that
         * keep persistent overlay siblings beside the projected shell. `null` mounts the
         * projection into this container itself.
         * @member {String|null} dockHostReference=null
         */
        dockHostReference: null,
        /**
         * Config merged into every projected shell (e.g. `{flex: 1}` when the shell shares a
         * vbox with app chrome). `null` projects the adapter output unchanged.
         * @member {Object|null} dockProjectionConfig=null
         */
        dockProjectionConfig: null,
        /**
         * Projects one persistent close action into each Dock tab header. Enabled by default;
         * explicit `false` retains the compatibility escape.
         * @member {Boolean} enableDockCloseAction=true
         */
        enableDockCloseAction: true,
        /**
         * Projects one engine-owned lock toggle into each Dock tab header. The committed
         * `locked` item field is the hard boundary: close, detach and source movement fail
         * closed in the reducer. Workspace presentation mirrors that truth by making the pane
         * inert, hiding close, and suppressing the tab drag source while preserving exact prior
         * inert and drag-token ownership for unlock.
         *
         * On by default, like the other five. It was the one action a host had to ask for, from a
         * time when the engine did not yet own it: the lock action, the pane delegation contract
         * and the `itemFlags` change class that keeps a toggle from restaging the shell all landed
         * afterwards, leaving a host enabling this to supply nothing. `false` remains the explicit
         * opt-out, and withholds the icon configs from the projection context with it.
         *
         * The content half is delegable, exactly like reload: a pane implementing
         * `dockLock(locked: Boolean): void` owns what locked means for its content (a form
         * disables its fields, a grid turns cell editing off, a read-only view keeps scrolling
         * and selecting) and receives `true` on lock and `false` on unlock, once per transition,
         * on the in-flow card and on the revealed rail pane alike; the engine then writes no
         * `inert` at all. The probe is a pure `typeof` on the live card, never a resolver call.
         * The structural half — the reducer's refusals, the hidden close action, the suppressed
         * drag source, the `neo-dock-pane-locked` frame cue — is never delegated.
         * @member {Boolean} enableDockLockAction=true
         */
        enableDockLockAction: true,
        /**
         * Icon of the projected lock action while the active item is unlocked.
         * @member {String} dockLockIconCls='fa fa-lock'
         */
        dockLockIconCls: 'fa fa-lock',
        /**
         * Icon of the projected lock action while the active item is locked.
         * @member {String} dockUnlockIconCls='fa fa-lock-open'
         */
        dockUnlockIconCls: 'fa fa-lock-open',
        /**
         * Projects one persistent pin action into each Dock tab header — the entry half of the
         * collapse-to-rail round-trip (docking design record §2.7). Pressing it on an edge-owned pane
         * collapses that pane to its owning edge rail; the way back is the rail's existing reveal
         * overlay and its pin control. Enabled by default; explicit `false` removes the action.
         * @member {Boolean} enableDockPinAction=true
         */
        enableDockPinAction: true,
        /**
         * Projects one engine-owned reload action into each Dock tab header — runtime only: no
         * operation is committed and the document never changes. A pane implementing
         * `dockReload(): void | Promise<*>` owns what reload means (its stores, caches, re-render —
         * the author's decision, opted into by implementing the method), decided by a pure `typeof`
         * probe on the live card, never a resolver call; a pane without the contract keeps the
         * action and is served by the engine's recreate — the two-phase transaction that replaces
         * the live pane only after a validated fresh candidate exists (docking design record §2.6,
         * as amended). The action hides only where the host declared no recreate through
         * {@link #hasDockRecreateFallback}. One invocation per item may be in flight (the action
         * disables for the window), and every completion — sync throw, async rejection, async
         * success — settles exactly once through the `dockReloadSettled` event
         * (`{dockNodeId, itemId, errors}`); a failing `dockReload()` keeps the pane, always.
         * Enabled by default; explicit `false` removes the action.
         * @member {Boolean} enableDockReloadAction=true
         */
        enableDockReloadAction: true,
        /**
         * Installs the engine-owned maximize toggle, {@link Neo.dashboard.dock.plugin.Maximize},
         * at construction unless the consumer already supplied one through `plugins`. The plugin
         * owns every maximize member — the projected action and its icons, the transient
         * `maximizedNodeId`, the FLIP motion, the resize re-measurement and the `Escape` restore.
         * Enabled by default; explicit `false` creates no plugin, so the workspace projects no
         * toggle, registers no observer and binds no key.
         * @member {Boolean} enableDockMaximizeAction=true
         */
        enableDockMaximizeAction: true,
        /**
         * Installs the engine-owned header-action behaviour,
         * {@link Neo.dashboard.dock.plugin.HeaderActions}, at construction unless the consumer
         * already supplied one through `plugins`. The plugin executes close, lock, pin, pop-out
         * and reload — each still gated on its own `enableDock*Action` config here — and owns the
         * reload's two-phase recreate transaction. `false` or `null` installs nothing: the
         * workspace then re-emits every header action as the `dockHeaderAction` event and a host
         * that projected the actions answers them itself; the policy still decides what projects.
         * @member {Boolean|null} enableDockHeaderActionsPlugin=true
         */
        enableDockHeaderActionsPlugin: true,
        /**
         * @summary Reveals a dock pane's focus-gated header actions (`reload`, `pin`, `lock`, `pop-out`)
         * when the pointer hovers the pane (`tab.Container`), in addition to when the pane holds focus.
         *
         * Off by default so the quiet-inactive contract remains the baseline. When enabled, the option
         * threads through `LayoutAdapter` to every projected tab header toolbar (`showOnHover: true`),
         * and `Neo.tab.plugin.Overflow` reserves the full action-cluster span while unhovered so hovering
         * into and out of a pane never shifts its tab overflow partition.
         * @member {Boolean} headerActionsShowOnHover_=false
         * @reactive
         */
        headerActionsShowOnHover_: false,
        /**
         * @summary Projects a `pop-out` header action that detaches the active pane into its own
         * vessel window, through the drag tear-out's own commit path.
         *
         * The stable action projects by default, while availability derives from the one effective
         * {@link #tearOutHandlers} bundle. A workspace with no handler keeps the action hidden; a
         * host-owned handler is sufficient and must not force the base tear-out lifecycle beside it.
         *
         * **Focus and announcement stay host-owned, deliberately.** The pane moves; this workspace
         * makes no promise about where focus lands or what a screen reader hears. Both belong to the
         * host: it opened the vessel through its own admission seam, so only it can honestly promise
         * focus into that window, and an announcement without a host-owned `aria-live` region is
         * theater. A host wanting focus-follow implements it at the seam it already owns. If
         * focus-on-pop-out becomes family policy it arrives as its own leaf with the full a11y
         * story, not smuggled in here.
         * @member {Boolean} enableDockPopOutAction=true
         */
        enableDockPopOutAction: true,
        /**
         * Icon of the projected pop-out action.
         * @member {String} dockPopOutIconCls='far fa-window-restore'
         */
        dockPopOutIconCls: 'far fa-window-restore',
        /**
         * The header-action presentation policy: which engine action is shown, enabled or pressed
         * for which pane, re-derived onto the retained action instances after every commit and
         * active-item change. Resolved to one instance bound to this workspace — a module config or
         * an instance replaces the engine policy without overriding workspace methods, at
         * construction or live: the replacement inherits the retiring policy's lock-restore memory
         * before that policy is destroyed, so a lock held across the swap still unwinds exactly.
         * @member {Neo.dashboard.dock.projection.HeaderActionPolicy|Object|null} dockHeaderActionPolicy_=null
         * @reactive
         */
        dockHeaderActionPolicy_: null,
        /**
         * Tooltip texts of the engine-owned header actions and the rail's reveal pin, keyed by
         * action state: `lock` / `unlock`, `reload`, `unpin`, `popOut`, `maximize` / `restore`,
         * `close`, `revealPin`. A consumer restates wording or language per key: the map deep-merges
         * over these defaults, and a key set to `null` leaves that action without a tooltip — for a
         * toggle, in the state that key names: a `null` `unlock` clears the tooltip while the pane is
         * locked and `lock` restores it on unlock. Both halves of a toggle reach the action as its
         * declared pair, and {@link Neo.toolbar.ActionButton} keeps text, icon and accessible name
         * coherent on the retained instance from whichever half `pressed` selects.
         *
         * A half that is simply ABSENT behaves as a `null` one: supplying `lock` without `unlock`
         * gives that toggle a tooltip while unpressed and none while pressed. The pressed state
         * never inherits the other half's text, because a tooltip naming the state the control
         * just left is worse than none.
         * @member {Object} dockActionTooltips_
         * @reactive
         */
        dockActionTooltips_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                close    : 'Close',
                lock     : 'Lock pane',
                maximize : 'Maximize',
                popOut   : 'Pop out into a window',
                reload   : 'Reload pane',
                restore  : 'Restore',
                revealPin: 'Pin back into the layout',
                unlock   : 'Unlock pane',
                unpin    : 'Unpin into the rail'
            }
        },
        /**
         * Enables the engine-owned dock tear-out admission/document/window lifecycle. Disabled
         * by default so ordinary workspaces and hosts carrying their own legacy lifecycle remain
         * byte-behaviorally unchanged until their migration leaf.
         * @member {Boolean} enableDockTearOutLifecycle=false
         */
        enableDockTearOutLifecycle: false,
        /**
         * The cross-window participation this workspace composes once it publishes a
         * `crossWindowSortGroup` through {@link #getDockProjectionOptions} — the §2.3 registry identity
         * is the opt-in, exactly as {@link Neo.dashboard.dock.window.Participation} states it, so a
         * workspace that publishes none composes nothing. A declinable collaborator in the maximize
         * affordance's shape (docking design record §2.3): `true` composes the engine class, imported
         * on first use so a single-window host never loads the coordinator chain; a config
         * `{module, ...seams}` composes that class with those seams, synchronously; an instance is
         * adopted as supplied and stays its creator's to destroy; `null` or `false` declines — a host
         * keeping its own composition. The live instance is {@link #participation}; its lifecycle —
         * composed once this workspace has a window and the sort group, re-composed when a binding
         * (window, set, identity, sort group) changes, destroyed with this workspace — is this
         * façade's. Host seams ride {@link #getDockParticipationConfig}.
         * @member {Boolean|Object|Neo.dashboard.dock.window.Participation|null} dockParticipation=true
         */
        dockParticipation: true,
        /**
         * Index of the projected shell inside the dock host — `1` when one toolbar precedes it.
         * @member {Number} dockShellIndex=0
         */
        dockShellIndex: 0,
        /**
         * Prefix of the per-item marker class the FLIP addon correlates across a re-projection.
         * {@link #resolveProjectedPane} and {@link #prepareRecreateCandidate} stamp
         * `<prefix><encoded item id>` onto every plain pane config, so consumers never carry the
         * marker by hand — including through a `resolveFreshPane` override.
         * @member {String} flipMarkerPrefix='dock-flip-item-'
         */
        flipMarkerPrefix: 'dock-flip-item-',
        /**
         * The workspace-level node of the app's provider hierarchy. Header truth lives here under
         * `dock` — per item `closable` / `lockable` / `locked` / `pinnable` / `edge` / `reloadable`, per
         * tabs node the presented item, flights and capabilities — published once per commit by
         * {@link Neo.dashboard.dock.projection.HeaderActionPolicy#publishDocument} and bound by the
         * projected header actions, which resolve this provider through the component tree like any
         * bound component. A consumer's own `stateProvider` config replaces this default and hosts
         * the same keys beside its own; the chain above is untouched either way.
         * @member {Object} stateProvider={module: StateProvider}
         */
        stateProvider: {module: StateProvider},
        /**
         * The Group this workspace belongs to — learned from its window's accepted binding and kept for
         * the workspace's lifetime. A reload releases the window's slot and rebinds the next generation,
         * a vessel closes, a lease runs out: the documents this workspace's host registered stay this
         * Group's, reached through this value and never through the live binding. `null` until the
         * binding is accepted — a first boot mints its identity and awaits the carrier, so the value
         * arrives through {@link #onTopologyGroupBinding} after construction; a never-bound host has no
         * membership to reach. Hosts register their participants from {@link #afterSetTopologyGroupId}.
         * @member {String|null} topologyGroupId_=null
         * @reactive
         */
        topologyGroupId_: null,

        /** @member {String|null} nativeWindowClosePolicy=null Construction-time opt-in: 'return' or 'retain'; null preserves the existing release flow. */
        nativeWindowClosePolicy: null,
        /** @member {String|null} nativeWindowReturnTargetKey=null Physical binding key of the receiving workspace. */
        nativeWindowReturnTargetKey: null,

        /**
         * Initial component configs keyed by pane ID. Captured after `onConstructed`, before
         * mounting; later assignments or mutations do not change the consumed declarations.
         * Modules, lazy loaders, bindings and other runtime config stay outside the document.
         * @member {Object|null} panes=null
         */
        panes: null,
        /** @member {Object|null} perspectives=null Named zones or already-lowered documents, captured once at construction. */
        perspectives: null,
        /**
         * @member {String|null} activePerspective_=null Accepted declared selection intent, not completion.
         * Unknown names retain committed identity; equal assignments are no-ops. Use resetPerspective to restore again.
         * @reactive
         */
        activePerspective_: null,

        /**
         * Initial nested dock arrangement. Strings/arrays name tabs; objects describe splits
         * or edge zones. A supplied valid dockModel wins. Later assignments do not reset it.
         * @member {Object|String|String[]|null} zones=null
         */
        zones: null
    }

    /** Captured configs with runtime IDs resolved by the component manager.
     * @member {Object|null} paneDeclarations=null @protected
     */
    paneDeclarations = null

    /** Initial catalog records retained for reopening through addItem.
     * @member {Object|null} declaredPaneItems=null @protected
     */
    declaredPaneItems = null

    /**
     * The live committed dock-zone document — the single source of truth the view projects from.
     * Seeded at construction, then advanced through the host/Group commit path; readable through the holder
     * contract's {@link #getDockZoneDocument} before any operation has run.
     * @member {Object|null} dockModel=null
     */
    dockModel = null

    /**
     * The placement producer behind the in-window cross-zone drop path. Created here, destroyed
     * here; a consumer composing {@link Neo.dashboard.dock.interaction.DragAffordances} routes its drop seam
     * through that controller's own producer instead (see {@link #getDockProjectionOptions}).
     * @member {Neo.dashboard.dock.interaction.PreviewProducer|null} dockPreviewProducer=null
     * @protected
     */
    dockPreviewProducer = null

    /**
     * The in-flight deferred re-projection, tracked as an awaitable: every committed operation
     * defers its view-sync one tick, so any consumer that must observe a SETTLED surface — a tour
     * replay, a reveal cue, a teardown-sensitive probe — awaits this promise instead of racing that
     * deferral. Commits chain with their document and one-use descriptor snapshots, so staged
     * transactions cannot overlap or cross-correlate. Each commit stores the promise of ITS OWN
     * transaction here: a rejection belongs to whoever awaits the snapshot taken at that commit,
     * and the next commit schedules off the settled tail, never off the rejection.
     *
     * **It is not updated synchronously on every path.** `onDockZoneDocumentChange`'s Group branch
     * returns the write and schedules no projection: the commit queues that as a detached microtask
     * and the write resolves first, so immediately after a Group-routed change this field still holds
     * the PREVIOUS refresh — or `null`, on a shell projected statically before any commit. A consumer
     * that needs the refresh a specific change scheduled must await that change's own promise first;
     * reading this field at call time reads the one before it.
     *
     * The projection repair ({@link #onDockProjectionFailed}) is one more chained writer: it joins
     * this tail as a commit does and stands down once {@link #scheduledProjection} has moved on.
     * @member {Promise|null} refreshPromise=null
     * @protected
     */
    refreshPromise = null

    /**
     * The most recent scheduling through {@link #projectDockZoneDocument}, as `{document}` with the
     * committed document held by identity; `null` until the funnel has run once, so a host whose
     * projections were all direct calls still repairs. A projection repair compares the snapshot it
     * failed on against this record and stands down when a newer commit has been scheduled since,
     * the `null` document (the clear) included: that commit's projection, serialized after the
     * failure, is the repair. A record rather than the bare document, because a field that starts
     * out `null` cannot tell a scheduled clear from nothing scheduled yet; identity rather than
     * {@link #dockModel}, which the plain path assigns after the funnel returns and the Group path
     * leaves to the consumer's `setDocument`.
     * @member {Object|null} scheduledProjection=null
     * @protected
     */
    scheduledProjection = null

    /**
     * The newest projection {@link #refreshDockWorkspace} parked because its host is headless or its window had departed, as
     * `{document, refreshOptions, tabInsertDescriptor}`; the next mount runs it (see {@link #afterSetMounted}).
     * @member {Object|null} departedProjection=null
     * @protected
     */
    departedProjection = null

    /**
     * The newest re-projection a commit chained (see {@link Neo.dashboard.dock.projection.Cycle}): its
     * `adoption` settles once the reconcile has landed the committed document in the host, before the
     * motion and the post-projection hook {@link #refreshPromise} still waits out, and its `timing` is
     * the per-phase receipt. Same pointer discipline as the refresh: read it when the commit that
     * scheduled the cycle has returned.
     * @member {Neo.dashboard.dock.projection.Cycle|null} projectionCycle=null
     * @protected
     */
    projectionCycle = null

    /**
     * The newest commit's supersession. {@link #projectDockZoneDocument} creates one per commit and aborts the one
     * before it, whether that refresh is in flight or still queued; a refresh queued outside a commit joins the one
     * current when it is queued ({@link #getProjectionAbort}). The reconciler hands its signal to the overflow
     * recaptures it starts, so a read that never answers cannot hold a newer projection behind it.
     * @member {AbortController|null} projectionAbort=null
     * @protected
     */
    projectionAbort = null

    /**
     * @summary The Group-owned native lifecycle; this view contributes effects, not native state.
     * @member {Neo.manager.transaction.NativeLifecycle|null} nativeWindows=null
     * @protected
     */
    nativeWindows = null

    /**
     * The composed cross-window participation (see {@link #dockParticipation}), or `null` while this
     * workspace has no window, publishes no sort group, or declined.
     * @member {Neo.dashboard.dock.window.Participation|null} participation=null
     */
    participation = null

    /**
     * Settles to {@link #participation} after the latest {@link #syncDockParticipation}: the engine
     * default imports its module on first use, so a host that must observe the registered target
     * awaits this rather than reading the member.
     * @member {Promise<Neo.dashboard.dock.window.Participation|null>|null} participationPromise=null
     */
    participationPromise = null

    /**
     * Whether {@link #participation} is this façade's to destroy — `false` for an adopted instance.
     * @member {Boolean} participationOwned=false
     * @protected
     */
    participationOwned = false

    /**
     * `Neo.manager.Transaction`, once the tear-out lifecycle loaded it — `null` until then, and for a
     * workspace that never opted in. The module is not part of a single-window app's closure: the
     * opt-in is the load, so a host with the lifecycle off pays no Group machinery.
     * @member {Neo.manager.Transaction|null} transactionManager=null
     * @protected
     */
    transactionManager = null

    /**
     * Resolves to {@link #transactionManager} once it is loaded and this workspace observes its Group;
     * `null` for a workspace that never asked (see {@link #loadTransactionManager}).
     * @member {Promise<Neo.manager.Transaction>|null} transactionManagerReady=null
     * @protected
     */
    transactionManagerReady = null

    /**
     * This workspace's tear-out choreography: the {@link Neo.dashboard.dock.window.TearOut} it creates
     * and destroys when `enableDockTearOutLifecycle` is on, or one a host supplies and owns.
     * @member {Neo.dashboard.dock.window.TearOut|null} tearOutHandlers=null
     * @protected
     */
    tearOutHandlers = null

    /**
     * The opener's handle of each bound tear-out vessel, by Group key: `{nativeHandleKey, ownerWindowId}`.
     * It outlives the vessel's route-less reloads, so a release can still ask whether the window closed
     * ({@link Neo.dashboard.dock.window.NativeVesselTransaction#holdReleasedVessel}).
     * @member {Object} vesselHandles={}
     * @protected
     */
    vesselHandles = {}

    /**
     * Set while this workspace runs without a page, because one of its panes is in another window: the Group slot the
     * reloaded page comes back to, and whether the page held only this one of its class (see {@link #takeRetained}).
     * @member {{onlyOne: Boolean, workspaceKey: String}|null} retention=null
     * @protected
     */
    retention = null

    /**
     * Item ids with a `dockReload()` invocation in flight — the single-flight guard: a second
     * activation during the window neither invokes nor settles.
     * @member {Set<String>} dockReloadInFlight=new Set()
     * @protected
     */
    dockReloadInFlight = new Set()

    /**
     * Item ids with a recreate transaction in flight — the same single-flight contract the reload
     * guard above uses, for the same reason: one settlement per invocation.
     * @member {Set<String>} dockRecreateInFlight=new Set()
     * @protected
     */
    dockRecreateInFlight = new Set()

    /**
     * The render target whose geometry stream this Workspace has already armed. This is a
     * duplicate-call guard, not ownership of the realm-global WindowPosition observation: moving
     * away never disables a stream another Workspace may still consume.
     * @member {String|null} observedWindowGeometryId=null
     * @protected
     */
    observedWindowGeometryId = null

    /** @member {Neo.dashboard.dock.interaction.PerspectiveSelection|null} perspectiveSelection=null Selection owner. */
    perspectiveSelection = null

    /**
     * @summary Seeds perspective data before the received provider's formulas first execute.
     * @param {Object|Neo.state.Provider|null} value
     * @param {Neo.state.Provider|null} oldValue
     * @returns {Neo.state.Provider|null}
     * @protected
     */
    beforeSetStateProvider(value, oldValue) {
        return super.beforeSetStateProvider(PerspectiveState.seedProvider(this, value), oldValue)
    }

    /** @summary Validates runtime intent against the captured declarations. @param {String} value @returns {String} */
    beforeSetActivePerspective(value) {
        let selection = this.perspectiveSelection;
        if (selection?.initialized) return selection.accept(value);
        if (this.isConstructed && !selection && value !== null) {
            console.error('No declared perspectives are available');
            return null
        }
        return value
    }

    /** @summary Routes accepted intent and publishes public synchronization. @param {String} value @param {String} oldValue */
    afterSetActivePerspective(value, oldValue) {
        if (this.perspectiveSelection?.initialized) {
            this.perspectiveSelection.onIntent(value);
            this.fire('activePerspectiveChange', {value, oldValue})
        }
    }

    /** @summary Re-applies the committed declared baseline as an explicit write. @returns {Promise<Object>} */
    resetPerspective() {
        return this.perspectiveSelection?.restore() ?? Promise.resolve({document: this.dockModel, errors: ['no declared perspective']})
    }

    /**
     * @summary The declared perspective names: what a saved record may equal but never take. The
     * persistence libraries take this through their `declaredPerspectives` wiring.
     * @returns {String[]} Empty when nothing is declared.
     */
    declaredPerspectives() {
        return this.perspectiveSelection?.names ?? []
    }

    /**
     * @summary The origin a captured snapshot carries: the accepted-write identity, never a published
     * leaf, so an auto-save that captures before projection still records the right name.
     * @returns {Object} `{declaredPerspective}`, or an empty object when nothing is declared.
     */
    perspectiveProvenance() {
        return this.perspectiveSelection?.provenance() ?? {}
    }

    /**
     * @summary The identity change a Group write adopts beside a restored snapshot's document, or null
     * when the snapshot carries no origin this workspace declares — the selection then retains its
     * last committed or initialized declared baseline.
     * @param {Object|null} metadata The snapshot's `metadata`
     * @returns {{workspaceKey: String, input: {name: String}}|null}
     */
    perspectiveOriginChange(metadata) {
        return this.perspectiveSelection?.originChange(metadata) ?? null
    }

    /**
     * @summary Initializes dock-owned services and arms geometry only when already window-bound.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        if (this.enableDockCloseAction) {
            // Closing a node's last item prunes its empty TabContainer. The surviving workspace
            // root is therefore the semantic focus fallback and must accept programmatic focus.
            this.vdom.tabIndex = -1
        }

        this.dockPreviewProducer = Neo.create(PreviewProducer);

        // The maximize affordance is a declinable collaborator: installed here unless the consumer
        // supplied its own instance through `plugins`, never a member of this class.
        if (this.enableDockMaximizeAction && !this.getPlugin('dock-maximize')) {
            this.plugins = [...(this.plugins || []), {module: Maximize}]
        }

        // The header-action behaviour is the same kind of collaborator: the policy projects the
        // actions, this plugin executes them, and a consumer may supply or decline it.
        if (this.enableDockHeaderActionsPlugin && !this.getPlugin('dock-header-actions')) {
            this.plugins = [...(this.plugins || []), {module: HeaderActions}]
        }

        if (this.enableDockTearOutLifecycle) {
            this.tearOutHandlers = Neo.create(TearOut, {
                applyOperation      : descriptor => this.applyTearOutOperation(descriptor),
                awaitRefresh        : () => this.refreshPromise,
                closeVessel         : vessel => this.nativeWindows?.retire(this.id, vessel) ?? false,
                commitReturn        : document => this.onDockZoneDocumentChange({document}),
                findContainingTabsId: (document, itemId) => WorkspaceDocument.findContainingTabsId(document, itemId),
                getDocument         : () => this.dockModel,
                materializePane     : itemId => this.materializeDockPane(itemId),
                onAdoptionFailed    : data => this.reportDockAdoptionFailure(data),
                onDocumentChange    : (document, operation, vessel) => this.onTearOutDocumentChange(document, operation, vessel),
                onPaneAdopted       : (itemId, entry, connection, isMerge, workspaceKey=entry?.workspaceKey ?? connection?.workspaceKey) => {
                    if (!this.nativeWindows) {
                        if (entry === null) return;
                        throw new Error('native source is not bound')
                    }
                    // A key-less withdrawal addresses the item's newest vessel, as the destructive paths do
                    workspaceKey ||= entry === null ? this.nativeWindows.keyOf(this.id, itemId) : null;
                    if (workspaceKey) this.nativeWindows.recordOwner(this.id, workspaceKey, entry, connection, isMerge);
                    else if (entry !== null) throw new Error(`Workspace ${this.id}: tear-out ownership of "${itemId}" names no vessel`)
                },
                onPaneReturn: data => this.onDockPaneReturn(data),
                openVessel  : async request => {
                    let manager = await this.loadTransactionManager();
                    this.resolveTopologyGroup(manager);
                    return this.nativeWindows?.acquire(this.id, request) ?? null
                },
                // The three below are GENERIC pane capabilities, not tear-out members: a consumer
                // that owns its pane lifecycle overrides these three and nothing else, which is the
                // Ownership test's third question answered in the signature rather than in prose.
                reparentPane           : (pane, target, itemId) => this.reparentDockPane(pane, target, itemId),
                resolvePane            : itemId => this.resolveLivePane(itemId),
                resolveReturnDescriptor: (document, itemId, placement) => this.resolveDockReturnDescriptor(document, itemId, placement),
                settlePane             : pane => this.settleDockPane(pane)
            });

            // One worker lifecycle subscriber exists — `Neo.manager.Transaction`. This workspace only
            // observes its own Group: slots it reserved bind, release, or run out their lease.
            this.loadTransactionManager()
        }
        if (this.nativeWindowClosePolicy !== null && !this.enableDockTearOutLifecycle) {
            this.loadTransactionManager()
        }

        // A host that imported the manager was admitted at app registration, before this instance
        // constructed: its Group is readable now. One still awaiting its carrier learns it on bind.
        this.resolveTopologyGroup();

        // Cross-window hit testing reads manager.Window as its one geometry authority, and the
        // manager only learns what the Main realm publishes. The host's own render target publishes
        // live extents as soon as it exists — during construction for an ordinary host, or from the
        // reactive window binding for a headless one — through the same stream every admitted vessel
        // opens on connect. A moved or resized main window therefore never claims with a stale frame.
        // Only a SharedWorker app spans windows; a dock in any other app arms nothing.
        this.observeBoundWindowGeometry(this.windowId);

        this.syncDockParticipation()
    }

    /**
     * Propagates runtime changes to `headerActionsShowOnHover` onto every projected tab header toolbar.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHeaderActionsShowOnHover(value, oldValue) {
        if (oldValue !== undefined) {
            let host = this.getDockHost();

            if (host?.items?.length) {
                let shell = Reconciler.liveShell(host, this.dockShellIndex),
                    tabs  = Reconciler.collectProjectedTabs(shell);

                tabs.forEach(tab => {
                    let bar = tab.getTabBar?.();

                    if (bar) {
                        bar.showOnHover = value === true
                    }
                })
            }
        }
    }

    /**
     * The pure reducer of the holder contract: applies one semantic operation descriptor against
     * the live committed document and returns `model.Operations`' fail-closed `{document, errors}`
     * result. Never mutates {@link #dockModel} — the view-sync {@link #onDockZoneDocumentChange}
     * is the only writer, called by the committing surface on success.
     * @param {Object} descriptor The semantic operation descriptor.
     * @returns {{document: Object, errors: String[]}}
     */
    applyDockZoneOperation(descriptor) {
        return Operations.applyOperation(this.dockModel, descriptor)
    }

    /**
     * @summary Captures effective initial declarations after the complete onConstructed chain.
     * Runs before the constructed event and init/mount; first projection remains owned by
     * afterSetMounted. An invalid supplied document or declaration fails before publishing a seed.
     * @protected
     */
    onAfterConstructed() {
        let me = this, errors = [], supplied = me.dockModel !== null;

        if (supplied) Authoring.validateDocument(me.dockModel, errors);
        if (errors.length) throw new Error(`dockModel: ${errors.join('; ')}`);

        if (me.perspectives !== null || me.zones !== null || me.panes !== null || me.activePerspective !== null) {
            me.perspectiveSelection = Neo.create(PerspectiveSelection, {workspace: me})
        }
        let declaration = me.perspectiveSelection?.capture() ?? me.zones, lowered = !supplied && Authoring.isDocument(declaration);

        if (me.panes !== null || me.zones !== null || me.perspectives !== null) {
            // A lowered active declaration is the first document itself; the pane catalog still lowers alone.
            let {document, errors} = Authoring.fromZones(me.panes ?? {}, supplied || lowered ? {type: 'edge-zone'} : declaration ?? {type: 'edge-zone'});
            if (errors.length) throw new Error(errors.join('; '));

            let declarations = Neo.clone(me.panes ?? {}, true, true), ids = new Set();
            Object.entries(declarations).forEach(([key, pane]) => {
                pane.id ||= Neo.getId('dock-pane');
                if (ids.has(pane.id) || Neo.get(pane.id)) errors.push(`panes.${key}.id: already in use`);
                ids.add(pane.id)
            });
            if (errors.length) throw new Error(errors.join('; '));

            me.paneDeclarations = declarations;
            me.declaredPaneItems = document.items;
            if (!supplied) me.dockModel = lowered ? WorkspaceDocument.clone(declaration) : document
        }

        if (me.perspectiveSelection) {
            me.perspectiveSelection.initialized = true;
            me.perspectiveSelection.connect();
            PerspectiveState.publishDocument(me, me.dockModel)
        }

        super.onAfterConstructed()
    }

    /**
     * @summary Opens a closed declared pane through the ordinary addItem commit path.
     * `target` is an addTab or splitNode placement descriptor; omission creates a catalog-only
     * item. Existing records (including detached items) are refused by addItem; use normal
     * move/restore operations for those. Awaiting success includes the host commit/projection.
     * @param {String} itemId
     * @param {Object} [target]
     * @returns {Promise<{document:Object, errors:String[]}>}
     */
    async openPane(itemId, target) {
        let me = this, item = me.getPaneDeclaration(itemId) && me.declaredPaneItems[itemId];
        if (!item) return {document: me.dockModel, errors: [`unknown declared pane "${itemId}"`]};

        let   descriptor = {operation: 'addItem', itemId, item, ...(target === undefined ? {} : {target})},
              result     = me.applyDockZoneOperation(descriptor);

        if (!result.errors.length) await me.onDockZoneDocumentChange({descriptor, document: result.document, source: me});
        return result.errors.length ? result : {document: me.dockModel, errors: []}
    }

    /**
     * @summary Whether a materialized declared pane still belongs to this Workspace's catalog.
     * Rails use this ownership decision when releasing their config-created reveal panes.
     * @param {Neo.component.Base} pane
     * @param {String} itemId
     * @returns {Boolean}
     * @protected
     */
    retainDeclaredPane(pane, itemId) {
        return !!this.dockModel?.items?.[itemId] && this.getPaneDeclaration(itemId)?.id === pane?.id
    }

    /**
     * @summary Looks up an own declaration by its stable dock item key.
     * @param {String} itemId
     * @returns {Object|null}
     * @protected
     */
    getPaneDeclaration(itemId) {
        let declarations = this.paneDeclarations;
        return declarations && Object.hasOwn(declarations, itemId) ? declarations[itemId] : null
    }

    /**
     * @summary Retires declared instances no longer owned by the catalog, including parked panes.
     * The captured configs survive a close; the component manager owns live instance lookup.
     * @param {Object|null} document Null releases all declarations during Workspace teardown.
     * @protected
     */
    releaseDeclaredPanes(document) {
        Object.entries(this.paneDeclarations || {}).forEach(([itemId, config]) => {
            if (!document?.items?.[itemId]) this.settleDockPane(Neo.get(config.id))
        })
    }

    /**
     * @summary Gives a reloaded page the workspace which kept running while one of its panes was in another window.
     *
     * A host asks before it creates its workspace: `Workspace.takeRetained(me.windowId) ?? {module: Workspace}`.
     * Call it on the host's own class; a page with two workspaces of one class also passes the `reference`. The
     * instance keeps the configs of the page it came from, so a host sets those again which it derives from the window.
     * A host that does not ask starts afresh: the other window keeps its live pane until it closes.
     * @param {String} windowId The asking page's window.
     * @param {String} [reference]
     * @returns {Neo.dashboard.dock.Workspace|null} `null` on a first load, and after a page none of whose panes was out.
     */
    static takeRetained(windowId, reference) {
        return NativeVesselTransaction.takeRetained({reference, windowId, Workspace: this})
    }

    /**
     * @summary Loads the Group registry and attaches this view's platform effects.
     * @returns {Promise<Neo.manager.Transaction>}
     */
    loadTransactionManager() {
        return this.transactionManagerReady ??= import('../../manager/Transaction.mjs').then(({default: manager}) => {
            if (!this.isDestroyed) {
                this.transactionManager = manager;
                manager.on({bind: this.onTopologyGroupBinding, leaseExpired: this.onTopologyGroupLeaseExpired, scope: this});
                this.resolveTopologyGroup(manager)
            }
            return manager
        })
    }

    /**
     * @summary Learns only this view's Group membership; native lifecycle events belong to the Group.
     * @param {Object} data
     */
    onTopologyGroupBinding({groupId, windowId}) {
        if (!this.isDestroyed && windowId === this.windowId && !this.topologyGroupId) {
            this.topologyGroupId = groupId;
            this.bindNativeWindowSource()
        }
    }

    /**
     * @summary Ends this workspace when no page took it back and its last window is gone.
     * @param {Object} data The Group's lease-expiry envelope.
     */
    onTopologyGroupLeaseExpired(data) {
        NativeVesselTransaction.releaseRetained(this, data)
    }

    /**
     * @summary Supplies native effects and pane observations to the Group's single lifecycle owner.
     * @returns {void}
     */
    bindNativeWindowSource(manager=this.transactionManager ?? Neo.manager?.Transaction) {
        let me = this;
        if (!manager || !me.topologyGroupId || me.nativeWindows ||
            !me.tearOutHandlers && (!me.workspaceSet || me.nativeWindowClosePolicy === null)) return;
        me.nativeWindows = manager.getNativeLifecycle(me.topologyGroupId);
        me.nativeWindows.registerSource(me.id, {
            keyFor : itemId => me.tearOutWorkspaceKey(itemId),
            open   : me.openTearOutVessel.bind(me),
            close  : me.closeTearOutVessel.bind(me),
            context: data => ({app: Neo.apps[data.windowId], activeVessel: me.tearOutHandlers?.activeVessel}),
            prepare: async context => {
                if (!context.app || await me.admitTearOutConnection(context) === false) return false;
                await me.observeWindowGeometry(context.windowId);
                return !me.isDestroyed && !!Neo.apps[context.windowId]
            },
            bound: async context => {
                let {connection, itemId, owned} = context;
                if (owned && !me.tearOutHandlers.reparentAdopted(itemId, connection)) {
                    me.tearOutHandlers.compensateFailedAdoption(itemId, me.nativeWindows.getOwner(me.id, connection.workspaceKey));
                    throw new Error(`Workspace ${me.id}: tear-out pane "${itemId}" could not enter its admitted vessel`)
                }
                NativeVesselTransaction.watchVesselHandle(me.vesselHandles, connection);
                await me.afterTearOutWindowConnect(context)
            },
            ownerChanged  : ({itemId, entry, connection, merge}) => me.afterNativeOwnerChange(itemId, entry, connection, merge),
            unbind        : data => me.onNativeWindowRelease(data),
            bindingExpired: data => me.onNativeWindowRelease({...data, expired: true}),
            released      : async context => {
                delete me.vesselHandles[context.workspaceKey];
                let pane = await me.tearOutHandlers.onBindingReleased(context);
                me.afterTearOutWindowDisconnect({...context, pane})
            },
            expired: async context => {
                let committed = !!context.entry;

                // A vessel that never bound has no binding to release, so this is the one route on
                // which the host was never asked whether it retains the vessel. Ask the same hook
                // `unbind` routes to — with the slot the lease freed and no window, since none ever
                // bound — before handing the pane back to the return flow, which for a host that
                // moved the item into the vessel's own document would settle a live pane.
                let disposition = await me.onNativeWindowRelease({...context.data, windowId: null, expired: true});
                if (disposition === false || disposition?.retained === true) {
                    me.afterTearOutWindowDisconnect({...context, committed, expired: true, pane: null, recovered: false});
                    return
                }

                delete me.vesselHandles[context.workspaceKey];
                let pane = await me.tearOutHandlers.onBindingReleased({...context, committed});
                me.afterTearOutWindowDisconnect({...context, committed, expired: true, pane})
            }
        })
    }

    /**
     * @summary Observes committed native ownership for projection-specific work.
     * @param {String} itemId
     * @param {Object|null} entry
     * @param {Object|null} connection
     * @param {Boolean} merge
     */
    afterNativeOwnerChange(itemId, entry, connection, merge) {}

    /**
     * @summary Lets a full Workspace retain its projection owner when its native target unbinds.
     *
     * Asked on two routes: by the Group's `unbind` effect when a bound window releases, and by this
     * host's own `expired` effect when a reservation's lease ends for a vessel that never bound —
     * then with `windowId: null` and `expired: true`, since there was no window. `false` on either
     * route keeps the semantic Workspace and its live pane with the host.
     * @param {Object} data
     * @param {String} data.groupId
     * @param {String} data.workspaceKey
     * @param {String|null} data.windowId `null` when no window ever bound the slot.
     * @param {Boolean} [data.expired] `true` on the lease-end route.
     * @returns {Boolean|Object|Promise<Boolean|Object>} Retention disposition for the native lifecycle.
     */
    onNativeWindowRelease(data) {
        return NativeVesselTransaction.releaseWindow(this, data)
    }

    /**
     * @summary Builds a participant's document, landing and runtime native-window seams.
     * The runtime functions never enter a transaction input, snapshot or history row. An explicit
     * close policy enables semantic return; registration alone preserves the existing release flow.
     * Inject workspaceSet before construction so the policy can attach its Group native source.
     * @param {String} bindingKey The physical slot, which may differ from the semantic participant id.
     * @returns {Object} Seams for WorkspaceSet.register.
     */
    getDockParticipantSeams(bindingKey) {
        let me = this;
        return {
            bindingKey, componentId: me.id,
            getDocument            : () => me.dockModel,
            setDocument            : value => me.dockModel = value,
            project                : context => me.projectDockCommit(context),
            resolveReturnDescriptor: (document, itemId, placement) => me.resolveDockReturnDescriptor(document, itemId, placement),
            nativeWindow           : {
                policy       : () => me.nativeWindowClosePolicy,
                returnTarget : () => me.nativeWindowReturnTargetKey,
                windowId     : () => me.windowId,
                ownerWindowId: () => me.getNativeWindowOwnerWindowId(),
                route        : () => me.getNativeWindowRoute(),
                placements   : () => me.getNativeWindowReturnPlacements(),
                openConfig   : reservation => me.getNativeWindowOpenConfig(reservation),
                detach       : data => me.onNativeWindowDetached(data),
                returned     : receipt => me.onDockWorkspaceReturn(receipt)
            }
        }
    }

    /** @summary Resolves this render target's opener-minted native route. @returns {Object|null} */
    getNativeWindowRoute() { return Neo.manager.Window.get(this.windowId)?.nativeRoute ?? null }

    /** @summary Resolves the live opener that may embody a retained workspace. @returns {String|null} */
    getNativeWindowOwnerWindowId() { return this.windowId }

    /**
     * @summary Supplies product URL, window name and features for an explicit re-embodiment.
     * @param {Object} reservation The Group's topology identity for the same semantic slot.
     * @returns {Object|null} Null refuses native opening without discarding the document.
     */
    getNativeWindowOpenConfig(reservation) { return null }

    /** @summary Supplies serialized homes used by the receiving workspace's landing policy. @returns {Object} */
    getNativeWindowReturnPlacements() { return this.tearOutHandlers?.placements ?? {} }

    /**
     * @summary Retains the semantic projection owner while detaching its departed render target.
     * @param {Object} data The exact released binding envelope.
     */
    onNativeWindowDetached(data) {
        this.parent?.remove(this, false, true);
        this.windowId = null
    }

    /**
     * @summary Releases tear-out presentation records after a committed all-pane return.
     * @param {Object} receipt Semantic outcome with ordered itemIds and transactionId.
     */
    onDockWorkspaceReturn(receipt) {
        if (!receipt.returned) return;
        receipt.itemIds.forEach(itemId => this.tearOutHandlers?.releasePane(itemId));
        this.nativeWindows?.recordOwner(this.id, receipt.workspaceId, null)
    }

    /**
     * Hook: this workspace learned its Group. A host whose participants could not register at
     * construction — its window's binding was still awaiting the carrier — registers them here.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTopologyGroupId(value, oldValue) {}

    /**
     * Learns this workspace's Group from an accepted binding of its window, if there is one: at
     * construction, when the app imported the manager and its window bound before this instance
     * existed; when the manager this instance loads on demand has resolved; and when a headless
     * instance receives its window. A window whose binding is still awaiting the carrier learns it
     * later, through {@link #onTopologyGroupBinding}. Once learned the Group is kept — see {@link #topologyGroupId}.
     * @param {Neo.manager.Transaction} [manager=this.transactionManager ?? Neo.manager?.Transaction]
     * @returns {String|null}
     * @protected
     */
    resolveTopologyGroup(manager=this.transactionManager ?? Neo.manager?.Transaction) {
        let me = this;

        if (!me.topologyGroupId && me.windowId) {
            let groupId = manager?.findByWindow(me.windowId)?.groupId;

            groupId && (me.topologyGroupId = groupId)
        }

        me.bindNativeWindowSource();

        return me.topologyGroupId
    }

    /**
     * The workspace key a torn-out item's vessel binds under: one slot per item, prefixed so the
     * host can tell its own vessels from the other slots of its Group.
     * @param {String} itemId
     * @returns {String}
     */
    tearOutWorkspaceKey(itemId) {
        return `popup:${itemId}`
    }

    /**
     * @summary Opens the tear-out vessel, defaulting to the host's own document.
     *
     * This hook used to return `null`, so pop-out and drag tear-out were both inert for any host
     * that wrote no window code: the action rendered, the click opened nothing, and no signal said
     * why. The default reopens the host's document with the item as its one content parameter and
     * hands the reserved slot to `Main.windowOpen`, which carries it to the vessel; the owner is never
     * in the URL. A consumer that wants a dedicated vessel shell, its own routing or staged theming
     * still overrides, and the override remains authoritative.
     * @param {Object} request
     * @param {String} request.itemId
     * @param {Object} [request.proxyRect] Where the user released the drag proxy: the vessel's position.
     * @param {Object|null} [request.sourceRect] The pane's rect, measured at drag arming: the vessel's size.
     * @param {Object} request.topologyIdentity The slot the host reserved; `Main.windowOpen` writes it
     *   into the vessel's carrier, and the vessel presents it when it connects.
     * @returns {Promise<Object|null>} `{popupHeight, popupWidth, windowName}`, or `null` when no vessel opened.
     * @protected
     */
    async openTearOutVessel({itemId, proxyRect, sourceRect=null, topologyIdentity}={}) {
        let me         = this,
            {windowId} = me;

        // `useSharedWorkers` is the real capability gate: a vessel window adopts a LIVE pane from
        // this workspace's app worker, which only a shared worker can serve to a second window.
        // Without it there is no vessel to open, and the action should not have rendered — see the
        // `enableDockPopOutAction` guard rather than failing here.
        if (!Neo.config.useSharedWorkers || !itemId) {
            return null
        }

        try {
            // The vessel's size rule lives with the Group's placement, which a single-window app never loads.
            let [hostUrl, winData, {default: Placement}] = await Promise.all([
                    Neo.Main.getByPath({path: 'document.URL', windowId}),
                    Neo.Main.getWindowData({windowId}),
                    import('./window/Placement.mjs')
                ]),
                url = new URL(hostUrl);

            // The vessel boots the same document. Setting `tearout` replaces any inherited pane;
            // ownership travels in the topology carrier.
            url.searchParams.set('tearout', itemId);

            // The vessel opens at the pane's size and where the user let go. A tab drag's proxy is the
            // tab's header button, so it places the window and never sizes it.
            let {height, width} = Placement.resolveVesselSize({screen: winData?.screen, sourceRect}),
                left            = Math.round((proxyRect?.x ?? 120) + (winData?.screenLeft || 0)),
                top             = Math.round((proxyRect?.y ?? 120) + ((winData?.outerHeight - winData?.innerHeight) || 0) + (winData?.screenTop || 0)),
                windowName      = me.tearOutWindowName(itemId, topologyIdentity?.workspaceKey);

            let opened = await NativeVesselTransaction.openVessel({
                nativeCapabilities: {close: true, position: true, resize: true},
                topologyIdentity,
                url               : url.href,
                windowFeatures    : `height=${height},left=${left},top=${top},width=${width}`,
                windowId,
                windowName
            });

            if (opened === false) {
                // A blocked popup is the one failure a user can act on, so it must not be silent —
                // the whole class this seam exists to remove.
                console.warn(`Dock tear-out: the platform refused a vessel window for "${itemId}"`, me.id);
                return null
            }

            return {popupHeight: height, popupWidth: width, windowName}
        } catch (error) {
            console.warn(`Dock tear-out: opening a vessel for "${itemId}" threw`, me.id, error);
            return null
        }
    }

    /**
     * Hook: closes a tear-out vessel through the engine's shared close
     * ({@link Neo.dashboard.dock.window.NativeVesselTransaction#closeVessel}) for the vessels this
     * workspace opens by default: identity, route authority and dispatch, with no staged embodiment to
     * settle. A host that stages embodiment or keeps close receipts overrides this and calls the same
     * routine with its own descriptor. The routine loads on first use, so a single-window app never pays
     * for it. A refusal is `false`, which retains retry authority.
     * @param {Object} vessel
     * @returns {Promise<Boolean>}
     * @protected
     */
    async closeTearOutVessel(vessel) {
        // The vessel's expected name is resolved now: a close can race teardown, and `destroy()` deletes the own
        // properties a `tearOutWindowName` override may read.
        let {id, nativeWindows, windowId} = this,
            windowName                    = vessel?.itemId && this.tearOutWindowName(vessel.itemId, vessel.workspaceKey),
            windowNameFor                 = itemId => itemId === vessel?.itemId ? windowName : null;

        return NativeVesselTransaction.closeVessel({nativeWindows, ownerWindowId: windowId, sourceId: id, windowNameFor}, vessel)
    }

    /**
     * @summary The semantic window name this workspace opens a tear-out vessel under, and closes it by.
     * @param {String} itemId
     * @param {String} [workspaceKey] The vessel's Group key.
     * @returns {String}
     * @protected
     */
    tearOutWindowName(itemId, workspaceKey) {
        return `neo-dock-tearout-${itemId}${this.tearOutKeySuffix(itemId, workspaceKey)}`
    }

    /**
     * @summary The suffix a vessel's Group key was minted with beyond its item's preferred key. A vessel's
     * window name carries it, so two live vessels for one item never share a name, which `Main#windowOpen`
     * would answer by reusing the first one's window.
     * @param {String} itemId
     * @param {String} [workspaceKey]
     * @returns {String} `''` for the preferred key
     * @protected
     */
    tearOutKeySuffix(itemId, workspaceKey) {
        let preferred = this.tearOutWorkspaceKey(itemId);

        return workspaceKey?.startsWith(preferred) ? workspaceKey.slice(preferred.length) : ''
    }

    /**
     * @summary Captures exact pre-detach placement before routing through the pure holder reducer.
     * @param {Object} descriptor
     * @returns {{document:Object,errors:String[]}|null}
     * @protected
     */
    applyTearOutOperation(descriptor) {
        let me       = this,
            isDetach = descriptor?.operation === 'detachItem',
            captured = isDetach ? WorkspaceDocument.captureItemPlacement(me.dockModel, descriptor.itemId) : null,
            result;

        // Optional by CONTRACT, not defensively: the choreography exists only under
        // `enableDockTearOutLifecycle`, so a workspace that declined it records no placement — which
        // is the declinability itself, not a missing collaborator to guard against.
        captured && me.tearOutHandlers?.recordPlacement(descriptor.itemId, captured);

        result = me.applyDockZoneOperation(descriptor);

        isDetach && result?.errors?.length && me.tearOutHandlers?.forgetPlacement(descriptor.itemId);

        return result
    }

    /**
     * @summary Commits the admitted detach while preserving and adopting the live pane through
     * explicit consumer hooks.
     * @param {Object} document
     * @param {Object} operation
     * @param {Object} vessel
     * @protected
     */
    onTearOutDocumentChange(document, operation, vessel) {
        let me       = this,
            detached = operation?.operation === 'detachItem',
            itemId   = operation?.itemId;

        detached && me.tearOutHandlers.capturePane(itemId);
        me.onDockZoneDocumentChange({descriptor: operation, document, source: me});
        detached && me.tearOutHandlers.adoptPane(itemId, vessel, me.nativeWindows.getConnection(me.id, vessel?.workspaceKey))
    }

    /**
     * @summary Names the node a ROOT-EDGE drop wraps, and the component whose rect measures it.
     *
     * The two travel together on purpose: a root chip is PAINTED from the component's rect and
     * COMMITTED against the nodeId, so a boundary naming one region while measuring another
     * previews a drop it cannot perform.
     *
     * Resolved live on every call, never captured. A root-edge drop replaces `dockModel.root` with
     * the wrapping split, so a node id read once names the PREVIOUS root from the second gesture
     * onward — the same mismatch, one drop later.
     *
     * The default boundary is the whole arrangement: the document root, measured by the dock host.
     * A workspace presenting a vessel SHELL — window chrome around transferable content — overrides
     * this to name the content boundary inside that shell, so the shell is never wrapped and
     * {@link Neo.dashboard.dock.model.WorkspaceDocument#resolveStackRoot} keeps resolving.
     *
     * The node TYPE cannot make that distinction, which is why this is a declaration rather than an
     * inference: an arrangement root and a vessel shell are both `edge-zone`, and occupied side
     * slots are a layout state rather than an identity.
     * @returns {Object|null} `{component, nodeId}`, or null when nothing dockable resolves
     */
    resolveDockableRoot() {
        let me        = this,
            component = me.getDockHost(),
            nodeId    = me.dockModel?.root ?? null;

        return component && nodeId ? {component, nodeId} : null
    }

    /**
     * @summary Creates a never-shown lazy pane through its card's `loadModule`, joining any load in flight.
     * Asks {@link #resolveLivePane} first, so a consumer that owns its pane lifecycle overrides nothing here.
     * @param {String} itemId
     * @returns {Promise<Neo.component.Base>|null} The pending load; null when the pane is live or not parked.
     * @protected
     */
    materializeDockPane(itemId) {
        if (this.resolveLivePane(itemId)) return null;

        let   nodeId = WorkspaceDocument.findContainingTabsId(this.dockModel, itemId),
              body   = nodeId && this.getDockHost()?.down({dockNodeId: nodeId, dockNodeType: 'tabs'})?.getCardContainer(),
              index  = body?.items.findIndex(item => !(item instanceof Neo.core.Base) && item?.dockItemId === itemId) ?? -1;

        return index > -1 && body.layout?.loadModule ? body.layout.loadModule(body.items[index], index) : null
    }

    /**
     * @summary The live component currently rendering one dock item, or null.
     *
     * The two resolver-shaped members this folds together — the tree lookup and the stand-in
     * exclusion — never belonged to the tear-out concern: both answer "which live component IS this
     * item", which only the host can know. The choreography asks; it no longer decides.
     *
     * `projection.LayoutAdapter` stamps `dockItemId` on every projected pane it emits, so the live
     * component is a lookup away — but the same identity is stamped on more than the pane, and every
     * stand-in carrying it would reparent into a vessel and report success while the real content
     * stayed behind:
     *
     * - **the tab header button** — the adapter stamps the pane's identity onto the header it builds
     *   from the pane's own config, which is what makes keyboard identity work;
     * - **the projection placeholder** — `LayoutAdapter.createPlaceholder` mints an
     *   `ntype: 'dashboard-panel'` node carrying the same `dockItemId`, so it passes any check that
     *   only excludes the button.
     *
     * The placeholder is the dangerous one, and not as an edge case: a placeholder exists exactly
     * when a pane could not be materialized, which is the ordinary state for a host that writes no
     * {@link #resolvePane}. Tearing one out would open a vessel holding a titled blank.
     *
     * Exclusion is by CATEGORY, not one instance at a time. Every stand-in found so far is a
     * BUTTON — the tab header button and the rail tab both carry the pane's `dockItemId` so a click
     * can resolve the item without id bookkeeping — and naming them individually lost twice in one
     * night. A dock pane is never a button, so the category is safe to refuse.
     *
     * A consumer that owns its pane lifecycle overrides this one method; the override is
     * authoritative and no tear-out member has to be touched to supply it.
     * @param {String} itemId
     * @returns {Neo.component.Base|null}
     * @protected
     */
    resolveLivePane(itemId) {
        let matches = this.getDockHost()?.down({dockItemId: itemId}, false) || [];

        return matches.find(component => {
            let cls = component?.cls || [];

            return !cls.includes('neo-button')
                && !component?.ntype?.endsWith('button')
                && !cls.includes('neo-dashboard-dock-rail-tab')
                && !cls.includes('neo-dashboard-dock-placeholder')
                // The cross-window stand-in names its item so a projection can pair it, which makes it
                // findable here too; a mask returned as its own pane is the worse failure.
                && !cls.includes('neo-dashboard-dock-vessel-placeholder')
                && component?.data?.missingReference !== true
        }) || null
    }

    /**
     * @summary Reports an adoption that could not embody its pane, on the lifecycle's own channel.
     *
     * The engine opened a window, moved a pane out of the shell, failed to place it, closed the
     * window again and put the pane back — a full round trip the user sees as "pop-out does
     * nothing". That sequence must be attributable, and a throw into an event listener is not:
     * it names no item, reaches no consumer, and cannot be told from an unrelated rejection.
     *
     * Fires `dockTearOutAdoptionFailed` and warns. A consumer that wants to surface it in its own UI
     * listens; one that wants silence supplies its own handler. `reintegrated` distinguishes the
     * recoverable case (the pane came home) from the one worth alarming on (it did not).
     * @param {Object} data
     * @param {Object} data.entry The vessel record the adoption was attempting.
     * @param {String} data.itemId
     * @param {Neo.component.Base|null} data.pane The released pane, or null when none was held.
     * @param {Boolean} data.reintegrated
     * @protected
     */
    reportDockAdoptionFailure(data) {
        let me = this;

        console.warn(
            `Dock tear-out: "${data.itemId}" could not enter its admitted vessel; the vessel was retired and the pane ${data.reintegrated ? 'returned' : 'was NOT returned'}`,
            me.id
        );

        me.fire('dockTearOutAdoptionFailed', {component: me, ...data})
    }

    /**
     * @summary WHERE a returning item lands — the return POLICY, which is the host's, not the
     * choreography's.
     *
     * The engine answers with `restoreTab`, which re-mints the remembered parent/slot when the home
     * node itself is gone: the exact position back, at the cost of resurrecting a node the user
     * watched collapse. A consumer whose contract is "never resurrect a node" overrides this one
     * method and answers with an append instead — which is what both shipped consumers do, and the
     * reason each carried a whole forked return before this seam existed.
     * @param {Object} document The committed document the item is returning into.
     * @param {String} itemId
     * @param {Object|null} placement The recorded `{tabsNodeId, index, home}`, or null.
     * @returns {Object|null} A reducer descriptor, or null when no home can be found at all.
     * @protected
     */
    resolveDockReturnDescriptor(document, itemId, placement) {
        let target = placement || {
            tabsNodeId: Object.entries(document?.nodes || {}).find(([, node]) => node.type === 'tabs')?.[0]
        };

        return target.tabsNodeId ? {operation: 'restoreTab', itemId, ...target} : null
    }

    /**
     * @summary Observes a pane's semantic return, on the lifecycle's own channel.
     *
     * One method for both ends of the return: `phase` is `'before'` (the pane is about to travel,
     * app-owned preparation belongs here) or `'after'` (`returned` carries the disposition). Two
     * hooks used to exist for this and neither could see the other's half.
     * @param {Object} data
     * @param {Error} [data.error] Present when the projection rejected.
     * @param {String[]} [data.errors] Present when the reducer refused.
     * @param {String} data.itemId
     * @param {Neo.component.Base|null} data.pane
     * @param {String} data.phase `'before'` or `'after'`.
     * @param {Boolean} [data.returned] Only on `'after'`.
     * @protected
     */
    onDockPaneReturn(data) {
        this.fire('dockPaneReturn', {component: this, ...data})
    }

    /**
     * @summary Moves one live pane into a connected window without changing document truth.
     *
     * Render topology only: the pane arrives or it does not, and `false` is the honest answer the
     * choreography compensates against. A failed move restores the pane to its old parent when it
     * still has none — the engine keeps the live handle either way, so a semantic return is still
     * possible after a refused reparent.
     * @param {Neo.component.Base} pane The live pane, already resolved by the caller.
     * @param {Object} target
     * @param {String} target.windowId
     * @param {String} [itemId] The item this pane renders — for hosts that answer by identity.
     * @returns {Boolean}
     * @protected
     */
    reparentDockPane(pane, target={}, itemId) {
        let   app        = Neo.apps[target.windowId],
              oldParent  = pane?.parent,
              sourceRoot = oldParent && oldParent.parent?.getCardContainer?.() === oldParent ? oldParent.parent : oldParent;

        if (!app || !pane || pane.isDestroyed) return false;

        try {
            if (oldParent !== app.mainView) {
                oldParent?.remove(pane, false, true);
                app.mainView.add(pane);
                if (sourceRoot && !sourceRoot.isDestroyed) {
                    sourceRoot.updateDepth = -1;
                    sourceRoot.update()
                }
            }
        } catch (error) {
            try {
                !pane.isDestroyed && !pane.parent && oldParent?.add(pane)
            } catch (restoreError) {/* the engine retains the live handle for semantic return */}

            return false
        }

        return true
    }

    /**
     * @summary Loads `Neo.main.addon.WindowPosition` into one render target and opens its live
     * geometry stream into `Neo.manager.Window`.
     *
     * The addon publishes `windowPositionChange` only behind two configs it defaults off:
     * `observeMovement` (the config-owned poll — pointer travel alone cannot arm it for a titlebar
     * grabbed from outside page content) and `observeResize` (a fixed-origin resize is a geometry
     * change the poll never sees). Without both, the manager's row for that window stays the
     * connect-time snapshot and every cross-window claim hit-tests a stale frame. The engine host
     * arms both — for its own first real window binding, for each admitted vessel before ownership
     * publication — and loads the addon per window (`Neo.currentWorker.getAddon`), because each
     * window's Main realm runs its own page config: a vessel's child app need not list it, and no app
     * lists it for tear-out. A host COMPOSED from the dock pieces onto a plain container never runs
     * the binding hook and must arm the same pair itself; half of it (resize only) leaves the row
     * blind to a titlebar drag. Overridable for a realm that publishes geometry another way.
     * @param {String} windowId The render target whose Main realm publishes
     * @returns {Promise<void>} Settles once the window's stream is armed
     * @protected
     */
    async observeWindowGeometry(windowId) {
        return NativeVesselTransaction.observeWindowGeometry(windowId)
    }

    /**
     * @summary Arms geometry once for each real render-target binding this Workspace enters.
     *
     * Construction and the reactive window-id hook deliberately share this guard: a Workspace
     * created with a window must not issue two remote writes, while one created headless must issue
     * none until a container supplies its first real id. The previous realm stays armed because
     * WindowPosition's observation flags are realm-global, not Workspace-keyed leases. Only an app
     * whose App Worker is a SharedWorker spans windows, so a dock in any other app arms nothing and
     * starts no poll.
     * @param {String|null} windowId The Workspace's current render target.
     * @returns {Promise<void>|undefined} The arming, or `undefined` when headless, already armed, or
     *     outside a SharedWorker app.
     * @protected
     */
    observeBoundWindowGeometry(windowId) {
        if (!windowId || this.observedWindowGeometryId === windowId || !Neo.currentWorker.isSharedWorker) {
            return
        }

        this.observedWindowGeometryId = windowId;

        return this.observeWindowGeometry(windowId)
    }

    /**
     * Hook: optional product grant policy after engine host/flow/token admission. Fleet's zero-grant
     * consumer inherits true; rich hosts override without exporting a grant format to the engine.
     * @param {Object} context
     * @returns {Boolean|Promise<Boolean>}
     * @protected
     */
    admitTearOutConnection(context) {
        return true
    }

    /**
     * Hook: observes an admitted tear-out connection after engine ownership state is updated.
     * @param {Object} context
     * @protected
     */
    afterTearOutWindowConnect(context) {}

    /**
     * @summary Settles a live pane only when no semantic home can own it.
     *
     * The one place a dock pane is destroyed rather than returned. The choreography decides WHEN;
     * this decides what destroying means, because only the host owns component lifetime.
     * @param {Neo.component.Base|null} pane
     * @protected
     */
    settleDockPane(pane) {
        if (pane && !pane.isDestroyed) {
            pane.parent?.remove(pane, false);
            pane.destroy()
        }
    }

    /**
     * Hook: observes physical tear-out retirement after state reconciliation.
     * @param {Object} data
     * @param {String} data.itemId
     * @param {Boolean} data.committed Whether the vessel held committed ownership of the item.
     * @param {Boolean} [data.expired] `true` when a reservation's lease ended rather than a window releasing.
     * @param {Boolean} [data.recovered] `false` when the host retained the vessel at lease end, so the item
     *     stayed in the vessel's document and no pane came home; absent otherwise.
     * @param {Neo.component.Base|null} [data.pane] The pane the return flow handed back, `null` when retained.
     * @protected
     */
    afterTearOutWindowDisconnect(data) {}

    /**
     * Hook: the post-projection moment — runs after the staged transaction landed and the FLIP
     * play (when any) was dispatched, and is AWAITED by the refresh, so a host that must sequence
     * chrome behind the motion (an overflow-menu settle, a bar-animation restore, a cross-window
     * participation refresh) can do so without owning the loop. `played` is the play's
     * settled-safe promise — motion failures resolve it to `null`, motion never fails truth — or
     * `null` when no play was dispatched; awaiting it is the HOST's choice. The default does
     * nothing, so every other host keeps fire-and-forget semantics, and the motion signal's
     * `leave` stays class-owned, firing when the play settles independent of this hook.
     * @param {Object} data
     * @param {Object|null} data.document The committed document this refresh projected.
     * @param {Object} data.refreshOptions The options the scheduling commit produced.
     * @param {Object|null} data.result The reconciler's outcome; `landedInPlace` reports the path
     *     it ACTUALLY took, never the requested one.
     * @param {Promise|null} data.played Settles when the FLIP motion finishes (`null` on motion
     *     failure or without a dispatched play).
     * @returns {Promise<void>|void}
     */
    afterRefreshDockWorkspace(data) {}

    /**
     * Hook: app chrome that must sync on every re-projection (a perspective toolbar, a control
     * bar, a drag-affordance session to invalidate). Runs AFTER the FLIP snapshot of the outgoing
     * geometry and before the staged projection, so chrome mutation can never alter the captured
     * first rects. A thrown error rejects this refresh transaction loudly — and only this one.
     * The default does nothing.
     * @param {Object} document The committed document this refresh projects.
     * @param {Object} refreshOptions The options {@link #getRefreshOptions} produced for it.
     */
    beforeRefreshDockWorkspace(document, refreshOptions) {}

    /**
     * Creates the hidden stand-in the reconciler materializes a projected item through before the
     * live pane or its resolved config takes the slot. Asked only for an item inside a tabs node the
     * current shell does not render: a retained node's config is discarded whole, so its items
     * project as their `blueprint` or a placeholder config and no instance is built for them. Override
     * only to change the placeholder's shape; its header text rides {@link #getPaneHeaderText}.
     * @param {String} itemId
     * @param {Object} item The persisted item record.
     * @param {String} reference
     * @returns {Neo.component.Base}
     * @protected
     */
    createProjectionPlaceholder(itemId, item, reference) {
        return Neo.create({
            module: Component,
            header: {text: this.getPaneHeaderText(itemId, item, reference)},
            hidden: true
        })
    }

    /**
     * @summary Stamps the FLIP marker class onto a plain pane config while preserving class-level `cls`.
     * When `config.cls` is omitted (`undefined`), resolves the target class's `static config.cls` from
     * `config.module`, `config.className`, or `config.ntype` before appending the FLIP marker.
     * `cls` is accepted as a single class String or a String[] and normalized to an array either way.
     * Live component instances are returned untouched — their identity resolves through the committed
     * document, never through a class stamp.
     * @param {*} config Resolved pane config or live component instance.
     * @param {String} itemId
     * @returns {*}
     * @protected
     */
    decorateFlipMarker(config, itemId) {
        if (!config || config.constructor !== Object) {
            return config
        }

        let {cls} = config;

        if (cls === undefined) {
            let className = typeof config.className === 'string'
                    ? config.className
                    : typeof config.ntype === 'string' ? Neo.ntypeMap[config.ntype] : null,
                ctor      = typeof config.module === 'function' ? config.module : className ? Neo.ns(className, false) : null;

            cls = ctor?.config?.cls
        }

        cls = Array.isArray(cls) ? cls : cls ? [cls] : [];

        return {
            ...config,
            cls: [...new Set([...cls, `${this.flipMarkerPrefix}${encodeURIComponent(itemId)}`])]
        }
    }

    /**
     * @summary Releases this projection and its callbacks; native resources remain Group-owned.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;
        me.retireDockParticipation();
        me.perspectiveSelection?.destroy();
        me.perspectiveSelection = null;
        me.releaseDeclaredPanes(null);
        me.transactionManager?.un({bind: me.onTopologyGroupBinding, leaseExpired: me.onTopologyGroupLeaseExpired, scope: me});
        me.nativeWindows?.unregisterSource(me.id);
        // The workspace destroys the TearOut it created; a host-supplied one is released, never destroyed.
        me.enableDockTearOutLifecycle ? me.tearOutHandlers?.destroy?.() : me.tearOutHandlers?.retirePaneState?.();
        me.tearOutHandlers = null;
        me.nativeWindows = null;
        me.dockPreviewProducer?.destroy();
        me.dockPreviewProducer = null;
        me.dockHeaderActionPolicy?.destroy();
        me.projectionCycle?.retire();
        me.refreshPromise = null;
        super.destroy(...args)
    }

    /**
     * Resolves the policy config to one instance bound to this workspace; an instance passes
     * through and is bound the same way.
     * @param {Neo.dashboard.dock.projection.HeaderActionPolicy|Object|null} value
     * @returns {Neo.dashboard.dock.projection.HeaderActionPolicy}
     * @protected
     */
    beforeSetDockHeaderActionPolicy(value) {
        let policy = ClassSystemUtil.beforeSetInstance(value, HeaderActionPolicy, {workspace: this});

        policy.workspace = this;

        return policy
    }

    /**
     * A replaced policy hands its lock-presentation memory to the replacement and retires. The
     * memory is keyed by panes and tab buttons that outlive the policy, so a swap while a lock is
     * held must not lose the record of what that lock changed — the next unlock reverses along it.
     * @param {Neo.dashboard.dock.projection.HeaderActionPolicy} value
     * @param {Neo.dashboard.dock.projection.HeaderActionPolicy|null} oldValue
     * @protected
     */
    afterSetDockHeaderActionPolicy(value, oldValue) {
        if (oldValue && oldValue !== value) {
            value.inheritRestoreState(oldValue);
            oldValue.destroy()
        }
    }

    /**
     * The container the projection mounts into: the child named by {@link #dockHostReference},
     * or this workspace itself.
     * @returns {Neo.container.Base|null}
     */
    getDockHost() {
        let {dockHostReference} = this;

        return dockHostReference ? this.getReference(dockHostReference) : this
    }

    /**
     * Hook: extra options for every {@link Neo.dashboard.dock.projection.LayoutAdapter#project} call — the
     * hover-reveal opt-in, a drag-affordance layer's `onDockCrossZoneDragMove` /
     * `onDockCrossZoneDragCancel` / `onDockCrossZoneDrop` seams, tear-out or conversion policy.
     * Returned keys override the default cross-zone drop seam; they never replace the reducer and
     * view-sync callbacks, which stay bound to this instance. The default contributes nothing.
     *
     * **Host header actions** arrive here too: return `resolveDockHeaderActions: nodeId => [...]` to
     * project a host's own actions into that tabs node's header. The set is node-static and lives for
     * the node's retained lifetime — vary an action per active item by moving `hidden` on its stable
     * instance, the way the engine's close action binds its `hidden` to the published header truth
     * ({@link Neo.dashboard.dock.projection.HeaderActionPolicy#createActionBindings}), not by returning a different list. Names
     * must be unique per node, and every engine-owned name is reserved while its own opt-in is on —
     * `close` under {@link #enableDockCloseAction}, `lock` under {@link #enableDockLockAction},
     * `maximize` under {@link #enableDockMaximizeAction}, `pin` under {@link #enableDockPinAction},
     * `reload` under {@link #enableDockReloadAction}, and `pop-out` under
     * {@link #enableDockPopOutAction}. Pop-out availability is a separate state derived from
     * {@link #dockPopOutActionActive}; both violations throw at projection rather than silently
     * unaddressing an action. Their intent surfaces on the `dockHeaderAction` event — see
     * {@link #onDockHeaderAction}.
     *
     * **An override MUST spread `super.getDockProjectionOptions()`.** This method is the only
     * carrier of the tear-out opt-ins into the projection context: `enableDockTearOut` is what
     * arms `allowOverdrag` and `enableProxyToPopup` on every tab sort zone, and the four gesture
     * callbacks ride beside it. A host that returns its own object instead of extending this one drops
     * both, so dragging a tab out of the dock becomes unreachable and a dragged popup finds no target.
     * The callbacks come from the TearOut's `getProjectionCallbacks()` and dispatch through it.
     *
     * **The pop-out action is not evidence the options arrived.** `dockPopOutActionActive` derives
     * from `tearOutHandlers` on the instance rather than from the context, so the button renders,
     * the vessel opens and the pane comes home while both drag gestures are dead — the failure hides
     * behind a working sibling. `projectDockModel` therefore refuses a projection whose context
     * lacks `enableDockTearOut` while the lifecycle is on, rather than trusting a host to notice.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return this.enableDockTearOutLifecycle
            ? {enableDockTearOut: true, ...this.tearOutHandlers?.getProjectionCallbacks?.()}
            : {}
    }

    /**
     * Hook: the seams a host contributes to the participation this façade composes — a drag
     * embodiment, a hit-test policy, native-window suspend / resume / retire, commit seams. The
     * façade's own bindings (`workspace`, `windowId`, `workspaceId`, `workspaceSet`, `sortGroup`)
     * merge over them: a host adds seams, it does not unbind the workspace.
     * @returns {Object}
     */
    getDockParticipationConfig() {
        return {}
    }

    /**
     * @summary Composes, keeps, re-composes or retires {@link #participation} against the current
     * bindings — the lifecycle itself lives in {@link Neo.dashboard.dock.window.ParticipationLifecycle};
     * this façade names the seams it reads and the moments it runs.
     * @param {Object} [options]
     * @param {Boolean} [options.recompose=false] Compose a fresh instance even under unchanged
     *     bindings — a host whose seams changed (a controller it created after construction) says so
     *     here, because seam identity is not a binding the lifecycle compares.
     * @returns {Promise<Neo.dashboard.dock.window.Participation|null>}
     */
    syncDockParticipation(options) {
        return ParticipationLifecycle.syncParticipation(this, options)
    }

    /**
     * @summary Destroys an owned {@link #participation}, releases an adopted one.
     * @protected
     */
    retireDockParticipation() {
        ParticipationLifecycle.retireParticipation(this)
    }

    /**
     * The projection surface the owned collaborators contribute: every plugin exposing
     * `getDockProjectionOptions()` (the maximize plugin: its toggle and icon pair) merges into
     * the adapter context, in `plugins` order, ahead of {@link #getDockProjectionOptions} — the
     * consumer's hook overrides a collaborator key, and two collaborators may not claim the same
     * key: that collision throws at projection, naming both, rather than letting the later one win
     * in silence. A declined collaborator contributes nothing, so the adapter projects nothing for it.
     * @returns {Object}
     */
    getDockCollaboratorOptions() {
        let options = {},
            owners  = {},
            contribution, key;

        for (const plugin of this.plugins || []) {
            contribution = plugin.getDockProjectionOptions?.() || {};

            for (key in contribution) {
                if (key in options) {
                    throw new Error(`Dock projection option "${key}" is contributed by two collaborators: ${owners[key]} and ${plugin.className}`)
                }

                options[key] = contribution[key];
                owners[key]  = plugin.className
            }
        }

        return options
    }

    /**
     * @summary The single effective predicate for the pop-out action: is the engine the owner?
     *
     * Two questions must never disagree — *may a host own the name `pop-out`?* and *does the engine
     * intercept a `pop-out` intent?* Answering them from different expressions is what let the
     * adapter free the name (it gates on both configs) while the router still swallowed the host's
     * intent (it gated on the action config alone). One reader, so they cannot drift.
     *
     * `enableDockPopOutAction` alone is not sufficient: dispatch requires one effective
     * {@link #tearOutHandlers} bundle, whether base-owned or supplied by the host, AND a realm that
     * can actually produce a vessel — see {@link #canOpenTearOutVessel}. An action a consumer
     * enabled, the engine rendered, and the platform then refuses is the defect this whole seam
     * exists to remove: the user clicks and nothing happens.
     * @returns {Boolean}
     */
    get dockPopOutActionActive() {
        let me = this;

        // The capability gates the ENGINE-owned path only. A host that supplies its own
        // `tearOutHandlers` with the lifecycle off has already asserted it can open a vessel — by
        // implementing one — and `Neo.config` is not entitled to contradict it. Gating both routes
        // alike is the tempting shape and it is wrong.
        return me.enableDockPopOutAction === true
            && !!me.tearOutHandlers
            && (!me.enableDockTearOutLifecycle || me.canOpenTearOutVessel)
    }

    /**
     * @summary Whether this realm can produce a tear-out vessel at all.
     *
     * A vessel adopts a LIVE pane from this workspace's app worker, and only a shared worker can
     * serve one worker's components to a second window — so `useSharedWorkers` is the capability,
     * not a preference. The engine's own {@link #openTearOutVessel} declines without it, and an
     * enabled action that renders and then declines is exactly the silence this seam removes.
     *
     * **But the shared worker is only the ENGINE opener's requirement.** A host that supplies its
     * own `openTearOutVessel` — a native shell, a test harness, any non-worker transport — can open
     * a vessel without one, and demanding the config from it would withhold an action that works.
     *
     * So the default asks whether the engine's own opener is the one that will run. That is a
     * prototype comparison, sound here because the base already has a working implementation — so
     * it asks "is it still the base one", not "did anyone implement this". Override this getter
     * directly when the answer is neither.
     * @returns {Boolean}
     * @protected
     */
    get canOpenTearOutVessel() {
        return Neo.config.useSharedWorkers === true
            || this.openTearOutVessel !== Workspace.prototype.openTearOutVessel
    }

    /**
     * Resolves the current Dock item from live tab order, never a closure-captured model index.
     * The reconciler owns `dockItemIds`; the TabContainer owns `activeIndex`.
     * @param {Neo.tab.Container|null} tabContainer
     * @returns {String|null}
     * @protected
     */
    getActiveDockItemId(tabContainer) {
        let itemIds = tabContainer?.getTabBar()?.sortZoneConfig?.dockItemIds,
            index   = tabContainer?.activeIndex;

        return Array.isArray(itemIds) && Number.isInteger(index) ? itemIds[index] ?? null : null
    }

    /**
     * Visits every projected edge rail below the dock shell. Rails are leaves of the walk: their
     * reveal overlays host application content, never dock nodes.
     * @param {Function} callback Receives one {@link Neo.dashboard.dock.interaction.Rail}.
     * @protected
     */
    forEachDockRail(callback) {
        let visit = component => {
            if (!component || component.isDestroyed) return;

            if (component.dockNodeType === 'edge-rail') {
                callback(component);
                return
            }

            component.items?.forEach(visit)
        };

        visit(this.getDockHost()?.items?.[this.dockShellIndex])
    }

    /**
     * Ends any reveal of an auto-hidden item on the application's word, held or not
     * ({@link #revealRailItem}).
     * @param {String} itemId
     * @returns {{revealedItemId:(String|null), state:String}|null} The rail's snapshot, or `null` when no
     *     rail of this window carries the item.
     */
    dismissRailReveal(itemId) {
        return this.findDockRail(itemId)?.dismissReveal(itemId) ?? null
    }

    /**
     * The projected edge rail whose tabs carry the item.
     * @param {String} itemId
     * @returns {Neo.dashboard.dock.interaction.Rail|null}
     * @protected
     */
    findDockRail(itemId) {
        let rail = null;

        this.forEachDockRail(candidate => {
            if (!rail && (candidate.railItems || []).some(item => item.dockItemId === itemId)) {
                rail = candidate
            }
        });

        return rail
    }

    /**
     * Relays every rail's reveal change as this workspace's own `dockRailRevealChange`, with the rail's
     * data: the application that holds a reveal open hears who ended it — the person, its own release, or
     * the item leaving the rail (`cause`, `null` on a change that ends no reveal).
     * @param {Object} data `{cause, next, previous, rail, railItem}`
     * @protected
     */
    onDockRailRevealChange(data) {
        this.fire('dockRailRevealChange', data)
    }

    /**
     * Reveals an auto-hidden item over the layout on the application's word and holds it open:
     * runtime-only, no operation, focus where it was. `dockRailRevealChange` on this workspace reports
     * when `Escape` or the item's own tab ends it.
     * @param {String} itemId
     * @returns {{revealedItemId:(String|null), state:String}|null} The rail's snapshot, or `null` when no
     *     rail of this window carries the item.
     */
    revealRailItem(itemId) {
        return this.findDockRail(itemId)?.reveal(itemId) ?? null
    }

    /**
     * @summary Pops a revealed auto-hidden item out into its own window: the reveal toolbar's pop-out,
     * and the application's for an item it holds revealed ({@link #revealRailItem}). The transaction
     * lives on {@link Neo.dashboard.dock.plugin.HeaderActions#popOutRailItem}, beside the docked
     * pop-out's; a workspace that declined that plugin projects no reveal pop-out and answers `null`.
     * @param {String} itemId
     * @returns {Promise<{document:Object, errors:String[]}>|null}
     */
    popOutRailItem(itemId) {
        return this.getPlugin('dock-header-actions')?.popOutRailItem(itemId) ?? null
    }

    /**
     * Releases every rail-cached reveal pane whose item leaves auto-hidden state with the incoming
     * document — BEFORE the projection materializes that item's flow pane. The rail releases on its
     * own leave paths (pin escape, reconciled leaver); this sweep covers the ones that never pass
     * through it — a restored perspective, a transfer — which take the staged path that tears the
     * old rail down only AFTER the new shell minted the flow pane. Awaited: the releases have to
     * LAND before the projection stages a node under a released id.
     * See {@link Neo.dashboard.dock.interaction.Rail#releaseRevealPane}.
     *
     * The reveal STATE retires with the pane, exactly as on the rail's own leave paths: the state
     * machine's contract names restore and transfer as `itemCleared` transitions, and an overlay
     * whose `revealPaneItemId` still names a departed item would take `syncRevealPane`'s
     * same-id early return onto an empty slot the next time that item is revealed.
     * @param {Object|null} document The committed document this refresh projects.
     * @returns {Promise<void>}
     * @protected
     */
    async releaseStaleRevealPanes(document) {
        let pending = [];

        this.forEachDockRail(rail => {
            // A rail leave path (the pin escape, a reconciled leaver) starts its release without
            // awaiting it, and the release clears the cache below on its first tick — without the
            // lease this sweep would find nothing left to await and stage the projection into a
            // removal still in flight.
            pending.push(...Object.values(rail.revealPaneReleases || {}));

            Object.keys(rail.revealPaneCache || {}).forEach(itemId => {
                if (document?.items?.[itemId]?.autoHidden !== true) {
                    pending.push(rail.releaseRevealPane(itemId));
                    rail.revealMachine?.itemCleared(itemId)
                }
            })
        });

        await Promise.all(pending)
    }

    /**
     * @summary Projects an unseeded Workspace on first mount, or syncs a statically seeded shell.
     * A projection parked for a departed window ({@link #departedProjection}) runs on the next mount.
     *
     * A headless Workspace owns no visible tree before binding. Once mounted, an absent shell at
     * {@link #dockShellIndex} enters the ordinary committed-document refresh — the same projection
     * path every later operation uses — rather than asking each consumer constructor to seed engine
     * chrome. A consumer which already supplied a shell keeps its static boot path below.
     *
     * A consumer may mount its first projection statically — items assembled in `construct()` —
     * without ever entering {@link #refreshDockWorkspace}. That path needs no correction any more:
     * {@link #projectDockModel} publishes the header truth before the chrome it projects constructs,
     * and the projected actions and containers bind to it, so a pane-dependent action such as reload
     * shows its real state from the first paint.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise|null} The seeding or parked refresh, or `null`
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value && me.departedProjection) {
            let parked = me.departedProjection;

            me.departedProjection = null;
            return me.chainProjection(parked)
        }

        if (!value || me.refreshPromise) {
            return null
        }

        if (!me.getDockHost()?.items?.[me.dockShellIndex]) {
            me.onDockZoneDocumentChange({document: me.dockModel});
            return me.refreshPromise
        }

        return null
    }

    /**
     * @summary Opens the Workspace geometry stream when it enters a real render target.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {Promise<void>|undefined}
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        // A headless instance receiving its first window may find that window already bound.
        this.resolveTopologyGroup();

        // The registered target is keyed by the window: a rebound workspace composes a fresh one.
        this.configsApplied && this.syncDockParticipation();

        return this.observeBoundWindowGeometry(value)
    }

    /**
     * Commits user tab activation through the document reducer, independently of close-action UI.
     *
     * Reconciliation can re-emit the already-committed index; that path is a byte-identical no-op.
     * A stale/invalid projection is restored to document truth so a rejected activation changes
     * neither durable state nor the rendered selection.
     * @param {Object} data
     * @param {String} data.dockNodeId
     * @param {Neo.component.Base|null} [data.item]
     * @param {Neo.tab.Container|null} [data.tabContainer]
     * @returns {{document:Object,errors:String[]}|null}
     */
    onDockActiveIndexChange({dockNodeId, item, tabContainer}={}) {
        let me        = this,
            container = tabContainer || item?.parent?.parent || null,
            itemId    = me.getActiveDockItemId(container),
            committed = me.dockModel?.nodes?.[dockNodeId]?.activeItemId,
            descriptor, result;

        if (!me.dockModel || !itemId || committed === itemId) {
            // No commit follows (a reconciliation re-emit, or no model). The header presents
            // `itemId` either way, so that is the truth its actions bind to — one self-diffing
            // leaf, a no-op on the ordinary re-emit.
            itemId && me.stateProvider?.setData(`dock.nodes.${dockNodeId}.activeItemId`, itemId);

            return null
        }

        // A commit follows, and with it the post-reconcile header-action sync on settled chrome.
        // Reload's sync WRITES on every contract boundary (hidden/disabled flip), so running it
        // here too would put a vdom update in flight against the reconcile's own updates on the
        // same subtree — the race that intermittently dropped retained tab chrome.

        descriptor = {operation: 'setActiveItem', tabsNodeId: dockNodeId, itemId};
        result     = me.applyDockZoneOperation(descriptor);

        if (result && !result.errors?.length && result.document) {
            me.onDockZoneDocumentChange({descriptor, document: result.document, source: container})
        } else if (container) {
            let itemIds = container.getTabBar()?.sortZoneConfig?.dockItemIds || [],
                index   = itemIds.indexOf(committed);

            if (index > -1 && container.activeIndex !== index) {
                container.activeIndex = index
            }
        }

        return result
    }

    /**
     * Routes one persistent header action to the header-actions plugin, and re-emits everything
     * that plugin does not answer.
     *
     * The ENGINE SET — `close` ({@link #enableDockCloseAction}), `lock` ({@link #enableDockLockAction}),
     * `pin` ({@link #enableDockPinAction}), `reload` ({@link #enableDockReloadAction} — runtime-only:
     * delegation into the pane's own `dockReload()`, never an operation) and `pop-out`
     * ({@link #enableDockPopOutAction}, itself double-gated on {@link #enableDockTearOutLifecycle}) —
     * is executed by {@link Neo.dashboard.dock.plugin.HeaderActions}, installed under
     * {@link #enableDockHeaderActionsPlugin} and gated per action on the configs above, which stay
     * this class's contract. Every other intent — `maximize`, which the maximize plugin owns as a
     * pure presentation toggle that never reaches the reducer, host actions projected through
     * `resolveDockHeaderActions`, and the whole engine set once a consumer declined the plugin —
     * is re-emitted as a **`dockHeaderAction`** event carrying
     * `{action, dockNodeId, tabContainer}`, so a host or a collaborator receives it without
     * subclassing this class or overriding a protected method, and this method returns `null` for it.
     *
     * Routing lives here and the effect lives in one handler per action, so a further engine action is
     * a new handler plus a row below rather than another branch grown into this method.
     *
     * **`pop-out` and `pin` are the asynchronous rows.** `pop-out` because vessel admission is;
     * `pin` because its collapse sequence awaits each step's commit before reducing the next. Both
     * return the settlement as a Promise of the same `{document, errors}` envelope the synchronous
     * rows return, never a bare Boolean, and neither rejects. The projection wire discards this
     * return, so the shape is a contract for a subclass or a direct caller rather than for the
     * button — which is exactly why it must not quietly differ per action.
     * @param {Object} data
     * @param {String} data.action
     * @param {String} data.dockNodeId
     * @param {Neo.tab.Container} data.tabContainer
     * @returns {{document:Object,errors:String[]}|Promise<{document:Object,errors:String[]}>|null}
     */
    onDockHeaderAction({action, dockNodeId, tabContainer}={}) {
        // The engine's own rows live on the header-actions plugin, each gated there on this
        // class's `enableDock*Action` config; an action the plugin does not own — or every action,
        // when a consumer declined the plugin — answers `undefined` and falls through.
        let handled = this.getPlugin('dock-header-actions')?.onDockHeaderAction({action, dockNodeId, tabContainer});

        if (handled !== undefined) {
            return handled
        }

        // Not an action this class owns. Re-emit it so a host that projected its own actions
        // through `resolveDockHeaderActions` receives the intent with its tabs node identified,
        // without having to override a protected method or subclass at all. Dropping it here is
        // what made the header slot unusable for anyone but the close action.
        this.fire('dockHeaderAction', {action, dockNodeId, tabContainer});

        return null
    }

    /**
     * @summary Enters the effective host tear-out admission path for a header-action pop-out.
     *
     * Pointer tear-out already reaches host-specific exit policy through projection callbacks. The
     * header action must use the same policy rather than bypassing it through the raw handler bundle.
     * Hosts with an augmented exit seam override this method; the base delegates to its one bundle.
     * @param {Object} data
     * @returns {Promise<Boolean>}
     * @protected
     */
    async admitDockPopOut(data) {
        return this.tearOutHandlers ? this.tearOutHandlers.onDockTearOutExit(data) : false
    }

    /**
     * The read half of the dock-holder contract (`src/ai/client/DockService.mjs`): the live
     * committed document, readable before any operation has run.
     * @returns {Object|null}
     */
    getDockZoneDocument() {
        return this.dockModel
    }

    /**
     * Header text for a projected pane's placeholder and default resolution.
     * @param {String} itemId
     * @param {Object} item The persisted item record.
     * @param {String} reference
     * @returns {String}
     */
    getPaneHeaderText(itemId, item, reference) {
        return item?.title ?? reference ?? itemId
    }

    /**
     * @summary The document a window-scope perspective records: the committed one, with every pane
     * that is away in a vessel folded back into the home its return would take
     * ({@link Neo.dashboard.dock.model.Operations#foldPlacements}, under this host's return policy).
     * Nothing is committed, and the recorded homes stay with the tear-out owner.
     * @returns {Object|null}
     */
    getPerspectiveDocument() {
        return Operations.foldPlacements(this.dockModel, this.tearOutHandlers?.placements, this.resolveDockReturnDescriptor.bind(this))
    }

    /**
     * Hook: item ids whose live panes the consumer holds OUTSIDE the current projection and that
     * the reconciler must park rather than retire — for example a click-detached pane. Engine-owned
     * tear-out handles are merged separately and never depend on an app override. The default
     * preserves declared catalog members, including auto-hidden panes.
     * @returns {Iterable<String>}
     */
    getPreservedItemIds() {
        return Object.keys(this.paneDeclarations || {}).filter(itemId => this.dockModel?.items?.[itemId])
    }

    /**
     * Hook: extra options for the reconciler's staged transaction. Exactly three keys are
     * SANCTIONED and consumed — `onProjectionStaged` (a tab-bar animation-suppression seam),
     * `waitForOverflowProjection` (an overflow-readiness wait), and `retainTopology` (a
     * host-forced stable-topology admission, winning over the commit's own value when present).
     * Every other returned key is DISCARDED: the projection identity — `host`, `nextConfig`,
     * `placeholders`, the merged `preserveItemIds`, `resolveItem`, `prepareItem`, `shellIndex`, `geometryOnly` —
     * is class-owned and mechanically unreachable from this hook. The default contributes
     * nothing.
     * @param {Object|null} document The committed document this refresh projects.
     * @param {Object} refreshOptions The options {@link #getRefreshOptions} produced for it.
     * @returns {Object}
     */
    getReconcileOptions(document, refreshOptions) {
        return {}
    }

    /**
     * @summary Selects reconciliation fast paths from scalar or Group operation change classes.
     * Nonempty homogeneous batches admit a fast path; others use full reconciliation.
     * The reconciler still validates structure and reports the actual path as `landedInPlace`.
     * Overrides may add `preserveItemIds`, merged with {@link #getPreservedItemIds}.
     * @param {Object|null} descriptor A semantic operation or a Group descriptor with `operations`.
     * @param {Object|null} source The committing surface, when it identifies itself.
     * @returns {Object}
     */
    getRefreshOptions(descriptor, source) {
        let   operations = Object.hasOwn(descriptor ?? {}, 'operations') ? descriptor.operations : [descriptor],
              classes    = new Set(Array.isArray(operations)
                  ? operations.map(value => Operations.changeClassFor(value?.operation)) : []);

        let changeClass = classes.size === 1 ? classes.values().next().value : null;

        if (changeClass === 'geometry') return {geometryOnly: true};

        return changeClass === 'activation' || changeClass === 'itemFlags' ? {retainTopology: true} : {}
    }

    /**
     * Returns the one-use projection correlation only when the committed descriptor creates a
     * globally absent header. `model.Operations` downgrades `addTab` to `moveItem` whenever the item
     * already lives in any tabs node; those identity-preserving relocations use FLIP alone. A
     * same-node reorder, malformed descriptor, restore, and initial path fail closed to an instant
     * projection.
     *
     * The returned object is deliberately normalized instead of retaining caller or runtime
     * fields, and is carried only by the scheduled projection closure — it never enters
     * {@link #dockModel}, a saved perspective, or persistence.
     * @param {Object} document The post-commit dock-zone document.
     * @param {Object|null} descriptor The semantic operation that produced `document`.
     * @returns {Object|null}
     * @protected
     */
    getTabInsertProjectionDescriptor(document, descriptor) {
        let {itemId, operation, tabsNodeId} = descriptor || {},
            oldItems                        = this.dockModel?.nodes?.[tabsNodeId]?.items,
            newItems                        = document?.nodes?.[tabsNodeId]?.items;

        return operation === 'addTab'
            && typeof itemId === 'string'
            && typeof tabsNodeId === 'string'
            && Array.isArray(oldItems)
            && Array.isArray(newItems)
            && !WorkspaceDocument.findContainingTabsId(this.dockModel, itemId)
            && !oldItems.includes(itemId)
            && newItems.includes(itemId)
                ? {itemId, operation: 'addTab', tabsNodeId}
                : null
    }

    /**
     * The default in-window cross-zone drop seam: a dock tab header released outside its own
     * toolbar reports its release point here (via {@link Neo.dashboard.dock.interaction.TabSortZone}). The
     * producer resolves the placement kind from the pointer and every other tabs zone's rect — a
     * tabs node's parent-split orientation lets it choose `split-*` over an edge band —
     * `previewToOperation` maps that `dockPreview.v1` to the semantic operation, and exactly one
     * commit follows. A same-zone drop is a no-op (the within-toolbar reorder already committed);
     * a pointer over no zone commits nothing.
     * @param {Object} data
     * @param {Number} data.clientX
     * @param {Number} data.clientY
     * @param {String} data.itemId       The dock item id being dragged.
     * @param {String} data.sourceNodeId The tabs node the drag started in.
     */
    async onDockCrossZoneDrop({clientX, clientY, itemId, sourceNodeId}) {
        let me    = this,
            host  = me.getDockHost(),
            nodes = me.dockModel?.nodes || {},
            zones = Object.keys(nodes)
                .filter(nodeId => nodes[nodeId].type === 'tabs' && nodeId !== sourceNodeId)
                .map(nodeId => ({nodeId, container: host?.down({dockNodeId: nodeId})}))
                .filter(zone => zone.container);

        if (!zones.length) {
            return
        }

        let rects = await me.getDomRect(zones.map(zone => zone.container.id));

        if (me.isDestroyed) {
            return
        }

        let producerZones = zones
                .map((zone, index) => ({
                    nodeId     : zone.nodeId,
                    rect       : rects[index],
                    orientation: Object.values(nodes).find(node => node.type === 'split' && node.children?.includes(zone.nodeId))?.orientation ?? null
                }))
                .filter(zone => zone.rect),
            preview    = me.dockPreviewProducer?.produce({pointer: {x: clientX, y: clientY}, zones: producerZones, itemId, sourceNodeId}),
            descriptor = preview && PreviewContract.previewToOperation(preview);

        if (descriptor) {
            let result = me.applyDockZoneOperation(descriptor);

            if (result && !result.errors?.length && result.document) {
                me.onDockZoneDocumentChange({descriptor, document: result.document, source: me})
            }
        }
    }

    /**
     * @summary The view-sync half of the holder contract, called by committing surfaces on success
     * (a splitter, a rail, the cross-zone drop, the Neural Link dock service): stores the committed
     * document and schedules the re-projection.
     *
     * Deferred one tick: commits fire synchronously from inside the committing surface's handler
     * (e.g. a splitter's `onDragEnd`), and reconciliation retires that surface with its old shell —
     * refreshing mid-handler would be a use-after-destroy on the rest of the handler. Every
     * projection is an atomic ownership transaction across the old shell, the staged shell, and
     * their closest common parent; scheduling off the SETTLED tail of {@link #refreshPromise}
     * preserves that atomicity across rapid commits AND keeps one failed transaction from
     * suppressing every later one: each commit's {@link #refreshPromise} snapshot carries that
     * refresh's own outcome, so a rejection is the awaiting caller's to observe and the next
     * commit still projects. The one-use `addTab` correlation and the refresh options are captured
     * in THIS closure, so they are consumed by exactly one projection.
     * @param {Object}      [data={}]
     * @param {Object|null} [data.descriptor=null] The semantic operation that produced `document`.
     * @param {Object|null} [data.document=null]   The committed dock-zone document; `null` clears the workspace
     *     toward the empty projection.
     * @param {Object|null} [data.source=null]     The committing surface, when it identifies itself.
     * @returns {Promise} The scheduled projection's outcome.
     */
    onDockZoneDocumentChange({descriptor=null, document=null, source=null}={}) {
        let me  = this,
            set = me.workspaceSet;

        if (set && me.topologyGroupId && document !== me.dockModel) {
            let workspaceKey = me.workspaceKey ?? set.ids()
                .find(key => Neo.manager.Transaction.getParticipant(me.topologyGroupId, key)?.componentId === me.id);

            if (!workspaceKey) return Promise.reject(new Error('dock participant not registered'));

            let pending = descriptor?.operation
                ? set.commit(workspaceKey, [descriptor], {provenance: {origin: 'human'}})
                : set.write({[workspaceKey]: document}, {cause: 'dock', provenance: {origin: 'human'}});

            pending.catch(error => Neo.logError(error));
            return pending
        }

        let projection = me.projectDockZoneDocument(document, descriptor, source, {previousDocument: me.dockModel});

        me.dockModel = document;
        return projection
    }

    /**
     * @summary Projects a Group participant's adopted document with its captured operation context.
     * Presentation collaborators can distinguish ordered operations against their before-state;
     * the context is runtime-only and does not enter the document or reconciliation options.
     * It runs when this participant's refresh chain reaches it; once the adapter's `isCurrent` reports
     * that a newer commit adopted the next document, it stands down rather than take back panes that
     * commit gave a sibling.
     * @param {Object} context The Group participant's projection context.
     * @returns {Promise} This projection's outcome.
     */
    projectDockCommit(context) {
        let project = () => this.projectDockZoneDocument(context.snapshot.participants[context.workspaceKey], context.descriptor, this, {
            isCurrent         : context.isCurrent,
            perspectiveContext: context,
            preserveItemIds   : context.preserveItemIds,
            previousDocument  : context.captured.value,
            workspaceKey      : context.workspaceKey
        });
        return context.replayRow ? NativeVesselTransaction.replayWorkspaceReturn(this.workspaceSet,
            context.workspaceKey, context, project) : project()
    }

    /**
     * @summary Projects an adopted document without admitting another semantic write.
     * @param {Object|null} document The committed document to present.
     * @param {Object|null} [descriptor=null] The operation associated with the committed document.
     * @param {Object|null} [source=null] The originating interaction surface.
     * @param {Object} [projectionOptions={}] Pane-preservation policy plus optional `previousDocument`
     *     and `workspaceKey` for the collaborator event; those two fields never reach reconciliation.
     *     An `isCurrent` predicate passes through to {@link #refreshDockWorkspace}.
     * @returns {Promise} This projection's outcome; later projections survive its failure.
     * @protected
     */
    projectDockZoneDocument(document, descriptor=null, source=null, projectionOptions={}) {
        let me = this,
            {previousDocument=me.dockModel, workspaceKey, perspectiveContext, ...viewOptions} = projectionOptions,
            commitOptions, preserved, tabInsertDescriptor, refreshOptions, tail;

        // Presentation owners release transient state before the outgoing shell is reconciled.
        me.fire('beforeDockZoneDocumentChange', {descriptor, document, previousDocument, workspaceKey});

        tabInsertDescriptor = me.getTabInsertProjectionDescriptor(document, descriptor);
        commitOptions       = me.getRefreshOptions(descriptor, source);
        preserved           = [...new Set([...commitOptions.preserveItemIds ?? [], ...viewOptions.preserveItemIds ?? []])];
        refreshOptions      = {...commitOptions, ...viewOptions};

        // `preserveItemIds` is the one option these two sides ADD to rather than choose between.
        // The commit's ids are panes it parked; the caller's are panes owned by sibling documents in
        // the same committed snapshot. Both name panes that must outlive this projection, so a
        // plain spread — where the caller's list silently replaces the commit's — reads as a policy
        // choice and behaves as a teardown of whichever panes lost. Absent rather than empty, so the
        // shape matches what `getRefreshOptions` emits.
        preserved.length > 0 ? refreshOptions.preserveItemIds = preserved : delete refreshOptions.preserveItemIds;

        tail                = me.refreshPromise?.catch(() => {}) || Promise.resolve();

        // The cycle's own record (see {@link #projectionCycle}), handed to the refresh beside the options
        // rather than inside them: the options are a consumer-visible contract, the cycle is not.
        let cycle = me.projectionCycle = ProjectionCycle.replace(me.projectionCycle, me.refreshPromise);

        // Header truth is written at the commit boundary: every leaf self-diffs, so the bindings
        // whose inputs this commit changed re-evaluate now — a lock reaches its header, its pane and
        // a revealed rail pane here, as it always did — and nothing else moves. Optional because a
        // test may drive this hook with a hand-built `this`.
        me.perspectiveSelection?.project(perspectiveContext ?? {descriptor});
        PerspectiveState.publishDocument(me, document);
        me.dockHeaderActionPolicy?.publishDocument(document);

        // Recorded before the refresh is chained, so a repair the cycle in flight schedules sees this
        // commit as the newer one and stands down — a `null` document, the clear, included.
        me.scheduledProjection = {document};

        // Every refresh this commit replaces is superseded, the one in flight or one still queued: its overflow
        // recaptures stop waiting on their reads, so this projection never queues behind a read that may not answer.
        me.projectionAbort?.abort();

        let projectionAbort = me.projectionAbort = new AbortController();

        return me.refreshPromise = cycle.run(tail, me, () => me.refreshDockWorkspace(tabInsertDescriptor, document, refreshOptions, cycle, projectionAbort))
    }

    /**
     * Projects a committed document into the dock shell config, threading the instance-bound
     * reducer and view-sync onto every projected affordance, the consumer's resolvers, and the
     * hook-provided options. {@link #dockProjectionConfig} is merged onto the result.
     *
     * This Workspace's component id is always the ordinary tab-sort boundary, so a sort-first
     * gesture can leave its source toolbar and reach sibling dock zones without enabling tear-out.
     * An explicit `dockTearOutBoundaryContainerId` supplied by {@link #getDockProjectionOptions}
     * keeps higher precedence inside the adapter.
     *
     * A `null` document projects the EMPTY shell — the model contract's recoverable fallback
     * (`dockModel === null` → empty projection) — still carrying the `neo-dashboard`
     * default-carrier class, so the token floor reaches an empty workspace.
     * @param {Object|null} [tabInsertDescriptor=null] One-use normalized `addTab` correlation.
     * @param {Function|null} [itemResolver=null] Item resolver for a staged projection (the
     *     reconciler's placeholder factory); `null` resolves through {@link #resolvePane}.
     * @param {Object|null} [document=this.dockModel] Committed document snapshot to project.
     * @returns {Object}
     */
    projectDockModel(tabInsertDescriptor=null, itemResolver=null, document=this.dockModel) {
        let me = this,
            config, options;

        if (!document) {
            config = {ntype: 'container', cls: ['neo-dashboard'], items: []}
        } else {
            // The header truth this projection's chrome binds to is published first, so a header
            // created from the config reads committed state on its bindings' first run. After a
            // commit this is a no-op; for a shell a consumer projects statically it is the publish.
            me.dockHeaderActionPolicy?.publishDocument(document);

            options = me.getDockProjectionOptions();

            // A host override that returns its own object without spreading `super` drops the
            // tear-out opt-ins, and nothing downstream can tell. The projection succeeds, the dock
            // renders, and the pop-out ACTION still appears — `dockPopOutActionActive` reads
            // `tearOutHandlers` on the INSTANCE, not this context — so two gestures die behind a
            // working button: dragging a tab out becomes unreachable (without `allowOverdrag` the
            // proxy stays clamped to its strip, so the boundary exit can never fire) and a dragged
            // popup finds no target (without a `sortGroup` the zone never registers with the
            // coordinator). Measured on a consumer whose multi-window dock looked finished.
            //
            // Refusing here is the discipline the reserved-name violations already apply: a host
            // that meant to enable tear-out learns at once, and one that meant to disable it turns
            // the lifecycle off rather than silently dropping what the lifecycle promised. The
            // action rendering is not evidence the options arrived.
            //
            // The check compares against the WHOLE bundle, not against `enableDockTearOut` alone.
            // The flag is one of five keys `super` contributes — the rest are the four tear-out gesture
            // callbacks `LayoutAdapter.project` reads — so testing the flag would make it a proxy for
            // the bundle, and a host that writes the flag by hand (which `apps/workstation` does)
            // would pass with none of the handlers present. That is this same failure one key
            // deeper, and asking what `super` would have contributed keeps the check true as the
            // bundle grows. It also lets the error name what was dropped.
            if (me.enableDockTearOutLifecycle) {
                let   base = Workspace.prototype.getDockProjectionOptions.call(me),
                      lost = Object.keys(base).filter(key => !(key in options));

                if (lost.length) {
                    throw new Error(`Workspace ${me.id}: getDockProjectionOptions() dropped ${lost.join(', ')} while enableDockTearOutLifecycle is on — an override must spread super.getDockProjectionOptions()`)
                }

                // Only a published crossWindowSortGroup registers the zones and composes the
                // cross-window participation, so without one a torn-out window can never return.
                // Warned once per class, not thrown, so a host can upgrade before publishing one.
                if (!options.crossWindowSortGroup && !unreachableReturnWarned.has(me.className)) {
                    unreachableReturnWarned.add(me.className);
                    console.warn(`${me.className}: enableDockTearOutLifecycle is on, but getDockProjectionOptions() publishes no crossWindowSortGroup, so a window torn out of it can never be dragged back`)
                }
            }

            config = LayoutAdapter.project(document, {
                onDockCrossZoneDrop: me.onDockCrossZoneDrop.bind(me),
                // Owned collaborators contribute their projected surface (the maximize plugin: its
                // toggle and icons) before the consumer's hook and this class's own options.
                ...me.getDockCollaboratorOptions(),
                ...options,
                // The Workspace component is the DOM-root authority for ordinary cross-zone tab
                // motion. An explicit dockTearOutBoundaryContainerId from the hook still wins in
                // LayoutAdapter; direct adapter consumers must supply this field themselves.
                dockWorkspaceBoundaryContainerId: me.id,
                onDockActiveIndexChange         : me.onDockActiveIndexChange.bind(me),
                // Bound unconditionally: a host can project its OWN header actions without enabling
                // the close action, and wiring the seam inside that opt-in left those intents with
                // nowhere to arrive.
                onDockHeaderAction      : me.onDockHeaderAction.bind(me),
                enableDockCloseAction   : me.enableDockCloseAction,
                headerActionsShowOnHover: options.headerActionsShowOnHover ?? me.headerActionsShowOnHover,
                ...(me.enableDockLockAction && {
                    dockLockIconCls     : me.dockLockIconCls,
                    dockUnlockIconCls   : me.dockUnlockIconCls,
                    enableDockLockAction: true
                }),
                enableDockPinAction      : me.enableDockPinAction,
                enableDockPopOutAction   : me.enableDockPopOutAction,
                enableDockReloadAction   : me.enableDockReloadAction,
                dockActionTooltips       : me.dockActionTooltips,
                dockPopOutActionAvailable: me.dockPopOutActionActive,
                dockPopOutIconCls        : me.dockPopOutIconCls,
                applyDockZoneOperation   : me.applyDockZoneOperation.bind(me),
                onDockRailPopOut         : ({itemId}) => me.popOutRailItem(itemId),
                onDockRailRevealChange   : me.onDockRailRevealChange.bind(me),
                onDockZoneDocumentChange : me.onDockZoneDocumentChange.bind(me),
                // A resolved pane's contract is header truth too: the policy publishes what it can
                // serve as it is resolved, and the reload action's binding reads it.
                resolveComponentRef      : itemResolver || ((reference, item, itemId) => me.publishPaneContract(itemId, me.resolveProjectedPane(itemId, item))),
                resolveRevealComponentRef: (reference, item, itemId) => me.decorateFlipMarker(me.resolveRevealPane(itemId, item), itemId),
                ...(me.paneDeclarations && {retainRevealPane: me.retainDeclaredPane.bind(me)}),
                // Header state is data the projected chrome binds to, resolved against this
                // workspace's provider through the tree: the engine actions carry the policy's
                // formatters, a tabs node's container binds its locked items, a rail its revealed one.
                dockHeaderActionBindings: nodeId => me.dockHeaderActionPolicy?.createActionBindings(nodeId),
                dockNodeLockBinding     : nodeId => me.dockHeaderActionPolicy?.createNodeLockBinding(nodeId),
                dockRailLockBinding     : railId => me.dockHeaderActionPolicy?.createRailLockBinding(railId),
                dockRailPopOutBinding   : me.getPlugin?.('dock-header-actions') && (railId => me.dockHeaderActionPolicy?.createRailPopOutBinding(railId)),
                dockWorkspaceId         : me.id,
                syncDockLockPane        : (pane, itemId) => me.dockHeaderActionPolicy?.syncLockItemPresentation({
                    locked: me.getStateProvider?.()?.getData(`dock.items.${itemId}.locked`) === true,
                    pane
                }),
                tabInsertDescriptor
            })
        }

        return me.dockProjectionConfig ? {...config, ...me.dockProjectionConfig} : config
    }

    /**
     * @summary Re-projects a committed document through the identity-preserving reconciler.
     * The outgoing
     * geometry is FLIP-snapshotted FIRST, then the consumer's chrome hook runs (so chrome mutation
     * can never alter the captured first rects), the staged shell is projected with hidden
     * placeholders, the reconciler hands every surviving pane and tab button into it, and the FLIP
     * play brackets the motion signal. Any motion failure lands the new layout instantly — the
     * try/catch guards motion, never truth.
     *
     * A `null` document reconciles toward the EMPTY projection: every pane retires, the shell
     * survives. A configured {@link #dockHostReference} that resolves to no live host throws —
     * the committed document is not rendered, and that must fail loudly, never settle silently.
     * Before the first mount, the host's own {@link Neo.component.Base#promiseUpdate} is the
     * ordering boundary: it settles when the initial tree mounts (or rejects on destruction), so
     * the reconciler can never insert a staging shell into the tree that `initVnode()` is serializing.
     * The reconciler's outcome is captured and its `landedInPlace` — the path it ACTUALLY took,
     * never the requested one — rides the FLIP play as `geometryOnly`; after the play is
     * dispatched, {@link #afterRefreshDockWorkspace} is awaited with the outcome and the play's
     * settled-safe promise.
     * @param {Object|null} [tabInsertDescriptor=null] One-use normalized `addTab` correlation
     *     captured by the commit that scheduled this refresh.
     * @param {Object|null} [document=this.dockModel] Committed document snapshot owned by this
     *     refresh.
     * @param {Object} [refreshOptions={}]
     * @param {Boolean} [refreshOptions.geometryOnly=false] Admit the reconciler's strict in-place
     *     geometry path.
     * @param {Function} [refreshOptions.isCurrent] A Group projection's check, passed through
     *     {@link #projectDockCommit}; a `false` stops the refresh wherever a destroyed workspace would stop.
     * @param {String[]} [refreshOptions.preserveItemIds] Per-commit owner-held ids, merged with
     *     the standing {@link #getPreservedItemIds} set.
     * @param {Boolean} [refreshOptions.retainTopology=false] Admit in-place item reconciliation on
     *     a proven-identical structural shell.
     * @param {Neo.dashboard.dock.projection.Cycle|null} [cycle=null] The scheduling commit's record of
     *     this one cycle, kept out of the options the hooks receive: the refresh stamps its receipt and
     *     settles its adoption once the reconcile has landed.
     * @param {AbortController|null} [abort=null] The supersession this refresh answers to, taken where it was queued,
     *     so a commit queued behind it has aborted it before it starts. A call outside the queue takes the current one.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshDockWorkspace(tabInsertDescriptor=null, document=this.dockModel, refreshOptions={}, cycle=null, abort=null) {
        let
            me                 = this,
            host               = me.getDockHost(),
            flip               = Neo.main?.addon?.DockFlip,
            placeholders       = new Map(),
            {flipMarkerPrefix} = me,
            {geometryOnly=false, retainTopology=false} = refreshOptions,
            projectionAbort    = abort || me.getProjectionAbort(),
            superseded         = () => refreshOptions.isCurrent?.() === false;

        if (!host) {
            throw new Error(`Workspace ${me.id}: dockHostReference "${me.dockHostReference}" resolved to no live dock host — the committed document is not rendered`)
        }

        // A departed window or an unmounted headless host renders nothing a projection could land in;
        // parking the newest snapshot lets the next mount project once without stranding promiseUpdate().
        if (Neo.currentWorker?.isWindowDeparted?.(host.windowId) || (!host.mounted && !host.windowId && !host.parent && (!Neo.config.unitTestMode || Neo.config.allowVdomUpdatesInTests))) {
            me.departedProjection = {document, refreshOptions, tabInsertDescriptor};
            return
        }

        if (!host.mounted) {
            try {
                await host.promiseUpdate();
                cycle?.stamp('hostMounted')
            } catch (error) {
                if (error === Neo.isDestroyed || me.isDestroyed || host.isDestroyed) {
                    return
                }

                throw error
            }
        }

        if (me.isDestroyed || host.isDestroyed || superseded()) {
            return
        }

        try {
            // windowId routes the call to the host's OWN main thread: without it, SharedWorker
            // port resolution falls back to the first connected window — the wrong realm the
            // moment a second window exists.
            await flip?.captureFirst({hostId: host.id, markerPrefix: flipMarkerPrefix, windowId: host.windowId})
        } catch (error) {/* instant landing */}

        cycle?.stamp('captured');

        if (me.isDestroyed || superseded()) {
            return
        }

        me.beforeRefreshDockWorkspace(document, refreshOptions);

        await me.releaseStaleRevealPanes(document);
        cycle?.stamp('released');

        if (me.isDestroyed || superseded()) {
            return
        }

        // The reconciler discards a retained tabs node's config whole, so a stand-in for one of its
        // items never enters a parent; only an item inside a NEW tabs node needs one, for button pairing.
        let
            currentShell       = host.items?.[me.dockShellIndex],
            retainedTabNodeIds = new Set(currentShell ? Reconciler.collectProjectedTabs(currentShell).keys() : []),
            nextConfig         = me.projectDockModel(tabInsertDescriptor, (reference, item, itemId, nodeId) => {
                if (retainedTabNodeIds.has(nodeId)) {
                    return null
                }

                let placeholder = me.createProjectionPlaceholder(itemId, item, reference);

                placeholders.set(itemId, placeholder);

                return placeholder
            }, document);

        // The hook extends the reconciler's SEAMS, never its identity: only the three sanctioned
        // keys are read off its result — a hostile or accidental override cannot displace the
        // class-owned projection identity below.
        let {onProjectionStaged, retainTopology: forcedRetainTopology, waitForOverflowProjection} =
            me.getReconcileOptions(document, refreshOptions) || {};

        let projection = {
            cycle,
            geometryOnly,
            host,
            nextConfig,
            onProjectionStaged,
            placeholders,
            preserveItemIds: [...new Set([
                ...me.getPreservedItemIds(),
                ...(me.enableDockTearOutLifecycle ? (me.tearOutHandlers?.heldPaneIds?.() || []) : []),
                ...(refreshOptions.preserveItemIds || [])
            ])],
            prepareItem: (pane, itemId, context) => LayoutAdapter.decorateProjectedItem(
                pane, itemId, document.items[itemId], {...context, tabInsertDescriptor}
            ),
            resolveItem: itemId => me.publishPaneContract(
                itemId, me.resolveProjectedPane(itemId, document.items[itemId])
            ),
            retainTopology: forcedRetainTopology ?? retainTopology,
            shellIndex    : me.dockShellIndex,
            signal        : projectionAbort.signal,
            waitForOverflowProjection
        };

        // `try`/`await` rather than a `.catch()` on the call: the reconciler is the seam consumers and
        // specs substitute, and a double is free to return a plain result rather than a promise.
        // Chaining `.catch()` onto the return would make this method require a thenable that the
        // contract never promised — a pre-existing spec double proved it by throwing here.
        let result;

        try {
            result = await Reconciler.reconcileProjection(projection)
        } catch (error) {
            result = me.onDockProjectionFailed(error, document, tabInsertDescriptor, refreshOptions)
        }

        cycle?.stamp('reconciled');

        // The failure path owns the remainder of this cycle. Running the maximize sync and the FLIP
        // over a shell the committed document does not describe would animate the recovery itself,
        // and `afterRefreshDockWorkspace` consumers read `result` as a completed projection.
        if (result === null) return;

        // A newer committed document is queued behind this one. Its refresh releases panes and runs the
        // presentation against the catalog that is current then, so this obsolete catalog cannot retire a
        // pane the newer document restarts. The landed document still adopts: it is in the host.
        if (projectionAbort.signal.aborted || superseded()) {
            cycle?.adopt(result);
            return
        }

        me.releaseDeclaredPanes(document);

        // The document is in the host: adoption, for the consumers that wait on nothing further.
        cycle?.adopt(result);

        // Awaited on purpose, in plugins order: refreshPromise is the settled-surface contract, and
        // a collaborator presentation that re-applies after it settles is a surface nobody can
        // await. A collaborator that rejects is reported and skipped — presentation never fails a
        // refresh, and the next collaborator still runs.
        for (const plugin of me.plugins || []) {
            try {
                await plugin.syncDockProjection?.()
            } catch (error) {
                console.warn(`Dock collaborator ${plugin.className} failed to sync its projection`, me.id, error);
                me.fire('dockCollaboratorSyncFailed', {component: me, error, plugin})
            }
        }

        // FLIP phase 2: fire-and-forget by default — the addon self-waits for the swap, inverts and
        // plays; the counted motion signal brackets the awaited animation window. Gate on the
        // CAPABILITY, not on the addon's presence: a partial addon (a test double, a degraded main
        // thread) must land the layout instantly rather than throw after the document already
        // committed. `geometryOnly` rides the reconciler's ACTUAL path, never the requested one.
        let played = null;

        if (typeof flip?.play === 'function' && !me.isDestroyed) {
            let rawPlayed;

            MotionSignal.enter(me);

            try {
                rawPlayed = flip.play({geometryOnly: result?.landedInPlace === true, hostId: host.id, markerPrefix: flipMarkerPrefix, windowId: host.windowId})
            } catch (error) {
                rawPlayed = Promise.reject(error)
            }

            played = Promise.resolve(rawPlayed).catch(() => null);
            played.finally(() => {MotionSignal.leave(me); cycle?.stamp('flipPlayed')})
        }

        if (!me.isDestroyed) {
            await me.afterRefreshDockWorkspace({document, refreshOptions, result, played});

            // A binding the host supplied after construction (its workspace set, its published identity)
            // reaches the participation here; unchanged bindings keep the registered instance.
            me.isDestroyed || me.syncDockParticipation()
        }

        cycle?.stamp('settledAt')
    }

    /**
     * @summary Surfaces a failed dock projection and spends ONE clean re-projection repairing it.
     *
     * A projection phase that rejects has already settled the host back to a single visible shell
     * ({@link Neo.dashboard.dock.projection.Reconciler#settleFailedProjection}), so what is left is
     * a shell whose CONTENT may lag the committed document. The document itself is untouched by a
     * failed projection and a rejected vdom flight adopts no vnode, so re-projecting from that same
     * document is the repair — this is the caller-side half of the reject-then-re-diff contract that
     * `VdomLifecycle#executeVdomUpdate` provides.
     *
     * Observability is the other half of the fix. Before this, the rejection escaped as an unhandled
     * rejection: `onDockZoneDocumentChange` attaches its `.catch` to the PREVIOUS refresh, never the
     * one it is starting, so nothing on the live path ever saw the failure.
     *
     * **Exactly one retry, in line.** A deterministic failure must not hot-loop, so the re-projection
     * carries `isDockProjectionRetry` and a second failure surfaces without scheduling a third
     * attempt. The repair joins the settled tail of {@link #refreshPromise} as every commit does: a
     * commit that landed while this cycle was in flight is queued there ahead of it, and a repair
     * that replaced the tail instead ran beside that commit's projection — two reconciles over one
     * host — once the projection suspended on a VDom-worker round-trip. It stands down when
     * {@link #scheduledProjection} has moved on, to another document or to the clear, since that
     * newer commit's projection is the repair and the failed snapshot must not re-project over it.
     * Chaining awaits nothing from inside this cycle; the tail resolves when this cycle returns.
     * @param {Error} error The failure, marked `isDockProjectionFailure` with a `projectionRecovery` verdict.
     * @param {Object} document The failed cycle's committed snapshot, re-projected only while it is
     *     still the scheduled document.
     * @param {Object} tabInsertDescriptor
     * @param {Object} [refreshOptions={}]
     * @returns {null} Signals the caller that this cycle is over and was handled.
     * @protected
     */
    onDockProjectionFailed(error, document, tabInsertDescriptor, refreshOptions={}) {
        let me = this;

        // Only the transaction's own typed failure is recoverable this way. Anything else is a bug
        // in the projection inputs and must keep its original loud path.
        if (!error?.isDockProjectionFailure) {
            throw error
        }

        let   isRetry  = refreshOptions.isDockProjectionRetry === true,
              recovery = error.projectionRecovery;

        console.warn(
            `Dock projection failed (${recovery}); ${isRetry ? 'the repair attempt failed too, not retrying again' : 'scheduling one clean re-projection'}`,
            me.id, error
        );

        me.fire('dockProjectionFailed', {component: me, error, isRetry, recovery});

        if (!isRetry && !me.isDestroyed) {
            me.chainProjection({document, refreshOptions: {...refreshOptions, isDockProjectionRetry: true}, tabInsertDescriptor})
        }

        return null
    }

    /**
     * @summary Chains one re-projection of a committed snapshot onto the settled refresh tail. It stands down
     * once {@link #scheduledProjection} has moved on, because that newer commit's projection supersedes it.
     * Retirement during the owned delay stands down without masking a refresh failure.
     * @param {Object} projection
     * @param {Object|null} projection.document
     * @param {Object} projection.refreshOptions
     * @param {Object|null} projection.tabInsertDescriptor
     * @returns {Promise} The new {@link #refreshPromise}
     * @protected
     */
    chainProjection({document, refreshOptions, tabInsertDescriptor}) {
        let   me    = this,
              abort = me.getProjectionAbort(),
              tail  = me.refreshPromise?.catch(() => {}) || Promise.resolve();

        me.refreshPromise = tail
            .then(() => me.timeout(0).catch(error => {if (error !== Neo.isDestroyed) throw error}))
            .then(() => {
                if (me.isDestroyed || (me.scheduledProjection && me.scheduledProjection.document !== document)) return;

                return me.refreshDockWorkspace(tabInsertDescriptor, document, refreshOptions, null, abort)
            });

        return me.refreshPromise
    }

    /**
     * @summary The supersession a refresh queued now answers to, which the next commit aborts.
     * A repair, a parked replay or a direct projection supersedes nothing, so it joins the one current when it is
     * queued: bound when it starts, it would hold a live signal while a newer commit waits behind it.
     * @returns {AbortController} The newest commit's, or one bound now when no commit has bound one yet.
     * @protected
     */
    getProjectionAbort() {
        return this.projectionAbort ??= new AbortController()
    }

    /**
     * Hook: resolves a catalog item to the live component or the plain config that renders it.
     * Declared keys resolve through the component manager, or return a fresh config for ordinary
     * Container/Card creation. Other items keep the escaped-title placeholder fallback. Override
     * for custom application resolution; its instance lifetime remains the application's own.
     * @param {String} itemId The stable workspace identity from the item catalog.
     * @param {Object} item The persisted item record (`reference`, `title`, `kind`, policy hints).
     * @returns {Object|Neo.component.Base}
     */
    resolvePane(itemId, item) {
        let declaration = this.paneDeclarations && this.getPaneDeclaration(itemId);

        if (declaration) {
            return Neo.get(declaration.id) || Neo.clone(declaration, true, true)
        }

        return {
            cls  : ['neo-dock-workspace-placeholder'],
            ntype: 'component',
            text : this.getPaneHeaderText(itemId, item, item?.reference)
        }
    }

    /**
     * The resolution the projection consumes: the consumer's {@link #resolvePane} result, stamped
     * with the FLIP marker.
     * @param {String} itemId
     * @param {Object} item The persisted item record.
     * @returns {Object|Neo.component.Base}
     * @protected
     */
    resolveProjectedPane(itemId, item) {
        let returning = this.tearOutHandlers?.takeReturningPane?.(itemId);

        if (returning) {
            if (!returning.isDestroyed) {
                returning.parent?.remove(returning, false);
                return returning
            }
        }

        return this.decorateFlipMarker(this.resolvePane(itemId, item), itemId)
    }

    /**
     * Hands a resolved pane to the header-action policy, which publishes the contract it can serve
     * ({@link Neo.dashboard.dock.projection.HeaderActionPolicy#publishPaneContract}); a hand-built
     * `this` without a policy resolves the pane and publishes nothing.
     * @param {String} itemId
     * @param {Object|Neo.component.Base|null} pane
     * @returns {Object|Neo.component.Base|null} The same pane
     * @protected
     */
    publishPaneContract(itemId, pane) {
        return this.dockHeaderActionPolicy?.publishPaneContract(itemId, pane) ?? pane
    }

    /**
     * Hook: resolves a catalog item for an auto-hide reveal overlay. Defaults to
     * {@link #resolvePane}; override when a reveal must render differently from the tab flow.
     * @param {String} itemId
     * @param {Object} item The persisted item record.
     * @returns {Object|Neo.component.Base}
     */
    resolveRevealPane(itemId, item) {
        return this.resolvePane(itemId, item)
    }

    /**
     * Hook: produces a **fresh** candidate pane for an item, bypassing any live-instance cache.
     *
     * Declared panes use a fresh runtime ID and the already-loaded class. Other items delegate to
     * resolvePane; prepareRecreateCandidate refuses a live-instance answer without disturbing it.
     *
     * `null` declines for that item.
     * @param {String} itemId The stable workspace identity from the item catalog.
     * @param {Object} item The persisted item record.
     * @returns {Object|Neo.component.Base|null}
     */
    resolveFreshPane(itemId, item) {
        let declaration = this.paneDeclarations && this.getPaneDeclaration(itemId);
        if (declaration) {
            let config = Neo.clone(declaration, true, true), live = Neo.get(declaration.id);
            config.id = Neo.getId('dock-pane');
            if (Neo.typeOf(config.module) === 'Function' && live) config.module = live.constructor;
            return config
        }
        return this.resolvePane(itemId, item)
    }

    /**
     * Whether a recreate path is wired — not whether a given item will succeed. The engine always
     * wires one: {@link #resolveFreshPane} delegates to {@link #resolvePane}, so the default answers
     * `true` and a pane without `dockReload()` keeps its reload action.
     *
     * Never calls the factory: the answer is published as `recreateFallback` for the reload action's
     * binding ({@link Neo.dashboard.dock.projection.HeaderActionPolicy#publishDocument}), and minting a pane to
     * decide whether to show a button would be a side effect.
     *
     * Override to `false` to declare this host serves no recreate; the action then hides for every
     * pane without the contract.
     * @returns {Boolean}
     */
    hasDockRecreateFallback() {
        return true
    }

    /**
     * The reload's two-phase recreate transaction, entered here so consumers can decorate it — the
     * Workstation adopts the committed pane into its cache from this seam. The transaction itself
     * (both phases, the single-flight guard, the `dockRecreateSettled` settlement) lives on
     * {@link Neo.dashboard.dock.plugin.HeaderActions#recreateDockPane}; a workspace that declined
     * that plugin serves no recreate and answers `null` here.
     * @param {String} itemId The stable workspace identity from the item catalog.
     * @param {Neo.component.Base} livePane The mounted pane to replace.
     * @param {Object} [options]
     * @param {String|null} [options.dockNodeId=null] Carried through to the settlement payload.
     * @param {Boolean} [options.settle=true] `false` when an outer channel settles this invocation.
     * @returns {{errors: String[],pane: ?Neo.component.Base}|null} `pane` is the exact committed
     *     component; `null` when the transaction refused, an in-flight invocation absorbed it, or no
     *     plugin serves it.
     * @protected
     */
    recreateDockPane(itemId, livePane, options={}) {
        return this.getPlugin('dock-header-actions')?.recreateDockPane(itemId, livePane, options) ?? null
    }
}

/**
 * Fires when `activePerspective` changes, not at creation. The new layout can still be on its way. A switch which fails
 * fires a second time, back to the kept name.
 * @event activePerspectiveChange
 * @param {Object} data
 * @param {String} data.oldValue
 * @param {String} data.value    The name of a declared perspective
 */

/**
 * Fires before a committed document gets projected into the shell, so a listener can release temporary view state. It
 * also fires for a first projection on mount. A listener can not stop the change.
 * @event beforeDockZoneDocumentChange
 * @param {Object}      data
 * @param {Object|null} data.descriptor       The operation which produced the document
 * @param {Object|null} data.document         Null clears the workspace to the empty layout
 * @param {Object|null} data.previousDocument
 * @param {String}      [data.workspaceKey]   Set for a commit inside a multi window group
 * @protected
 */

/**
 * Fires when a plugin of the workspace fails to sync with a new layout. The refresh goes on with the next plugin.
 * @event dockCollaboratorSyncFailed
 * @param {Object}                       data
 * @param {Neo.dashboard.dock.Workspace} data.component
 * @param {Error}                        data.error
 * @param {Neo.plugin.Base}              data.plugin
 */

/**
 * Fires for a header button whose action the workspace does not run itself, such as one of your own from
 * `resolveDockHeaderActions`.
 * @event dockHeaderAction
 * @param {Object}            data
 * @param {String}            data.action       The name of the action
 * @param {String}            data.dockNodeId   The tabs node of the header
 * @param {Neo.tab.Container} data.tabContainer
 */

/**
 * Fires when a torn out pane comes back: before it moves (`phase: 'before'`) and once that is done (`'after'`). With no
 * place to go back to, only `'after'` fires. Needs `enableDockTearOutLifecycle`.
 * @event dockPaneReturn
 * @param {Object}                       data
 * @param {Neo.dashboard.dock.Workspace} data.component
 * @param {Error}                        [data.error]    A rejected projection, only on a failed `'after'`
 * @param {String[]}                     [data.errors]   Why the document refused the return, only on a failed `'after'`
 * @param {String}                       data.itemId
 * @param {Neo.component.Base|null}      data.pane
 * @param {String}                       data.phase      `'before'` or `'after'`
 * @param {Boolean}                      [data.returned] Only on `'after'`, true when the return worked
 */

/**
 * Fires when a rendering step fails while a document gets projected into the shell. The workspace then tries once more,
 * unless this was that retry.
 * @event dockProjectionFailed
 * @param {Object}                       data
 * @param {Neo.dashboard.dock.Workspace} data.component
 * @param {Error}                        data.error
 * @param {Boolean}                      data.isRetry   True when the failed run was the retry
 * @param {String}                       data.recovery  `'retained-root'`, `'retired-staged'`, `'completed-swap'`,
 * `'retired-initial'` or `'unrecoverable'`
 */

/**
 * Fires when a rail reveals another auto-hidden item or none, and when the state of the reveal changes.
 * @event dockRailRevealChange
 * @param {Object}                              data
 * @param {String|null}                         data.cause    Why the item before stopped being revealed, such as
 * `'escape'` or `'tab'`; null when none did
 * @param {Object}                              data.next     `revealedItemId` and `state`
 * @param {Object}                              data.previous
 * @param {Neo.dashboard.dock.interaction.Rail} data.rail
 * @param {Object|null}                         data.railItem The tab data of the revealed item
 */

/**
 * Fires when a torn out pane could not move into its new window, after the attempt to put it back.
 * @event dockTearOutAdoptionFailed
 * @param {Object}                       data
 * @param {Neo.dashboard.dock.Workspace} data.component
 * @param {Object}                       data.entry        The record of the window
 * @param {String}                       data.itemId
 * @param {Neo.component.Base|null}      data.pane
 * @param {Boolean}                      data.reintegrated True when the pane is back in the layout
 */

export default Neo.setupClass(Workspace);
