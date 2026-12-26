import Controller                               from '../../../src/controller/Component.mjs';
import ClassSystem                              from '../../../src/util/ClassSystem.mjs';
import TourRunner                               from '../../../src/ai/client/TourRunner.mjs';
import TransactionManager                       from '../../../src/manager/Transaction.mjs';
import NativeGestureDriver                      from '../tour/NativeGestureDriver.mjs';
import WorkspaceDocument                        from '../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import {WORKSTATION_CUE_TYPES}                  from '../tour/cueVocabulary.mjs';
import {fiveBeatFilmScript}                     from '../tour/fiveBeatFilm.mjs';
import {workstationTourScript, initialDocument} from '../tour/denseWorkstation.mjs';

/**
 * @summary Optional playback controller attached to Workstation's tour toolbar.
 * Owns runner, gesture driver and settlement queues; borrows workspace, provider and stores.
 *
 * Two screenplays play through one runner: the dense tour and the flagship film. The film's
 * window beats ride surface cues over the {@link Workstation.tour.NativeGestureDriver} executors,
 * and each vessel birth is preceded by a `gate` cue — playback waits until the viewer clicks
 * **Continue**, because `Neo.Main.windowOpen` is granted only inside a user gesture. The host
 * settlement boundary ({@link #settleTourStep}) is what holds the runner at the gate; the runner
 * itself stays document-tier and never learns about viewers. Replays and takes pass
 * `autoGates: true` and gates resolve on their own; a take may also hold at named steps
 * ({@link #takeHoldMs}) after their settlement — the picture it holds on is the cut's time for an
 * introduction or an explanation over the living room, and the viewer's tour never holds.
 *
 * A cue that fails fails its beat: the settlement boundary rejects, so the runner stops before a
 * later window effect could run on top of a world the screenplay no longer describes. The failed
 * cue's receipt and error stay recorded — the stop carries its own forensics.
 * @class Workstation.view.TourController
 * @extends Neo.controller.Component
 */
class TourController extends Controller {
    /**
     * The cue vocabulary {@link #executeCue} handles — the data-only list the screenplays'
     * unit specs check their cues against.
     * @member {ReadonlyArray<String>} cueTypes
     * @static
     */
    static cueTypes = WORKSTATION_CUE_TYPES

    static config = {
        /** @member {String} className='Workstation.view.TourController' */
        className: 'Workstation.view.TourController',
        /** @member {Workstation.view.Workspace|null} workspace=null */
        workspace: null,
        /**
         * @member {Neo.ai.client.TourRunner|null} tourRunner_=null
         * @reactive
         */
        tourRunner_: null,
        /**
         * @member {Workstation.tour.NativeGestureDriver|null} gestureDriver_=null
         * @reactive
         */
        gestureDriver_: null
    }

    /** @member {Object} activeScript=workstationTourScript The screenplay the owned runner plays. */
    activeScript = workstationTourScript
    /**
     * Gate mode: true resolves gate cues without a viewer (replays, takes). Set through
     * `startTour({autoGates})`, or directly before Start by a transport that presses the button.
     * @member {Boolean} autoGates=false
     */
    autoGates = false
    /**
     * Take-only holds after a step's settlement, keyed `'<sceneId>[<stepIndex>]'` (`{'film-journey[0]':
     * 19000}` holds nineteen seconds on the born window before the journey). Read only while
     * {@link #autoGates} is on; each hold is recorded in the tour receipt's `holds`. Set through
     * `startTour({takeHoldMs})` or directly before Start.
     * @member {Object|null} takeHoldMs=null
     */
    takeHoldMs = null
    /** @member {Object[]} holds `{sceneId, stepIndex, heldMs}` per take hold of the current playback. */
    holds = []
    /** @member {Promise} cuePromise */
    cuePromise = Promise.resolve()
    /** @member {Map<String,Promise>} cueSettlements */
    cueSettlements = new Map()
    /** @member {Promise} progressPromise */
    progressPromise = Promise.resolve()
    /** @member {String[]} cueErrors */
    cueErrors = []
    /** @member {Object[]} cueReceipts */
    cueReceipts = []
    /** @member {Object|null} lastTourReceipt=null */
    lastTourReceipt = null
    /** @member {Promise|null} playbackPromise=null */
    playbackPromise = null
    /** @member {Set<Neo.ai.client.TourRunner>} specRunners */
    specRunners = new Set()

    /** @member {Object|null} #pendingGate=null `{prompt, reject, resolve}` while a gate cue waits for the viewer. */
    #pendingGate = null
    /** @member {Promise|null} #settledPromise=null Retains cleanup completion after the controller retires. */
    #settledPromise = null

