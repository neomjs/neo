import {setup} from '../../../../setup.mjs';

const appName = 'GlassHouseEngineUnitTest';

setup({
    neoConfig: {
        allowAiClientInTests: true,
        unitTestMode        : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {execFileSync}     from 'node:child_process';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
import AiClient           from '../../../../../../src/ai/Client.mjs';
import Container          from '../../../../../../src/container/Base.mjs';
import A2uiProtocol       from '../../../../../../examples/dashboard/glassHouse/engine/A2uiProtocol.mjs';
import ArtifactCodec      from '../../../../../../examples/dashboard/glassHouse/engine/ArtifactCodec.mjs';
import PossessionKernel   from '../../../../../../examples/dashboard/glassHouse/engine/PossessionKernel.mjs';
import PossessionScenario from '../../../../../../examples/dashboard/glassHouse/engine/PossessionScenario.mjs';
import SurfaceProjector   from '../../../../../../examples/dashboard/glassHouse/engine/SurfaceProjector.mjs';

test.describe('Glass House Engine (#23508)', () => {
    let addedCanvasStub    = false,
        addedDomEventsStub = false,
        hostContainer, kernel, projector, protocol;

    test.beforeAll(() => {
        const main   = Neo.ns('Neo.main', true);
        const worker = Neo.ns('Neo.worker', true);

        if (!main.DomEvents) {
            main.DomEvents = {
                registerDisabledInputChars() {},
                unregisterDisabledInputChars() {}
            };
            addedDomEventsStub = true
        }

        if (!worker.Canvas) {
            worker.Canvas = {
                async loadModule() {}
            };
            addedCanvasStub = true
        }
    });

    test.afterAll(() => {
        if (addedDomEventsStub && Neo.main?.DomEvents) {
            delete Neo.main.DomEvents
        }

        if (addedCanvasStub && Neo.worker?.Canvas) {
            delete Neo.worker.Canvas
        }
    });

    test.beforeEach(() => {
        protocol      = Neo.create(A2uiProtocol);
        hostContainer = Neo.create(Container, {
            appName,
            id: `gh-test-host-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        });
        projector     = Neo.create(SurfaceProjector, {
            appName,
            hostContainer,
            idPrefix: `gh-ut-${Math.random().toString(36).slice(2, 7)}`,
            protocol
        });
        kernel        = Neo.create(PossessionKernel, {
            aiClient: AiClient,
            projector
        });
    });

    test.afterEach(() => {
        kernel?.releaseAllLocks();
        Object.values(PossessionScenario.WRITERS).forEach(({agentId, sessionId}) => {
            AiClient.transactionService?.clear?.({id: {agentId, sessionId}})
        });
        projector?.destroy();
        hostContainer?.destroy(true)
    });

    test('AC-1: parses A2UI 1.0 + v0.8 JSONL, resolves RFC 6901 ~0/~1 pointers, @path/@call/@catalogId, and emits non-throwing diagnostics', () => {
        const stream = [
            JSON.stringify({version: '1.0', createSurface: {surfaceId: 's1', catalogId: A2uiProtocol.CATALOG_BASIC, root: 'root'}}),
            '{not valid json at all',
            JSON.stringify({version: '1.0', unknownEnvelope: {surfaceId: 's1'}}),
            JSON.stringify({version: '1.0', createSurface: {surfaceId: ''}}),
            JSON.stringify({
                version         : '1.0',
                updateComponents: {
                    surfaceId : 's1',
                    components: [
                        {id: 'title', component: 'Text', text: {'@path': '/kpi/rate~1sec/tilde~0key'}},
                        {id: 'grid',  component: 'Grid', '@catalogId': 'neo', rows: {'@path': '/rows'}}
                    ]
                }
            }),
            JSON.stringify({
                beginRendering: {surfaceId: 's08', root: 'legacy-root'}
            }),
            JSON.stringify({
                surfaceUpdate: {
                    surfaceId : 's08',
                    components: [{id: 'legacy-text', component: {Text: {text: {literalString: 'Hello v0.8'}}}}]
                }
            }),
            JSON.stringify({
                dataModelUpdate: {
                    surfaceId: 's08',
                    path     : '/legacy',
                    contents : [
                        {key: 'name',   valueString: 'Legacy'},
                        {key: 'count',  valueNumber: 42},
                        {key: 'active', valueBoolean: true},
                        {key: 'nested', valueMap: [{key: 'tier', valueString: 'gold'}]}
                    ]
                }
            }),
            JSON.stringify({version: '1.0', deleteSurface: {surfaceId: 's08'}})
        ].join('\n');

        const {diagnostics, envelopes} = protocol.parseJsonl(stream);

        expect(diagnostics).toHaveLength(3);
        expect(diagnostics[0].line).toBe(2);
        expect(diagnostics[1].line).toBe(3);
        expect(diagnostics[2].line).toBe(4);

        expect(envelopes).toHaveLength(6);
        expect(envelopes[0]).toMatchObject({kind: 'createSurface', surfaceId: 's1', version: '1.0'});
        expect(envelopes[1].components[0]).toMatchObject({catalogId: A2uiProtocol.CATALOG_BASIC, id: 'title', type: 'Text'});
        expect(envelopes[1].components[1]).toMatchObject({catalogId: 'neo', id: 'grid', type: 'Grid'});
        expect(envelopes[2]).toMatchObject({kind: 'createSurface', rootId: 'legacy-root', surfaceId: 's08', version: '0.8'});
        expect(envelopes[3].components[0]).toMatchObject({id: 'legacy-text', props: {text: {literalString: 'Hello v0.8'}}, type: 'Text'});
        expect(envelopes[4]).toMatchObject({
            kind     : 'updateDataModel',
            path     : '/legacy',
            surfaceId: 's08',
            value    : {active: true, count: 42, name: 'Legacy', nested: {tier: 'gold'}}
        });
        expect(envelopes[5]).toMatchObject({kind: 'deleteSurface', surfaceId: 's08'});

        // RFC 6901 ~0 / ~1 escaping, immutability, and deletion semantics
        const original = {kpi: {'rate/sec': {'tilde~key': 98.5}}, metrics: {price: 1250, ratio: 0.994}};
        const updated  = protocol.setPointer(original, '/kpi/rate~1sec/tilde~0key', 104.25);

        expect(protocol.getPointer(original, '/kpi/rate~1sec/tilde~0key')).toBe(98.5);
        expect(protocol.getPointer(updated,  '/kpi/rate~1sec/tilde~0key')).toBe(104.25);

        const removed = protocol.setPointer(updated, '/kpi/rate~1sec/tilde~0key', undefined);
        expect(protocol.getPointer(removed, '/kpi/rate~1sec/tilde~0key')).toBeUndefined();

        expect(protocol.resolveValue({'@path': '/kpi/rate~1sec/tilde~0key'}, updated)).toBe(104.25);
        expect(protocol.resolveValue({'@call': 'formatCurrency', args: {currency: 'USD', locale: 'en-US', value: {'@path': '/metrics/price'}}}, updated)).toBe('$1,250.00');
        expect(protocol.resolveValue({'@call': 'formatPercent',  args: {locale: 'en-US', value: {'@path': '/metrics/ratio'}}}, updated)).toBe('99.4%');
        expect(protocol.resolveValue({'@call': 'upper',          args: {value: 'glass house'}}, updated)).toBe('GLASS HOUSE')
    });

    test('AC-2: projects mixed Basic + Neo Enterprise components and updates in place with full object permanence', () => {
        const actions = [];

        projector.onAction = payload => actions.push(payload);

        const rows      = PossessionScenario.createTelemetryRows(25);
        const envelopes = PossessionScenario.createInitialEnvelopes({rows, surfaceId: 'ops'});
        const applied   = projector.applyJsonl(envelopes);

        expect(applied.diagnostics).toHaveLength(0);
        expect(applied.appliedCount).toBe(3);

        const
            rootBefore      = projector.getComponent('ops', 'root'),
            headlineBefore  = projector.getComponent('ops', 'headline'),
            summaryBefore   = projector.getComponent('ops', 'summary-text'),
            badgeBefore     = projector.getComponent('ops', 'status-badge'),
            noteFieldBefore = projector.getComponent('ops', 'note-field'),
            numFieldBefore  = projector.getComponent('ops', 'threshold-field'),
            checkBefore     = projector.getComponent('ops', 'autobalance-check'),
            buttonBefore    = projector.getComponent('ops', 'rebalance-btn'),
            sparkBefore     = projector.getComponent('ops', 'latency-spark'),
            gridBefore      = projector.getComponent('ops', 'telemetry-grid'),
            surface         = projector.getSurface('ops');

        expect(rootBefore.className).toBe('Neo.container.Base');
        expect(headlineBefore.text).toBe('Live Telemetry Control Surface');
        expect(badgeBefore.className).toBe('Neo.component.StatusBadge');
        expect(badgeBefore.state).toBe('info');
        expect(numFieldBefore.className).toBe('Neo.form.field.Number');
        expect(numFieldBefore.value).toBe(40);
        expect(checkBefore.checked).toBe(true);
        expect(sparkBefore.values).toEqual([12, 15, 19, 28, 36, 42, 39, 41]);
        expect(gridBefore.className).toBe('Neo.grid.Container');
        expect(gridBefore.store.count).toBe(25);
        expect(surface.stateProvider.getData('controls.thresholdMs')).toBe(40);

        // User types an unsaved draft into TextField before live agent updates arrive.
        noteFieldBefore.value = 'Unsaved operator note';

        // Trigger Button action seam.
        buttonBefore.handler();
        expect(actions).toHaveLength(1);
        expect(actions[0].action).toEqual({name: 'rebalance', target: 'ops'});

        // Apply incremental updateComponents + updateDataModel patching unrelated siblings + grid store.
        projector.applyJsonl([
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'ops',
                    components: [
                        {id: 'headline', component: 'Text', text: 'Patched In Place'},
                        {id: 'note-field', component: 'TextField', placeholder: 'Still intact'}
                    ]
                }
            },
            {
                version        : '1.0',
                updateDataModel: {
                    path     : '/metrics/summary',
                    surfaceId: 'ops',
                    value    : 'Updated summary without remount'
                }
            },
            {
                version        : '1.0',
                updateDataModel: {
                    path     : '/rows',
                    surfaceId: 'ops',
                    value    : PossessionScenario.createTelemetryRows(12)
                }
            }
        ]);

        // Exact JS object identity (===) preserved across all existing instances.
        expect(projector.getComponent('ops', 'root')).toBe(rootBefore);
        expect(projector.getComponent('ops', 'headline')).toBe(headlineBefore);
        expect(projector.getComponent('ops', 'summary-text')).toBe(summaryBefore);
        expect(projector.getComponent('ops', 'status-badge')).toBe(badgeBefore);
        expect(projector.getComponent('ops', 'note-field')).toBe(noteFieldBefore);
        expect(projector.getComponent('ops', 'threshold-field')).toBe(numFieldBefore);
        expect(projector.getComponent('ops', 'telemetry-grid')).toBe(gridBefore);

        expect(headlineBefore.text).toBe('Patched In Place');
        expect(summaryBefore.text).toBe('Updated summary without remount');
        expect(surface.stateProvider.getData('metrics.summary')).toBe('Updated summary without remount');
        expect(noteFieldBefore.value).toBe('Unsaved operator note');
        expect(gridBefore.store.count).toBe(12);

        // deleteSurface cleans up cleanly.
        const deleted = projector.applyEnvelope({kind: 'deleteSurface', surfaceId: 'ops'});
        expect(deleted.deleted).toBe(true);
        expect(projector.getSurface('ops')).toBeNull()
    });

    test('AC-3: drives real Neo.ai.Client#handleRequest with zero WebSocket, real WriteGuard lock contention, and atomic TransactionService undo/redo', async () => {
        expect(AiClient.socket).toBeNull();

        const steps = PossessionScenario.createDefaultSteps({
            idPrefix : projector.idPrefix,
            rowCount : 80,
            surfaceId: 'ops'
        });

        const results = await kernel.runScenario(steps);

        expect(results).toHaveLength(6);

        // Step 1: A2UI scaffold
        expect(results[0].outcome.ok).toBe(true);
        const headline  = projector.getComponent('ops', 'headline');
        const badge     = projector.getComponent('ops', 'status-badge');
        const threshold = projector.getComponent('ops', 'threshold-field');

        // Step 2: GPT transaction committed and retained WriteGuard lease
        expect(results[1].outcome.committed).toBe(true);
        expect(results[1].outcome.opEntries[0].result.data.controls.thresholdMs).toBe(40);

        // Step 3: Gemini overlapping write was GENUINELY refused by real WriteGuard
        expect(results[2].outcome.ok).toBe(false);
        expect(results[2].outcome.blocked).toBe(true);
        expect(results[2].outcome.error).toContain('Write denied');
        expect(results[2].outcome.error).toContain('gpt');
        expect(results[2].outcome.heldLocks.some(lock => lock.agentId === 'gpt')).toBe(true);

        // Step 4: GPT released lock
        expect(results[3].outcome.released).toBeGreaterThanOrEqual(1);

        // Step 5: Gemini acquired freed subtree and committed remediation
        expect(results[4].outcome.committed).toBe(true);
        expect(headline.text).toBe('Cluster Stabilized — Worker Pool Rebalanced');
        expect(badge.state).toBe('success');
        expect(threshold.value).toBe(25);

        // Step 6: A2UI incremental patch updated summary in place
        expect(projector.getComponent('ops', 'summary-text').text).toBe('2,000 live telemetry rows · 0 remounts · p99 14ms');

        // TransactionService stack inspection + real atomic undo & redo for Gemini
        const beforeUndo = await kernel.listTransactions('gemini');
        expect(beforeUndo.committed).toHaveLength(1);
        expect(beforeUndo.committed[0].opCount).toBe(4);

        const undoEntry = await kernel.undo('gemini');
        expect(undoEntry.ok).toBe(true);
        expect(undoEntry.result.undone).toBe(true);
        expect(headline.text).toBe('Incident Triage — eu-central p99 elevated');
        expect(badge.state).toBe('alert');
        expect(threshold.value).toBe(40);

        const redoEntry = await kernel.redo('gemini');
        expect(redoEntry.ok).toBe(true);
        expect(redoEntry.result.redone).toBe(true);
        expect(headline.text).toBe('Cluster Stabilized — Worker Pool Rebalanced');
        expect(badge.state).toBe('success');
        expect(threshold.value).toBe(25);

        // Still zero WebSocket transport touched.
        expect(AiClient.socket).toBeNull()
    });

    test('AC-4: round-trips portable URL-safe sessions and exports syntactically valid Neo.setupClass ESM source', () => {
        const envelopes = PossessionScenario.createInitialEnvelopes({
            rows     : PossessionScenario.createTelemetryRows(5),
            surfaceId: 'export-demo'
        });
        const jsonl = envelopes.map(env => JSON.stringify(env)).join('\n');

        const encoded = ArtifactCodec.encodeSession({
            jsonl,
            meta : {writers: ['claude', 'gpt', 'gemini']},
            title: 'The Glass House — 🏛️ Demo'
        });

        expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);

        const decoded = ArtifactCodec.decodeSession(`#session=${encoded}`);
        expect(decoded.ok).toBe(true);
        expect(decoded.session.title).toBe('The Glass House — 🏛️ Demo');
        expect(decoded.session.jsonl).toBe(jsonl);
        expect(decoded.session.meta).toEqual({writers: ['claude', 'gpt', 'gemini']});

        // Graceful non-throwing failure on malformed/empty hashes.
        expect(ArtifactCodec.decodeSession('').ok).toBe(false);
        expect(ArtifactCodec.decodeSession('!!!not-valid-base64!!!').ok).toBe(false);

        // Project and export standalone ESM Neo component module.
        projector.applyJsonl(jsonl);
        const snapshot = projector.getSurfaceSnapshot('export-demo');
        const source   = ArtifactCodec.exportNeoModule(snapshot, {
            className : 'DemoApp.view.OpsSurface',
            symbolName: 'OpsSurface'
        });

        expect(source).toContain('export default Neo.setupClass(OpsSurface);');
        expect(source).toContain("className: 'DemoApp.view.OpsSurface'");
        expect(source).toContain("import Grid from 'neo.mjs/src/grid/Container.mjs';");
        expect(source).toContain("import StatusBadge from 'neo.mjs/src/component/StatusBadge.mjs';");

        // Verify exported ESM source passes Node's native V8 ESM syntax parser.
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: source,
            stdio: ['pipe', 'pipe', 'pipe']
        })
    })
});
