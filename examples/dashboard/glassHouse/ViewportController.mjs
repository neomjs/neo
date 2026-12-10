import AiClient           from '../../../src/ai/Client.mjs';
import ArtifactCodec      from './engine/ArtifactCodec.mjs';
import Component          from '../../../src/controller/Component.mjs';
import PossessionKernel   from './engine/PossessionKernel.mjs';
import PossessionScenario from './engine/PossessionScenario.mjs';
import StringUtil         from '../../../src/util/String.mjs';
import SurfaceProjector   from './engine/SurfaceProjector.mjs';
import WorkspaceDocument  from '../../../src/dashboard/dock/model/WorkspaceDocument.mjs';

const
    DEFAULT_PATCH_JSONL = [
        JSON.stringify({
            version         : '1.0',
            updateComponents: {
                surfaceId : 'ops',
                components: [
                    {component: 'Text', id: 'headline', text: 'Custom A2UI Patch — Zero Remounts'}
                ]
            }
        }),
        JSON.stringify({
            version        : '1.0',
            updateDataModel: {
                path     : '/metrics/summary',
                surfaceId: 'ops',
                value    : 'Live A2UI 1.0 patch applied in place · user drafts preserved'
            }
        })
    ].join('\n'),

    MALFORMED_JSONL = [
        '{broken json line for diagnostic proof',
        JSON.stringify({version: '1.0', unknownEnvelope: {surfaceId: 'ops'}}),
        JSON.stringify({
            version        : '1.0',
            updateDataModel: {
                path     : '/metrics/summary',
                surfaceId: 'ops',
                value    : 'Valid line still applied beside 2 structured diagnostics'
            }
        })
    ].join('\n'),

    V08_COMPAT_JSONL = [
        JSON.stringify({
            surfaceUpdate: {
                components: [{
                    component: {Text: {text: {literalString: 'A2UI v0.8 Compatibility Patch Applied'}}},
                    id       : 'headline'
                }],
                surfaceId : 'ops'
            }
        }),
        JSON.stringify({
            dataModelUpdate: {
                contents : [{key: 'summary', valueString: 'Normalized v0.8 dataModelUpdate into RFC 6901 in place'}],
                path     : '/metrics',
                surfaceId: 'ops'
            }
        })
    ].join('\n');