    /** @summary The owned playback/driver cleanup boundary used before reactivation. @returns {Promise|null} */
    get settledPromise() { return this.#settledPromise }

    /** @summary Retires playback before its workspace starts disposing the borrowed services. */
    onComponentConstructed() {
        this.observeConfig(this.workspace, 'isDestroying', value => value && this.destroy())
    }

    /**
     * @summary Creates the configured owned runner with the host settlement boundary.
     * @param {Object|Neo.ai.client.TourRunner|null} value
     * @param {Neo.ai.client.TourRunner|null} oldValue
     * @returns {Neo.ai.client.TourRunner|null}
     */
    beforeSetTourRunner(value, oldValue) {
        oldValue?.destroy();
        if (!value) return value;
        return ClassSystem.beforeSetInstance(value, TourRunner, {
            componentId   : this.workspace.id,
            dockService   : this.workspace.dockService,
            mode          : 'demo',
            script        : this.activeScript,
            stepSettlement: data => this.settleTourStep(data),
            listeners     : {
                beat : 'onTourBeat', complete: 'onTourComplete', error: 'onTourError',
                scene: 'onTourScene', stepSettled: 'onTourStepSettled', scope: this
            }
        })
    }

    /**
     * @summary Normalizes an owned driver; its own destruction retains pending input cleanup.
     * @param {Object|Workstation.tour.NativeGestureDriver|null} value
     * @param {Workstation.tour.NativeGestureDriver|null} oldValue
     * @returns {Workstation.tour.NativeGestureDriver|null}
     */
    beforeSetGestureDriver(value, oldValue) {
        oldValue?.destroy();
        return value ? ClassSystem.beforeSetInstance(value, NativeGestureDriver, {workspace: this.workspace}) : value
    }

    /**
     * @summary Creates the owned runner on first playback, or re-creates it when the screenplay changes.
     * @param {Object} [script=this.activeScript]
     * @returns {Neo.ai.client.TourRunner}
     */
    getTourRunner(script=this.activeScript) {
        if (this.isDestroyed) throw Neo.isDestroyed;
        if (this.tourRunner && this.tourRunner.script !== script) this.tourRunner = null;
        this.activeScript = script;
        this.tourRunner ||= {};
        return this.tourRunner
    }

    /** @summary Creates the owned gesture driver on an explicit request. @returns {Workstation.tour.NativeGestureDriver} */
    getGestureDriver() {
        if (this.isDestroyed) throw Neo.isDestroyed;
        this.gestureDriver ||= {};
        return this.gestureDriver
    }

    /** @summary Publishes caption state through the existing root provider. @param {String} text */
    setTourCaption(text) {
        if (!this.isDestroyed) this.setState({'tour.caption': text})
    }

    /**
     * @summary Publishes progress through bindings and awaits its actual view paint.
     * @param {Number} count
     * @returns {Promise<void>}
     */
    async setPipProgress(count) {
        if (this.isDestroyed) throw Neo.isDestroyed;
        this.setState({'tour.completedCount': count});
        await this.trap(Promise.resolve(this.getReference('tour-pips')?.promiseUpdate()))
    }

    /**
     * @summary Starts at most one visible playback of a screenplay, including its entry projection.
     * @param {Object} [script=workstationTourScript] `null` also resolves to the dense tour.
     * @param {Object} [options={}]
     * @param {Boolean} [options.autoGates] Sets the gate mode for this controller: true resolves
     * gate cues without a viewer (replays, takes). Omitted keeps the current mode.
     * @param {Object|null} [options.takeHoldMs] Take-only holds after named steps, see {@link #takeHoldMs}.
     * @returns {Promise<Object>}
     */
    startTour(script=workstationTourScript, options={}) {
        if (this.isDestroyed) return Promise.reject(Neo.isDestroyed);
        if (this.playbackPromise) {
            this.setTourCaption('Tour already running — the live stores continue underneath it.');
            return this.playbackPromise
        }
        return this.playbackPromise = this.runVisibleTour(script ?? workstationTourScript, options).catch(error => {
            if (error === Neo.isDestroyed) return {completed: false, cancelled: true, errors: ['Tour cancelled'], log: []};
            throw error
        }).finally(() => {
            if (!this.isDestroyed) {
                this.playbackPromise = null;
                this.setState({'tour.running': false})
            }
        })
    }

    /**
     * @summary Starts the flagship film's screenplay as a visible playback.
     * @param {Object} [options={}] See {@link #startTour}.
     * @returns {Promise<Object>}
     */
    startFilmTour(options={}) {
        return this.startTour(fiveBeatFilmScript, options)
    }

    /**
     * @summary Resolves the pending viewer gate. Called from the toolbar's Continue button, so the
     * resolving click is the user activation the next window birth runs inside.
     * @returns {Boolean} False when no gate is pending.
     */
    continueTour() {
        let gate = this.#pendingGate;

        if (!gate) return false;

        this.#pendingGate = null;
        this.setState({'tour.gatePrompt': null});
        gate.resolve({applied: true, continued: 'viewer', prompt: gate.prompt});

        return true
    }

    /**
     * @summary The gate playback is waiting at, for transports that cannot read provider state.
     * @returns {Object|null} `{prompt}` or `null`.
     */
    getPendingGate() {
        return this.#pendingGate ? {prompt: this.#pendingGate.prompt} : null
    }

    /**
     * @summary The bound tour presentation (`tour.*` on the root provider) as one JSON readout —
     * the oracle a whitebox spec reads through the Neural Link, which resolves property paths but
     * cannot call a method halfway through one.
     * @returns {Object} `{caption, completedCount, gate, running, totalBeats}`
     */
    getTourState() {
        let provider = this.getStateProvider(),
              read   = key => provider?.getData(`tour.${key}`) ?? null,
              prompt = read('gatePrompt');

        return {
            caption       : read('caption'),
            completedCount: read('completedCount'),
            gate          : prompt ? {prompt} : null,
            running       : read('running'),
            totalBeats    : read('totalBeats')
        }
    }

    /**
     * @summary Opens a viewer gate: publishes the prompt and settles only on {@link #continueTour}.
     * With {@link #autoGates} the gate settles at once — replays and takes carry their own activation.
     * @param {Object} cue
     * @param {String} [cue.prompt] The Continue button's text while this gate is pending.
     * @returns {Promise<Object>|Object} The gate receipt `{applied, continued, prompt}`.
     */
    openGate(cue) {
        let me       = this,
              prompt = cue.prompt || 'Continue';

        if (me.autoGates) return {applied: true, continued: 'auto', prompt};

        // The prompt is published as one string: the toolbar's `hidden` and `text` binds read a
        // primitive, so the gate's appearance never depends on how a nested object write is tracked.
        return new Promise((resolve, reject) => {
            me.#pendingGate = {prompt, reject, resolve};
            me.setState({'tour.gatePrompt': prompt})
        })
    }

    /** @summary Cancels this playback owner and waits for its already-started cue work. @returns {Promise<void>} */
    async cancelTour() {
        let bar = this.component;
        this.destroy();
        await this.settledPromise;
        if (!bar.isDestroyed && bar.controller === this) bar.controller = null
    }

    /** @summary Retires playback-owned objects without disposing borrowed workspace state. */
    destroy() {
        if (this.isDestroyed) return;
        let provider  = this.getStateProvider(), driver = this.gestureDriver, gate = this.#pendingGate,
              pending = [this.playbackPromise, this.cuePromise, this.progressPromise];
        this.#pendingGate = null;
        gate?.reject(Neo.isDestroyed);
        this.tourRunner = null;
        this.gestureDriver = null;
        this.specRunners.forEach(runner => runner.isDestroyed || runner.destroy());
        this.#settledPromise = Promise.allSettled([...pending, driver?.settledPromise]);
        super.destroy();
        provider && !provider.isDestroyed && provider.setData({'tour.gatePrompt': null, 'tour.running': false})
    }

    /**
     * Executes a surface cue for the visual take. Spec-mode correctness waits on explicit
     * E2E oracles because TourRunner intentionally does not await event listeners.
     * Every case is listed in {@link .cueTypes}; an unknown cue returns `false`, which the beat
     * records as a failed cue rather than a skipped one.
     * @param {Object} cue
     * @returns {Promise<*>}
     */
    async executeCue(cue) {
        switch (cue.type) {
            case 'overflow':
                return this.navigateOverflowMenu(cue.itemId)
            case 'scroll':
                return this.scrollScaleGrid(cue.index)
            case 'canvas-update':
                await this.trap(Promise.resolve(this.workspace.refreshPromise));
                return this.workspace.pulseScaleSparkline()
            case 'cross-zone-showcase':
                return (await this.getGestureDriver()).executeCrossZoneShowcaseStep(cue, cue.options)
            case 'rail':
                return (await this.getGestureDriver()).executeRailStep(
                    {itemId: cue.itemId, sourceNodeId: cue.sourceNodeId}, cue.options
                )
            case 'resize':
                return (await this.getGestureDriver()).executeResizeStep(
                    {sizes: cue.sizes, splitNodeId: cue.splitNodeId}, cue.options
                )
            case 'grid-drag-scroll':
                return (await this.getGestureDriver()).executeGridDragScrollStep(
                    {anchor: cue.anchor, deltaX: cue.deltaX, deltaY: cue.deltaY, paneId: cue.paneId, strokes: cue.strokes}, cue.options
                )
            case 'theme':
                return this.workspace.setWorkspaceTheme(cue.theme)
            case 'gate':
                return this.openGate(cue)
            case 'tear-out':
                return (await this.getGestureDriver()).executeTearOutStep(
                    {itemId: cue.itemId, sourceNodeId: cue.sourceNodeId}, cue.options
                )
            case 'convert-while-dragging':
                return (await this.getGestureDriver()).executeCrossWindowDockStep(
                    {itemId: cue.itemId, sourceNodeId: cue.sourceNodeId, targetItemId: cue.targetItemId}, cue.options
                )
            case 'journey':
                return (await this.getGestureDriver()).executeJourneyStep(
                    {hops: cue.hops, itemId: cue.itemId, sourceNodeId: cue.sourceNodeId, targetItemId: cue.targetItemId}, cue.options
                )
            case 'stack-return':
                return (await this.getGestureDriver()).executeStackReturnStep({ownerItemId: cue.ownerItemId}, cue.options)
            case 'native-return':
                return (await this.getGestureDriver()).executeNativeReturnStep(
                    {ownerItemId: cue.ownerItemId, previewNodeId: cue.previewNodeId}, cue.options
                )
            case 'vessel-resize':
                return (await this.getGestureDriver()).executeVesselResizeStep(
                    {frame: cue.frame, itemId: cue.itemId}, cue.options
                )
            case 'perspective-capture':
                return this.capturePerspectiveCue(cue)
            case 'perspective-restore':
                return this.restorePerspectiveCue(cue)
            case 'workspace-open':
                return this.openWorkspaceCue(cue)
            case 'undo':
            case 'redo':
                return this.historyCue(cue.type)
            default:
                return false
        }
    }

    /**
     * @summary Captures the live arrangement into the workspace's perspective store through the
     * same seam an agent uses (`capture_perspective`), so the film's claim is the product's path.
     *
     * A `topology` capture records every window's document and selects the new record, so the cue
     * saves the working layout back at once: the next automatic save would otherwise overwrite the
     * capture with whatever the room looks like by then.
     * @param {Object} cue
     * @param {String} cue.name The perspective name; a second capture under it replaces the first.
     * @param {String} [cue.captureScope='window'] `'window'` (main's document) or `'topology'` (every window's)
     * @param {String} [cue.layoutId=cue.name] The record's stable technical id; the name doubles as it.
     * @param {String} [cue.title]
     * @returns {Promise<Object>} `{applied, errors, name, stored}`
     */
    async capturePerspectiveCue({captureScope='window', layoutId, name, title}) {
        let workspace = this.workspace,
              working = captureScope === 'topology' ? workspace.topologyCollection?.activeLayoutId ?? null : null,
              result  = await this.trap(workspace.dockService.capturePerspective({
                  captureScope,
                  componentId    : workspace.id,
                  layoutId       : layoutId ?? name,
                  perspectiveName: name,
                  replace        : true,
                  title
              })),
              resumed   = result.captured === true && working ? await this.trap(workspace.saveTopology(working)) : null,
              errors    = [...result.errors ?? [], ...resumed?.errors ?? []];
        if (result.captured === true && working && !(resumed?.persisted === true && resumed.current === true)) {
            errors.push('the working topology did not resume with a current persistence receipt')
        }

        return {applied: result.captured === true && errors.length === 0, errors, name, stored: result.stored === true}
    }

    /**
     * @summary Opens a Group workspace's window through the controller's explicit seam, then waits
     * until its document is mounted there.
     *
     * A perspective restore is semantic: it can return a pane to a workspace whose window is closed,
     * and it opens nothing. This cue is the explicit request that re-births that window.
     * @param {Object} cue
     * @param {String} cue.workspaceKey The Group workspace, e.g. `workstation-vessel:metrics`
     * @returns {Promise<Object>} `{applied, errors, workspaceKey}`; `applied` once the window shows the workspace.
     */
    async openWorkspaceCue({workspaceKey}) {
        let me          = this,
              workspace = me.workspace,
              result    = await me.trap(workspace.controller.openTopologyWorkspace(workspaceKey)),
              // The window's bind mounts the workspace's existing host directly. The popup state's
              // `mountPromise` can belong to an earlier mount of that workspace, so the cue waits for
              // the host itself to be mounted in the new window.
              mounted   = result?.opened === true && await me.waitFor(() => {
                  let state = workspace.getPopupState(workspaceKey);

                  return state?.disconnected === false && state.host?.mounted === true && state.host.windowId === state.windowId
              }, {attempts: 600});

        return {
            applied: mounted === true,
            errors : result?.errors?.length ? result.errors : mounted ? [] : [`workspace "${workspaceKey}" did not mount in its window`],
            workspaceKey
        }
    }

    /**
     * @summary Restores a captured perspective through the agent seam and waits for the projection.
     * @param {Object} cue
     * @param {String} cue.name
     * @returns {Promise<Object>} `{applied, errors, name, tabs}` — `tabs` is the membership the restore produced.
     */
    async restorePerspectiveCue({name}) {
        let workspace = this.workspace,
              result  = await this.trap(workspace.dockService.restorePerspective({componentId: workspace.id, name}));

        await this.trap(Promise.resolve(workspace.refreshPromise));

        return {applied: result.switched === true, errors: result.errors ?? [], name, tabs: this.tabsMembership()}
    }

    /**
     * @summary Walks the workspace's Group cursor one step back or forward — the same call the
     * topology toolbar's Undo and Redo buttons make.
     * @param {String} direction `'undo'` or `'redo'`
     * @returns {Promise<Object>} `{applied, direction, errors, tabs, transactionId}`; `applied` is false at the cursor bound.
     */
    async historyCue(direction) {
        let workspace = this.workspace,
              result  = await this.trap(TransactionManager[direction]({groupId: workspace.topologyGroupId}));

        await this.trap(Promise.resolve(workspace.refreshPromise));

        return {
            applied      : result?.row != null,
            direction,
            errors       : result?.notificationErrors ?? [],
            tabs         : this.tabsMembership(),
            transactionId: result?.transactionId ?? null
        }
    }

    /**
     * @summary The live document's tabs membership, `{nodeId: itemIds}` — the small readout a cue
     * receipt carries so a replay consumer can witness a cue's effect without a document dump.
     * @returns {Object}
     */
    tabsMembership() {
        return Object.fromEntries(Object.entries(this.workspace.dockModel?.nodes ?? {})
            .filter(([, node]) => node.type === 'tabs')
            .map(([nodeId, node]) => [nodeId, [...node.items]]))
    }

    /**
     * @summary Returns the last fully settled visible-tour receipt.
     * @returns {Object|null}
     */
    getTourReceipt() {
        return this.lastTourReceipt
    }

    /**
     * @summary The running (or last) playback's cue trail without the proof documents — what a
     * stalled witness reads to name the cue it stalled on: every settled cue with its outcome,
     * the cue errors so far, the vessels the workspace holds, and whether the promises a window
     * gesture awaits are still pending at read time.
     * @returns {Promise<Object>} `{cueErrors, cues, pending, vessels}`
     */
    async getCueLog() {
        let
            me        = this,
            workspace = me.workspace,
            // 'settled' | 'pending' | 'absent' — read without waiting on the promise itself
            probe     = promise => promise
                ? Promise.race([Promise.resolve(promise).then(() => 'settled', () => 'rejected'), me.timeout(50).then(() => 'pending')])
                : 'absent',
            states    = typeof workspace.getPopupStates === 'function' ? workspace.getPopupStates() ?? [] : [],
            vessels   = [];

        for (const state of states) {
            vessels.push({
                committed   : state?.committed ?? null,
                disconnected: state?.disconnected ?? null,
                hostRefresh : await probe(state?.host?.refreshPromise),
                itemId      : state?.itemId ?? null,
                storedHome  : workspace.tearOutHandlers?.peekPlacement?.(state?.itemId)?.tabsNodeId ?? null,
                tabs        : state?.document?.nodes ? Object.fromEntries(Object.entries(state.document.nodes)
                    .filter(([, node]) => node.type === 'tabs').map(([id, node]) => [id, [...node.items]])) : null,
                workspaceId : state?.workspaceId ?? null
            })
        }

        return {
            cueErrors: [...me.cueErrors],
            cues     : me.cueReceipts.map(({cue, receipt}) => ({
                applied           : receipt?.applied ?? null,
                cancelled         : receipt?.cancelled ?? false,
                diag              : receipt?.proof?.diag ?? null,
                documentsUnchanged: receipt?.proof?.documentsUnchanged ?? null,
                errors            : receipt?.errors ?? [],
                hops              : receipt?.hops ?? null,
                phases            : receipt?.proof?.phaseOrder ?? null,
                reentered         : receipt?.reentered ?? false,
                type              : cue.type
            })),
            pending  : {
                activeGestures: me.gestureDriver?.activeRuns?.size ?? 0,
                mainRefresh   : await probe(workspace.refreshPromise),
                mainTabs      : me.tabsMembership(),
                participation : await probe(workspace.participationPromise),
                participants  : workspace.participation ? [workspace.constructor.MAIN_WORKSPACE_ID] : []
            },
            vessels
        }
    }

    /**
     * @summary Opens the real overflow control, briefly shows its menu, then invokes the first menu
     * item's ordinary activeIndex handler. The E2E clicks this same surface as a human.
     * @param {String} itemId Narrated target id (used for the caption/evidence contract).
     * @returns {Promise<Boolean>}
     */
    async navigateOverflowMenu(itemId) {
        // The reducer schedules projection asynchronously. Resolve the consumer only after that transaction,
        // otherwise `down()` can capture the retiring source toolbar and wait on its deliberately hidden control.
        let workspace = this.workspace;
        await this.trap(Promise.resolve(workspace.refreshPromise));

        let tabs   = workspace.down({dockNodeId: 'heavy-tabs'}),
            plugin = tabs?.getTabBar()?.getPlugin('tab-overflow'),
            control;

        // The hidden staging transaction already captured natural widths. This consumer boundary only
        // refreshes the visible extent so the cue never turns a stable cache into a second measurement pass.
        await this.trap(Promise.resolve(plugin?.project(false)));
        control = await this.trap(workspace.waitForOverflowMenu(plugin));

        if (!control) return false;

        try {
            await control.toggleMenu();
            if (this.isDestroyed) throw Neo.isDestroyed;
            await this.timeout(700);
            let menuItems = control.menuList?.items || [],
                  item    = menuItems.find(entry => entry.text === workspace.dockModel.items[itemId]?.title);
            item?.handler?.();
            return item ? {activatedItemId: itemId, menuItemCount: menuItems.length} : false
        } finally {
            if (control.menuList && !control.menuList.isDestroyed) control.menuList.hidden = true
        }
    }

    /**
     * @summary Sequences a beat's surface cue and preserves its diagnostic receipt.
     * @param {Object} data
     */
    onTourBeat(data) {
        let me            = this,
            cueSettlement = Promise.resolve();

        data.caption && me.setTourCaption(data.caption);

        if (data.cue) {
            let cue = data.cue;

            me.cuePromise = me.cuePromise.then(async () => {
                if (me.isDestroyed) return false;
                let receipt = await me.executeCue(cue);
                if (me.isDestroyed) return false;

                if (!receipt) {
                    throw new Error(`${cue.type} returned no observable receipt`)
                }

                me.cueReceipts.push({cue: {...cue}, receipt});

                // Settlement is the cue's EFFECT, not its promise: executors report `errors`
                // and `applied` (a cancel terminal, and the morph's re-entry terminal, settle
                // legitimately un-applied). The receipt stays pushed either way, so a failure
                // carries its own forensics.
                if (receipt.errors?.length) {
                    throw new Error(receipt.errors.join('; '))
                }

                if (receipt.applied === false) {
                    if (!receipt.cancelled && !receipt.reentered) {
                        throw new Error('terminal effect did not apply')
                    }

                    // A legitimate un-applied terminal promises zero mutation, and the driver
                    // proves it by comparing the document before and after. A missing or false
                    // comparison is a failure, never a pass.
                    if (receipt.proof?.documentsUnchanged !== true) {
                        throw new Error('un-applied terminal did not prove the document unchanged')
                    }
                }

                return receipt
            }).catch(error => {
                if (me.isDestroyed) return false;
                let message = `${cue.type}: ${error?.message || String(error)}`;

                me.cueErrors.push(message);
                me.setTourCaption(`Surface cue failed: ${message}`);

                // The chain itself stays resolved; the failure travels to the beat's settlement,
                // which fails closed.
                return {cueFailed: message}
            });
            cueSettlement = me.cuePromise
        }

        me.cueSettlements.set(`${data.sceneIndex}:${data.stepIndex}`, cueSettlement)
    }

    /**
     * Settles the hosting surface for one runner step before the next screenplay beat may begin.
     * @summary Prevents a following document operation from re-projecting the dock while the
     * current surface cue still owns a live gesture, dwell, paint boundary — or a viewer gate.
     * A failed cue fails the beat here, so the runner aborts before any later window effect.
     * @param {Object} data `TourRunner` settlement payload.
     * @returns {Promise<void>}
     */
    async settleTourStep(data) {
        if (this.isDestroyed) throw Neo.isDestroyed;
        let me            = this, workspace = me.workspace,
            key           = `${data.sceneIndex}:${data.stepIndex}`,
            cueSettlement = me.cueSettlements.get(key) || Promise.resolve(),
            outcome       = await cueSettlement;

        if (outcome?.cueFailed) throw new Error(outcome.cueFailed);

        await workspace.refreshPromise;

        // A take's hold comes after the step's own barrier, so it never masks a cue or refresh that
        // did not settle; the viewer's tour (no autoGates) never holds.
        let hold = me.autoGates ? me.takeHoldMs?.[`${data.sceneId}[${data.stepIndex}]`] ?? 0 : 0;

        if (hold > 0) {
            await me.timeout(hold);
            me.holds.push({heldMs: hold, sceneId: data.sceneId, stepIndex: data.stepIndex})
        }
    }

    /**
     * @summary Projects one successful runner step after the injected host barrier has settled its cue and
     * dock refresh. The listener remains observational: it serializes the independent pip paint
     * without making event delivery an execution boundary for `TourRunner`.
     * @param {Object} data `TourRunner.stepSettled` payload.
     */
    onTourStepSettled(data) {
        let me            = this, workspace = me.workspace,
            key           = `${data.sceneIndex}:${data.stepIndex}`,
            cueSettlement = me.cueSettlements.get(key) || Promise.resolve();

        me.cueSettlements.delete(key);
        me.progressPromise = me.progressPromise.then(async () => {
            if (me.isDestroyed) return;
            await cueSettlement;
            if (me.isDestroyed) return;
            await workspace.refreshPromise;
            await me.setPipProgress(data.completedCount);
            // Adjacent document operations can settle within one browser frame. Keep each
            // evidenced state visible long enough to read instead of letting VDOM paints coalesce.
            await me.timeout(90)
        })
    }

    /**
     * @summary Publishes completion while final surface work settles.
     * @param {Object} data
     */
    onTourComplete(data) {
        this.setTourCaption(`WorkspaceDocument playback complete — settling ${data.log.length} deterministic beats and surface cues.`)
    }

    /**
     * @summary Clears unsettled beat entries and publishes the runner failure.
     * @param {Object} data
     */
    onTourError(data) {
        this.cueSettlements.clear();
        this.setTourCaption(`Tour stopped: ${data.errors[0] || 'unknown reason'}`)
    }

    /**
     * @summary Publishes the current scene caption.
     * @param {Object} data
     */
    onTourScene(data) {
        this.setTourCaption(`${data.title}${data.caption ? ' — ' + data.caption : ''}`)
    }

    /**
     * @summary Replays one script's document tier from a fresh document in spec mode. Runtime-only
     * cues remain the visible tour's responsibility and are verified through its receipt.
     * By default the replay result stays live (the driver contract journey specs and the film
     * pipeline continue from); `restoreDocument: true` turns the replay into a pure probe that
     * restores the displaced live document afterwards.
     * @param {Object} [script=workstationTourScript] `null` also resolves to the default script.
     * @param {Object} [options]
     * @param {Boolean} [options.restoreDocument=false] Restore the pre-replay live document after the run.
     * @returns {Promise<Object>}
     */
    runTourSpec(script=workstationTourScript, options={}) {
        if (this.isDestroyed) return Promise.reject(Neo.isDestroyed);
        if (this.playbackPromise) return Promise.reject(new Error('A Workstation playback is already running'));
        this.setState({'tour.running': true});
        return this.playbackPromise = this.runSpecTour(script, options).finally(() => {
            if (!this.isDestroyed) {
                this.playbackPromise = null;
                this.setState({'tour.running': false})
            }
        })
    }

    /**
     * @summary Executes one owned spec replay and restores its displaced document when requested.
     * @param {Object} script
     * @param {Object} options
     * @param {Boolean} [options.restoreDocument=false]
     * @returns {Promise<Object>}
     */
    async runSpecTour(script, {restoreDocument=false}={}) {
        let me           = this, workspace = me.workspace,
            dockService  = workspace.dockService,
            specRunners  = me.specRunners,
            liveDocument = workspace.dockModel,
            runner;

        // Transport callers can only deliver `null` for "use the default script".
        script ??= workstationTourScript;

        runner = Neo.create(TourRunner, {
            componentId: workspace.id,
            dockService,
            mode       : 'spec',
            script
        });

        specRunners.add(runner);

        // A driver leaves its result live; a probe restores the exact displaced document even
        // when entry projection rejects. The request owns its runner and borrows the dock service.
        // Entry requests validated in-place admission; a topology mismatch still stages normally.
        // Restore remains a full projection because the replay can have changed that topology.
        let completed = false,
            out       = null;

        try {
            workspace.dockModel = WorkspaceDocument.clone(initialDocument);
            await me.trap(TourController.queueDockRefresh(workspace, workspace.dockModel, {geometryOnly: true}));

            // The entry projection is finished and the replay has not begun. Published because a
            // frame-capturing consumer cannot otherwise tell the two apart: both happen inside one
            // `runTourSpec` call, so an oracle measuring the whole call attributes an entry-time
            // frame to the replay step it names. A wall-clock stamp rather than a marker element or
            // an event, so the consumer bands frames it has ALREADY collected instead of racing a
            // poll against frame arrival — the boundary is read after the fact, never observed live.
            let entryCompletedAt = Date.now(),
                  result         = await me.trap(runner.start());

            await me.trap(Promise.resolve(workspace.refreshPromise));

            out = {...result, document: WorkspaceDocument.clone(workspace.dockModel), phases: {entryCompletedAt}};

            // A structured runner failure is a primary outcome the caller must receive intact —
            // only a genuinely clean replay may let a restore failure replace the return.
            completed = result?.completed === true && !result?.errors?.length;

            return out
        } finally {
            specRunners.delete(runner);
            runner.isDestroyed || runner.destroy();

            if (restoreDocument && !workspace.isDestroyed) {
                workspace.dockModel = liveDocument;

                // The document assignment IS the restore. Restore-projection failure precedence:
                // a clean replay propagates it (a probe may not report success over an
                // un-projected surface); a structured primary keeps its result and RECORDS the
                // restore failure as a namespaced entry in the returned errors; a thrown primary
                // owns the return channel and the restore failure stays suppressed.
                completed
                    ? await TourController.queueDockRefresh(workspace, liveDocument)
                    : await TourController.queueDockRefresh(workspace, liveDocument).catch(error => {
                        out?.errors?.push(`restore projection failed: ${error.message}`)
                    })
            }
        }
    }

    /**
     * @summary Projects a document assigned to the workspace directly, after the projection in flight settles.
     *
     * The refresh joins the settled tail of the workspace's `refreshPromise`, as its commits do: a reconcile
     * started beside an in-flight one (the cold-hydrate projection after a reload) leaves a second shell in
     * the dock host. It answers to the supersession current when it is queued, so a commit queued behind it
     * releases its overflow reads. Static, because a cancelled replay restores after its controller is destroyed.
     * @param {Workstation.view.Workspace} workspace
     * @param {Object} document The document to project, held by identity.
     * @param {Object} [refreshOptions={}] The options `refreshDockWorkspace` receives.
     * @returns {Promise<void>} This projection's own outcome, rejection included.
     * @protected
     * @static
     */
    static queueDockRefresh(workspace, document, refreshOptions={}) {
        let abort  = workspace.getProjectionAbort(),
              tail = workspace.refreshPromise?.catch(() => {}) || Promise.resolve();

        return workspace.refreshPromise = tail.then(() => {
            if (!workspace.isDestroyed) return workspace.refreshDockWorkspace(null, document, refreshOptions, null, abort)
        })
    }

    /**
     * @summary Scrolls the scale grid through one View-owned VDOM update.
     *
     * The View is the closest common parent of the native scrollport and every pooled body.
     * Retargeting its VNode `scrollTop` together with `syncBodies()` therefore lets one delta
     * move the viewport and recycle the fixed rows atomically, without a transient blank frame.
     *
     * @param {Number} index
     * @returns {Promise<Boolean>}
     */
    async scrollScaleGrid(index=50000) {
        let pane = this.workspace.paneCache.scale,
            target;

        if (!pane?.view?.id) return false;

        target = Math.max(0, Math.min(index, pane.store.count - 1)) * pane.rowHeight;
        pane.view.vdom.scrollTop = target;
        pane.view.syncBodies(target);
        await pane.view.promiseUpdate();

        return Math.abs(pane.view.scrollTop - target) <= pane.rowHeight
    }

    /**
     * @summary Runs a screenplay from the shipped arrangement on every replay.
     *
     * The entry is {@link Workstation.view.Workspace#resetTopology}, the same write as "Reset to
     * default", named for the shipped arrangement the screenplays are written against, so a viewer
     * on the planning desk is brought back to it: a pane the viewer tore into a window comes home or
     * leaves with the arrangement it belongs to, and the window it empties closes, so no screenplay
     * starts from a pane listed twice. A refused reset starts no runner and stops with its errors.
     * @param {Object} [script=workstationTourScript]
     * @param {Object} [options={}]
     * @param {Boolean} [options.autoGates] Sets the gate mode when given; omitted keeps it.
     * @param {Object|null} [options.takeHoldMs] Sets the take holds when given; omitted keeps them.
     * @returns {Promise<Object>|undefined}
     */
    async runVisibleTour(script=workstationTourScript, {autoGates, takeHoldMs}={}) {
        let me = this, workspace = me.workspace;

        me.getTourRunner(script);

        if (me.tourRunner.running) {
            me.setTourCaption('Tour already running — the live stores continue underneath it.');
            return
        }

        if (autoGates !== undefined) me.autoGates = autoGates === true;
        if (takeHoldMs !== undefined) me.takeHoldMs = takeHoldMs;
        me.holds = [];
        me.setState({'tour.gatePrompt': null, 'tour.running': true, 'tour.totalBeats': TourController.totalBeats(script).length});
        me.cueSettlements.clear();
        me.set({
            cueErrors      : [],
            cuePromise     : Promise.resolve(),
            cueReceipts    : [],
            lastTourReceipt: null,
            progressPromise: Promise.resolve()
        });
        await me.trap(me.setPipProgress(0));

        let reset = await me.trap(workspace.resetTopology('shipped'));

        let
            feedStore      = me.getStateProvider().getStore('feed'),
            feedStartCount = feedStore.count,
            feedStartBatch = feedStore.batchCount,
            startedAt      = Date.now(),
            runnerResult   = reset.reset
                ? await me.trap(me.tourRunner.start())
                : {completed: false, errors: reset.errors.map(error => `tour entry reset refused: ${error}`), log: []};

        let
            // a cue failure that already stopped the runner is reported once, as the stop
            cueOnly     = me.cueErrors.filter(cueError => !runnerResult.errors.some(error => error.endsWith(`: ${cueError}`))),
            errors      = [...runnerResult.errors, ...cueOnly],
            appendError = (label, result) => {
                if (result.status === 'rejected') {
                    let
                        detail          = result.reason?.message || String(result.reason),
                        alreadyRecorded = errors.some(error => error === detail || error.endsWith(`: ${detail}`));

                    alreadyRecorded || errors.push(`${label} failed: ${detail}`)
                }
            },
            settlements = await me.trap(Promise.allSettled([
                me.cuePromise,
                workspace.refreshPromise,
                me.progressPromise
            ]));

        ['surface cue settlement', 'dock refresh settlement', 'progress settlement']
            .forEach((label, index) => appendError(label, settlements[index]));

        let [finalProgress] = await me.trap(Promise.allSettled([
            me.setPipProgress(TourController.totalBeats(script).length)
        ]));

        appendError('final progress paint', finalProgress);

        let
            elapsedMs    = Date.now() - startedAt,
            feedEndCount = feedStore.count,
            receipt      = {
                completed  : runnerResult.completed && errors.length === 0,
                cueReceipts: me.cueReceipts.map(entry => ({cue: {...entry.cue}, receipt: entry.receipt})),
                document   : WorkspaceDocument.clone(workspace.dockModel),
                elapsedMs,
                errors,
                feed       : {
                    batches       : feedStore.batchCount - feedStartBatch,
                    configuredRate: feedStore.batchSize * 1000 / feedStore.intervalMs,
                    endCount      : feedEndCount,
                    growth        : feedEndCount - feedStartCount,
                    maxRecords    : feedStore.maxRecords,
                    produced      : (feedStore.batchCount - feedStartBatch) * feedStore.batchSize,
                    startCount    : feedStartCount
                },
                holds   : me.holds.slice(),
                log     : runnerResult.log,
                scriptId: script.id ?? null
            };

        me.lastTourReceipt = receipt;
        me.setTourCaption(receipt.completed
            ? `Tour complete — ${receipt.log.length} deterministic beats and ${receipt.cueReceipts.length} surface cues settled.`
            : `Tour stopped — ${errors[0]}`);

        return receipt
    }

    /**
     * @summary Returns a screenplay's flattened steps for progress presentation. Static, so a
     * playback host that only borrows the prototype's methods (the unit fixtures) can play too.
     * @param {Object} [script=workstationTourScript]
     * @returns {Object[]} Flattened screenplay steps.
     * @static
     */
    static totalBeats(script=workstationTourScript) {
        return script.scenes.flatMap(scene => scene.steps)
    }
}

export default Neo.setupClass(TourController);