/**
 * @summary Controller orchestrating live A2UI 1.0 projection, real multi-writer `Neo.ai.Client`
 * Neural Link possession, `WriteGuard` lock contention visualization, `TransactionService`
 * time-travel, URL hash sharing, and `.mjs` export for The Glass House.
 *
 * @class Neo.examples.dashboard.glassHouse.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.ViewportController'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.ViewportController'
    }

    /**
     * Primary studio controller referenced by `?tearout=` windows so torn-out pane buttons still drive the live session.
     * @member {Neo.examples.dashboard.glassHouse.ViewportController|null} delegateTo=null
     * @protected
     */
    delegateTo = null
    /**
     * Reference to the initial projected root component used to verify zero remounts (`===`).
     * @member {Neo.component.Base|null} initialRootRef=null
     * @protected
     */
    initialRootRef = null
    /**
     * Multi-writer Neural Link kernel instance.
     * @member {Neo.examples.dashboard.glassHouse.engine.PossessionKernel|null} kernel=null
     * @protected
     */
    kernel = null
    /**
     * Monotonic event counter for tape record IDs.
     * @member {Number} logCounter=0
     * @protected
     */
    logCounter = 0
    /**
     * Guard preventing overlapping choreography playback.
     * @member {Boolean} playing=false
     * @protected
     */
    playing = false
    /**
     * Monotonic playback token incremented on start/reset to cancel in-flight choreography loops cleanly.
     * @member {Number} playToken=0
     * @protected
     */
    playToken = 0
    /**
     * Surface projector instance mounting into the `surface` dock pane.
     * @member {Neo.examples.dashboard.glassHouse.engine.SurfaceProjector|null} projector=null
     * @protected
     */
    projector = null
    /**
     * Count of unexpected root remounts detected across the session.
     * @member {Number} remountCount=0
     * @protected
     */
    remountCount = 0
    /**
     * Guard preventing overlapping session resets while flushing surface teardown.
     * @member {Boolean} resetting=false
     * @protected
     */
    resetting = false
    /**
     * Monotonic session epoch incremented on reset so stale in-flight step awaits discard safely.
     * @member {Number} sessionEpoch=0
     * @protected
     */
    sessionEpoch = 0
    /**
     * Guard preventing overlapping Live Copy blueprint spawns while dock layout or VDOM flushes.
     * @member {Boolean} spawning=false
     * @protected
     */
    spawning = false
    /**
     * Index of the next choreography step to run.
     * @member {Number} stepIndex=0
     * @protected
     */
    stepIndex = 0
    /**
     * Guard preventing overlapping step execution on rapid button clicks.
     * @member {Boolean} stepping=false
     * @protected
     */
    stepping = false
    /**
     * Ordered multi-agent choreography steps.
     * @member {Object[]} steps=[]
     * @protected
     */
    steps = []

    /**
     * @summary Appends one HTML-escaped row to the live Possession & Locks event tape store.
     * @param {Object} entry
     * @param {String} entry.kind
     * @param {String} entry.text
     * @param {String} entry.writer
     * @protected
     */
    appendTapeEntry({kind, text, writer}) {
        let tape = this.getPaneControl('inspector', 'event-tape');

        if (!tape?.store) {
            return
        }

        let seq     = ++this.logCounter,
            rawLine = `#${String(seq).padStart(2, '0')} [${String(writer).toUpperCase()} · ${String(kind).toUpperCase()}] ${String(text ?? '')}`;

        tape.store.add({
            cls : [`neo-example-glasshouse-tape-${kind}`, `neo-example-glasshouse-writer-${writer}`],
            id  : `ev-${seq}`,
            kind,
            text: StringUtil.escapeHtml(rawLine),
            writer
        })
    }

    /**
     * @summary Cleans up kernel locks, transaction stacks, and projector on destroy.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.kernel?.destroy();
        me.projector?.destroy();

        super.destroy(...args)
    }

    /**
     * @summary Runs the next scenario step and updates the Neural Link cockpit and permanence meter.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async executeNextStep() {
        let me = this;

        if (me.stepping || !me.kernel || me.stepIndex >= me.steps.length) {
            return null
        }

        let epoch = me.sessionEpoch,
            idx   = me.stepIndex,
            step  = me.steps[idx];

        me.stepping = true;

        try {
            let result = await me.kernel.runStep(step);

            if (me.isDestroyed || me.sessionEpoch !== epoch) {
                return null
            }

            me.stepIndex = idx + 1;

            if (me.stepIndex === 1) {
                me.initialRootRef = me.projector.getComponent('ops', 'root')
            } else {
                let currentRoot = me.projector.getComponent('ops', 'root');
                if (me.initialRootRef && currentRoot && currentRoot !== me.initialRootRef) {
                    me.remountCount++
                }
            }

            let banner = StringUtil.escapeHtml(String(step.summary || ''));

            if (step.kind === 'collision') {
                banner = result.outcome.blocked
                    ? `⛔ WriteGuard refused Gemini: <code>${StringUtil.escapeHtml(String(result.outcome.error || ''))}</code>`
                    : 'Unexpected: overlapping write was not blocked';

                me.appendTapeEntry({
                    kind  : result.outcome.blocked ? 'denied' : 'rpc',
                    text  : result.outcome.blocked ? result.outcome.error : 'Write admitted',
                    writer: step.writerKey
                })
            } else if (step.kind === 'release-lock') {
                me.appendTapeEntry({
                    kind  : 'release',
                    text  : `Released ${result.outcome.released} WriteGuard lease(s)`,
                    writer: step.writerKey
                })
            } else if (step.kind === 'neural-link') {
                me.appendTapeEntry({
                    kind  : 'rpc',
                    text  : `Committed tx '${step.txName}' (${step.ops.length} ops, lock ${step.releaseAfter ? 'released' : 'held'})`,
                    writer: step.writerKey
                })
            } else {
                me.appendTapeEntry({
                    kind  : 'a2ui',
                    text  : step.summary,
                    writer: step.writerKey
                })
            }

            await me.syncCockpit(banner, step.kind === 'collision' && result.outcome.blocked);
            return result
        } finally {
            if (me.sessionEpoch === epoch) {
                me.stepping = false
            }
        }
    }

    /**
     * @summary Resolves a named child inside a studio pane even while the pane is torn out.
     * @param {String} paneKey
     * @param {String} refName
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getPaneControl(paneKey, refName) {
        let workspace = this.getReference('workspace');
        return workspace?.getStudioPane(paneKey)?.getReference(refName) || this.getReference(refName) || null
    }

    /**
     * @summary Initializes the live `SurfaceProjector` + `PossessionKernel` and runs Step 1 on boot.
     * @param {String} [initialHash='']
     */
    async initStudio(initialHash='') {
        let me        = this,
            workspace = me.getReference('workspace'),
            host      = workspace?.getStudioPane('surface');

        if (!host) {
            return
        }

        me.projector = Neo.create(SurfaceProjector, {
            appName      : me.component.appName,
            hostContainer: host,
            idPrefix     : 'gh-studio',
            onAction     : ({action}) => {
                me.appendTapeEntry({
                    kind  : 'action',
                    text  : `Button triggered A2UI action '${action?.name || 'custom'}' on surface '${action?.target || 'ops'}'`,
                    writer: 'user'
                })
            }
        });

        me.kernel = Neo.create(PossessionKernel, {
            aiClient : AiClient,
            projector: me.projector
        });

        me.set({
            remountCount: 0,
            stepIndex   : 0,
            steps       : PossessionScenario.createDefaultSteps({idPrefix: 'gh-studio', rowCount: 2000, surfaceId: 'ops'})
        });

        let editor = me.getPaneControl('stream', 'jsonl-editor');
        editor && (editor.value = DEFAULT_PATCH_JSONL);

        let decoded = initialHash ? ArtifactCodec.decodeSession(initialHash) : {ok: false};

        if (decoded.ok) {
            let entry = me.kernel.applyA2ui('claude', decoded.session.jsonl);
            me.initialRootRef = me.projector.getComponent('ops', 'root');
            me.stepIndex      = 1;
            editor && (editor.value = decoded.session.jsonl);
            me.appendTapeEntry({
                kind  : 'a2ui',
                text  : `Restored shared URL session (${entry.appliedCount} envelopes)`,
                writer: 'claude'
            })
        } else {
            await me.executeNextStep()
        }

        await me.syncCockpit('Ready — 2,000-row live surface mounted via A2UI 1.0. Click <b>Play Choreography</b> or <b>Step 2/6</b>.')
    }

    /**
     * @summary Applies the JSONL stream currently in the Stream & Export editor in place.
     */
    async onApplyJsonl() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onApplyJsonl();
            return
        }

        let editor = me.getPaneControl('stream', 'jsonl-editor'),
            status = me.getPaneControl('stream', 'stream-status'),
            raw    = editor?.value || '';

        if (!me.kernel || me.resetting) {
            return
        }

        let entry = me.kernel.applyA2ui('claude', raw);

        if (me.initialRootRef && me.projector.getComponent('ops', 'root') !== me.initialRootRef) {
            me.remountCount++
        }

        let diagText = entry.diagnostics.length > 0
            ? ` · ${entry.diagnostics.length} diagnostic(s): line ${entry.diagnostics[0].line} — ${StringUtil.escapeHtml(String(entry.diagnostics[0].message || ''))}`
            : ' · 0 diagnostics · 0 remounts';

        status && (status.html = `Applied <b>${entry.appliedCount}</b> envelope(s)${diagText}`);

        me.appendTapeEntry({
            kind  : entry.diagnostics.length > 0 ? 'warn' : 'a2ui',
            text  : `Applied custom JSONL (${entry.appliedCount} ok, ${entry.diagnostics.length} diag)`,
            writer: 'claude'
        });

        await me.syncCockpit()
    }

    /**
     * @summary Exports the live mutated surface state as Neo's native `{modules, items}` JSON Blueprint.
     */
    onExportBlueprint() {
        let me = this.resolveStudioController();

        if (me !== this) {
            me.onExportBlueprint();
            return
        }

        if (me.resetting || !me.projector) {
            return
        }

        let snapshot = me.projector.getSurfaceSnapshot('ops', {includeLiveState: true});

        if (!snapshot) {
            return
        }

        let json   = ArtifactCodec.exportNeoBlueprint(snapshot),
            parsed = JSON.parse(json);

        me.setExportOutput({
            content   : json,
            label     : 'Exported Neo JSON Blueprint ({modules, items})',
            statusHtml: `Exported live Neo JSON Blueprint (<b>${json.length.toLocaleString('en-US')}</b> chars · <b>${parsed.modules.length}</b> modules · captured <code>${StringUtil.escapeHtml(parsed.meta.capturedAt.slice(11, 19))}Z</code>).`
        })
    }

    /**
     * @summary Exports the live recursive Neural Link `toJSON()` instance tree + `stateProvider.toJSON()`.
     */
    onExportLiveTree() {
        let me = this.resolveStudioController();

        if (me !== this) {
            me.onExportLiveTree();
            return
        }

        if (me.resetting || !me.projector) {
            return
        }

        let surface = me.projector.getSurface('ops');

        if (!surface?.surfaceContainer) {
            return
        }

        let json = ArtifactCodec.exportLiveInstanceTree(surface.surfaceContainer, {
            aiClient     : AiClient,
            stateProvider: surface.stateProvider
        });

        me.setExportOutput({
            content   : json,
            label     : 'Live Neural Link toJSON() Instance Tree',
            statusHtml: `Exported live <code>ComponentService#getComponentTree({lean: false})</code> + <code>stateProvider.toJSON()</code> (<b>${json.length.toLocaleString('en-US')}</b> chars).`
        })
    }

    /**
     * @summary Compiles the live projected surface (including live mutated state) into standalone `Neo.setupClass` ESM source.
     */
    onExportModule() {
        let me = this.resolveStudioController();

        if (me !== this) {
            me.onExportModule();
            return
        }

        if (me.resetting || !me.projector) {
            return
        }

        let snapshot = me.projector.getSurfaceSnapshot('ops', {includeLiveState: true});

        if (!snapshot) {
            return
        }

        let source = ArtifactCodec.exportNeoModule(snapshot, {
            className : 'GlassHouseExport.view.OpsSurface',
            symbolName: 'OpsSurface'
        });

        me.setExportOutput({
            content   : source,
            label     : 'Exported Neo.setupClass ESM Module (Live State)',
            statusHtml: `Exported runnable live-state ESM module (<b>${source.split('\n').length}</b> lines, <code>Neo.setupClass(OpsSurface)</code>).`
        })
    }

    /**
     * @summary Exports the live persistent `vdom` and `vnode` JSON trees via `ComponentService#getVdomVnode()`.
     */
    onExportVdomVnode() {
        let me = this.resolveStudioController();

        if (me !== this) {
            me.onExportVdomVnode();
            return
        }

        if (me.resetting || !me.projector) {
            return
        }

        let surface = me.projector.getSurface('ops');

        if (!surface?.surfaceContainer) {
            return
        }

        let json = ArtifactCodec.exportVdomVnode(surface.surfaceContainer, {
            aiClient: AiClient
        });

        me.setExportOutput({
            content   : json,
            label     : 'Live Persistent VDOM / VNode JSON Trees',
            statusHtml: `Exported live <code>ComponentService#getVdomVnode()</code> JSON trees (<b>${json.length.toLocaleString('en-US')}</b> chars).`
        })
    }

    /**
     * @summary Loads the malformed JSONL diagnostic test preset into the Stream editor.
     */
    onLoadMalformedPreset() {
        let me     = this.resolveStudioController(),
            editor = me.getPaneControl('stream', 'jsonl-editor');
        editor && (editor.value = MALFORMED_JSONL)
    }

    /**
     * @summary Loads the default incremental A2UI 1.0 patch preset into the Stream editor.
     */
    onLoadTelemetryPreset() {
        let me     = this.resolveStudioController(),
            editor = me.getPaneControl('stream', 'jsonl-editor');
        editor && (editor.value = DEFAULT_PATCH_JSONL)
    }

    /**
     * @summary Loads the A2UI v0.8 compatibility envelope preset into the Stream editor.
     */
    onLoadV08Preset() {
        let me     = this.resolveStudioController(),
            editor = me.getPaneControl('stream', 'jsonl-editor');
        editor && (editor.value = V08_COMPAT_JSONL)
    }

    /**
     * @summary Plays all remaining multi-agent choreography steps sequentially with visible pacing.
     */
    async onPlayChoreography() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onPlayChoreography();
            return
        }

        if (me.playing || me.stepping || me.resetting || !me.kernel) {
            return
        }

        if (me.stepIndex >= me.steps.length) {
            await me.onResetSession()
        }

        let token = ++me.playToken;

        me.playing = true;

        try {
            while (me.playToken === token && me.stepIndex < me.steps.length && !me.isDestroyed) {
                await me.executeNextStep();

                if (me.playToken !== token || me.isDestroyed) {
                    break
                }

                if (me.stepIndex < me.steps.length) {
                    await me.timeout(380)
                }
            }
        } finally {
            if (me.playToken === token) {
                me.playing = false
            }
        }
    }

    /**
     * @summary Redoes Gemini's latest undone Neural Link transaction via `TransactionService`.
     */
    async onRedoGemini() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onRedoGemini();
            return
        }

        if (!me.kernel || me.resetting) {
            return
        }

        let entry = await me.kernel.redo('gemini');

        me.appendTapeEntry({
            kind  : entry.ok ? 'redo' : 'denied',
            text  : entry.ok ? 'Replayed Gemini remediation transaction atomically' : entry.error,
            writer: 'gemini'
        });

        await me.syncCockpit(entry.ok ? 'Redid Gemini transaction via <code>TransactionService</code>.' : StringUtil.escapeHtml(String(entry.error || '')))
    }

    /**
     * @summary Releases all active `WriteGuard` leases across writers.
     */
    async onReleaseLocks() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onReleaseLocks();
            return
        }

        if (me.resetting) {
            return
        }

        let released = me.kernel?.releaseAllLocks() || 0;

        me.appendTapeEntry({
            kind  : 'release',
            text  : `Manually released ${released} WriteGuard lease(s)`,
            writer: 'user'
        });

        await me.syncCockpit(`Released <b>${released}</b> active WriteGuard lease(s).`)
    }

    /**
     * @summary Cancels any running playback, resets locks, transaction stacks, event tape, and re-projects the initial surface.
     */
    async onResetSession() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onResetSession();
            return
        }

        let tape = me.getPaneControl('inspector', 'event-tape');

        if (me.resetting || !me.kernel || !me.projector) {
            return
        }

        me.resetting = true;
        me.playToken++;
        let epoch   = ++me.sessionEpoch;
        me.playing  = false;
        me.spawning = false;
        me.stepping = false;

        try {
            let workspace = me.getReference('workspace');

            if (workspace?.dockModel?.items?.liveCopy) {
                let closeDescriptor = {itemId: 'liveCopy', operation: 'closeItem'},
                    closeResult     = workspace.applyDockZoneOperation(closeDescriptor);

                if (!closeResult.errors.length) {
                    await workspace.onDockZoneDocumentChange({descriptor: closeDescriptor, document: closeResult.document, source: workspace})
                }
            }

            if (me.isDestroyed || me.sessionEpoch !== epoch) {
                return
            }

            me.kernel.releaseAllLocks();
            Object.values(PossessionScenario.WRITERS).forEach(({agentId, sessionId}) => {
                AiClient.transactionService?.sweep?.({id: {agentId, sessionId}})
            });

            me.projector.applyEnvelope({kind: 'deleteSurface', surfaceId: 'ops'});
            tape?.store?.clear();

            // Flush the removed surface's VDOM/DOM teardown before recreating fresh instances with identical deterministic IDs.
            if (me.projector.hostContainer?.mounted) {
                await me.projector.hostContainer.promiseUpdate()
            }

            if (me.isDestroyed || me.sessionEpoch !== epoch) {
                return
            }

            me.steps        = PossessionScenario.createDefaultSteps({idPrefix: 'gh-studio', rowCount: 2000, surfaceId: 'ops'});
            me.stepIndex    = 0;
            me.remountCount = 0;

            await me.executeNextStep();
            await me.syncCockpit('Session reset — 2,000-row live surface ready for possession.')
        } finally {
            me.resetting = false
        }
    }

    /**
     * @summary Encodes the active JSONL stream into a portable `#session=...` URL hash.
     */
    onShareUrl() {
        let me = this.resolveStudioController();

        if (me !== this) {
            me.onShareUrl();
            return
        }

        let editor  = me.getPaneControl('stream', 'jsonl-editor'),
            jsonl   = editor?.value || DEFAULT_PATCH_JSONL,
            encoded = ArtifactCodec.encodeSession({jsonl, title: 'The Glass House Session'}),
            hash    = `#session=${encoded}`;

        me.setExportOutput({
            content   : hash,
            label     : 'Portable #session= Share Hash',
            statusHtml: `Encoded portable share hash (<b>${hash.length}</b> chars) — append to page URL to restore.`
        })
    }

    /**
     * @summary Exports the latest live JSON Blueprint and rehydrates a fresh live copy side by side
     * in a dockable, tear-out-capable pane right beside the original surface.
     */
    async onSpawnLiveCopy() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onSpawnLiveCopy();
            return
        }

        if (me.resetting || me.spawning || !me.projector) {
            return
        }

        let workspace = me.getReference('workspace'),
            snapshot  = me.projector.getSurfaceSnapshot('ops', {includeLiveState: true});

        if (!workspace || !snapshot) {
            return
        }

        let epoch   = me.sessionEpoch;
        me.spawning = true;

        try {
            let blueprintJson = ArtifactCodec.exportNeoBlueprint(snapshot);

            me.setExportOutput({
                content   : blueprintJson,
                label     : 'Exported Neo JSON Blueprint ({modules, items})',
                statusHtml: 'Rehydrating fresh Live Copy beside the original surface…'
            });

            let surfaceTabsId = WorkspaceDocument.findContainingTabsId(workspace.dockModel, 'surface'),
                splitTarget   = surfaceTabsId ? {
                    edge        : 'right',
                    operation   : 'splitNode',
                    orientation : 'horizontal',
                    sizes       : [0.5, 0.5],
                    targetNodeId: surfaceTabsId
                } : undefined;

            if (!workspace.dockModel?.items?.liveCopy) {
                let openResult = await workspace.openPane('liveCopy', splitTarget);

                if (openResult?.errors?.length > 0 || me.isDestroyed || me.sessionEpoch !== epoch) {
                    return
                }
            } else if (!WorkspaceDocument.findContainingTabsId(workspace.dockModel, 'liveCopy') && splitTarget) {
                let descriptor  = {...splitTarget, itemId: 'liveCopy'},
                    splitResult = workspace.applyDockZoneOperation(descriptor);

                if (splitResult.errors.length > 0) {
                    return
                }

                await workspace.onDockZoneDocumentChange({descriptor, document: splitResult.document, source: workspace});

                if (me.isDestroyed || me.sessionEpoch !== epoch) {
                    return
                }
            }

            let liveCopyPane = workspace.getStudioPane('liveCopy');

            if (!liveCopyPane || liveCopyPane.isDestroyed) {
                return
            }

            if (liveCopyPane.items?.length > 0) {
                liveCopyPane.removeAll(true);

                if (liveCopyPane.mounted) {
                    await liveCopyPane.promiseUpdate()
                }
            }

            if (me.isDestroyed || me.sessionEpoch !== epoch || liveCopyPane.isDestroyed) {
                return
            }

            let prepared = ArtifactCodec.prepareBlueprintForMount(blueprintJson, {
                appName           : liveCopyPane.appName || me.component.appName,
                gridCellRenderer  : SurfaceProjector.escapeCellRenderer,
                gridStatusRenderer: SurfaceProjector.statusCellRenderer
            });

            liveCopyPane.add(prepared.items);

            me.appendTapeEntry({
                kind  : 'a2ui',
                text  : `Spawned side-by-side Live Copy from JSON Blueprint (${prepared.modules.length} modules, ${blueprintJson.length} chars)`,
                writer: 'user'
            });

            me.setExportOutput({
                content   : blueprintJson,
                label     : 'Exported Neo JSON Blueprint ({modules, items})',
                statusHtml: `Spawned fresh <b>Live Copy</b> beside the original from exported JSON Blueprint (<b>${blueprintJson.length.toLocaleString('en-US')}</b> chars · tear it out to compare across windows).`
            })
        } finally {
            if (me.sessionEpoch === epoch) {
                me.spawning = false
            }
        }
    }

    /**
     * @summary Advances the multi-agent possession choreography by exactly one deterministic step.
     */
    async onStepNext() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onStepNext();
            return
        }

        if (me.playing || me.stepping || me.resetting) {
            return
        }

        await me.executeNextStep()
    }

    /**
     * @summary Boots the studio once the dock workspace finishes materializing its initial panes.
     */
    async onStudioReady() {
        await this.initStudio(this.component?.initialHash || '')
    }

    /**
     * @summary Undoes Gemini's latest committed Neural Link transaction via `TransactionService`.
     */
    async onUndoGemini() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onUndoGemini();
            return
        }

        if (!me.kernel || me.resetting) {
            return
        }

        let entry = await me.kernel.undo('gemini');

        me.appendTapeEntry({
            kind  : entry.ok ? 'undo' : 'denied',
            text  : entry.ok ? 'Undid Gemini remediation transaction atomically' : entry.error,
            writer: 'gemini'
        });

        await me.syncCockpit(entry.ok ? 'Undid Gemini transaction via <code>TransactionService</code>.' : StringUtil.escapeHtml(String(entry.error || '')))
    }

    /**
     * @summary Undoes GPT's latest committed Neural Link transaction via `TransactionService`.
     */
    async onUndoGpt() {
        let me = this.resolveStudioController();

        if (me !== this) {
            await me.onUndoGpt();
            return
        }

        if (!me.kernel || me.resetting) {
            return
        }

        let entry = await me.kernel.undo('gpt');

        me.appendTapeEntry({
            kind  : entry.ok ? 'undo' : 'denied',
            text  : entry.ok ? 'Undid GPT triage transaction atomically' : entry.error,
            writer: 'gpt'
        });

        await me.syncCockpit(entry.ok ? 'Undid GPT transaction via <code>TransactionService</code>.' : StringUtil.escapeHtml(String(entry.error || '')))
    }

    /**
     * @summary Resolves the primary studio controller when a handler fires inside a torn-out pane window.
     * @returns {Neo.examples.dashboard.glassHouse.ViewportController}
     * @protected
     */
    resolveStudioController() {
        let host = this.delegateTo;
        return host && !host.isDestroyed ? host : this
    }

    /**
     * @summary Updates the Stream pane's export output label, textarea payload, and status banner in one step.
     * @param {Object} data
     * @param {String} data.content
     * @param {String} data.label
     * @param {String} data.statusHtml
     * @protected
     */
    setExportOutput({content, label, statusHtml}) {
        let output = this.getPaneControl('stream', 'export-output'),
            status = this.getPaneControl('stream', 'stream-status');

        if (output) {
            output.set({
                labelText: label,
                value    : content
            })
        }

        status && (status.html = statusHtml)
    }

    /**
     * @summary Refreshes header pills, writer cards, lock banner, and TransactionService undo/redo buttons.
     * @param {String} [bannerHtml]
     * @param {Boolean} [isCollision=false]
     * @protected
     */
    async syncCockpit(bannerHtml, isCollision=false) {
        let me            = this,
            locks         = me.kernel?.getHeldLocks() || [],
            geminiStack   = me.kernel ? await me.kernel.listTransactions('gemini') : {committed: [], redo: []},
            gptStack      = me.kernel ? await me.kernel.listTransactions('gpt')    : {committed: [], redo: []},
            permPill      = me.getReference('permanence-pill'),
            lockPill      = me.getReference('lock-pill'),
            stepBtn       = me.getReference('step-btn'),
            writerStrip   = me.getPaneControl('inspector', 'writer-strip'),
            lockBanner    = me.getPaneControl('inspector', 'lock-banner'),
            undoGeminiBtn = me.getPaneControl('inspector', 'undo-gemini-btn'),
            redoGeminiBtn = me.getPaneControl('inspector', 'redo-gemini-btn'),
            undoGptBtn    = me.getPaneControl('inspector', 'undo-gpt-btn'),
            releaseBtn    = me.getPaneControl('inspector', 'release-locks-btn');

        permPill && (permPill.text = `Remounts: ${me.remountCount}`);

        if (lockPill) {
            let owners = [...new Set(locks.map(lock => lock.agentId))];
            lockPill.text = isCollision
                ? 'Refused: gemini → gpt'
                : owners.length > 0 ? `Locked: ${owners.join(', ')}` : 'Locks: 0';
            lockPill.toggleCls('neo-example-glasshouse-pill-alert', isCollision || owners.length > 0)
        }

        if (stepBtn) {
            stepBtn.text     = me.stepIndex < me.steps.length ? `Step ${me.stepIndex + 1}/${me.steps.length}` : 'Done';
            stepBtn.disabled = me.stepIndex >= me.steps.length
        }

        if (writerStrip) {
            let lockedAgents = new Set(locks.map(lock => lock.agentId));
            writerStrip.html = ['claude', 'gpt', 'gemini'].map(key => {
                let writer = PossessionScenario.WRITERS[key],
                    locked = lockedAgents.has(writer.agentId);
                return `<div class="neo-example-glasshouse-writer-card neo-example-glasshouse-card-${writer.agentId}${locked ? ' is-locked' : ''}">` +
                    `<strong>${writer.label}</strong><span>${writer.role}</span><em>${locked ? 'LOCKED' : 'idle'}</em></div>`
            }).join('')
        }

        if (lockBanner && bannerHtml) {
            lockBanner.html = bannerHtml;
            lockBanner.toggleCls('neo-example-glasshouse-lock-denied', isCollision)
        }

        if (undoGeminiBtn) {
            undoGeminiBtn.text     = `Undo Gemini (${geminiStack.committed.length})`;
            undoGeminiBtn.disabled = geminiStack.committed.length === 0
        }

        if (redoGeminiBtn) {
            redoGeminiBtn.text     = `Redo Gemini (${geminiStack.redo.length})`;
            redoGeminiBtn.disabled = geminiStack.redo.length === 0
        }

        if (undoGptBtn) {
            undoGptBtn.text     = `Undo GPT (${gptStack.committed.length})`;
            undoGptBtn.disabled = gptStack.committed.length === 0
        }

        if (releaseBtn) {
            releaseBtn.disabled = locks.length === 0
        }
    }
}

export default Neo.setupClass(ViewportController);
