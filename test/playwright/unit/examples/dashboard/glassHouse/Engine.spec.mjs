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
import * as acorn         from 'acorn';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
import AiClient           from '../../../../../../src/ai/Client.mjs';
import Container          from '../../../../../../src/container/Base.mjs';
import GridRow            from '../../../../../../src/grid/Row.mjs';
import A2uiProtocol       from '../../../../../../examples/dashboard/glassHouse/engine/A2uiProtocol.mjs';
import ArtifactCodec      from '../../../../../../examples/dashboard/glassHouse/engine/ArtifactCodec.mjs';
import PossessionKernel   from '../../../../../../examples/dashboard/glassHouse/engine/PossessionKernel.mjs';
import PossessionScenario from '../../../../../../examples/dashboard/glassHouse/engine/PossessionScenario.mjs';
import SurfaceProjector   from '../../../../../../examples/dashboard/glassHouse/engine/SurfaceProjector.mjs';
import ViewportController from '../../../../../../examples/dashboard/glassHouse/ViewportController.mjs';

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
        kernel?.destroy();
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
        const updated  = protocol.setPointer({data: original, pointer: '/kpi/rate~1sec/tilde~0key', value: 104.25});

        expect(protocol.getPointer(original, '/kpi/rate~1sec/tilde~0key')).toBe(98.5);
        expect(protocol.getPointer(updated,  '/kpi/rate~1sec/tilde~0key')).toBe(104.25);

        const removed = protocol.setPointer({data: updated, pointer: '/kpi/rate~1sec/tilde~0key', value: undefined});
        expect(protocol.getPointer(removed, '/kpi/rate~1sec/tilde~0key')).toBeUndefined();

        expect(protocol.resolveValue({dataModel: updated, value: {'@path': '/kpi/rate~1sec/tilde~0key'}})).toBe(104.25);
        expect(protocol.resolveValue({dataModel: updated, value: {'@call': 'formatCurrency', args: {currency: 'USD', locale: 'en-US', value: {'@path': '/metrics/price'}}}})).toBe('$1,250.00');
        expect(protocol.resolveValue({dataModel: updated, value: {'@call': 'formatPercent',  args: {locale: 'en-US', value: {'@path': '/metrics/ratio'}}}})).toBe('99.4%');
        expect(protocol.resolveValue({dataModel: updated, value: {'@call': 'upper',          args: {value: 'glass house'}}})).toBe('GLASS HOUSE')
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
        expect(source).toContain('className: "DemoApp.view.OpsSurface"');
        expect(source).toContain("import Grid from 'neo.mjs/src/grid/Container.mjs';");
        expect(source).toContain("import StatusBadge from 'neo.mjs/src/component/StatusBadge.mjs';");

        // Verify exported ESM source passes Node's native V8 ESM syntax parser.
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: source,
            stdio: ['pipe', 'pipe', 'pipe']
        })
    });

    test('enforces RFC 6901 §4 ("", "/", "-", strict array indices) and blocks prototype-chain pollution + unbounded v0.8 nesting', () => {
        // RFC 6901 §4: "" addresses whole document; "/" addresses the "" key
        const doc = {'': 'empty-key-value', items: ['a', 'b'], nested: {count: 1}};
        expect(protocol.getPointer(doc, '')).toBe(doc);
        expect(protocol.getPointer(doc, '/')).toBe('empty-key-value');

        const setEmptyKey = protocol.mutatePointer({data: doc, pointer: '/', value: 'replaced-empty'});
        expect(setEmptyKey.ok).toBe(true);
        expect(setEmptyKey.data['']).toBe('replaced-empty');
        expect(setEmptyKey.data.nested.count).toBe(1);

        // "-" appends on set and refuses on delete without splicing index 0
        const appended = protocol.mutatePointer({data: doc, pointer: '/items/-', value: 'c'});
        expect(appended.ok).toBe(true);
        expect(appended.data.items).toEqual(['a', 'b', 'c']);
        expect(Object.hasOwn(appended.data.items, '-')).toBe(false);

        const badDashDelete = protocol.mutatePointer({data: doc, pointer: '/items/-', value: undefined});
        expect(badDashDelete.ok).toBe(false);
        expect(badDashDelete.diagnostic).toBeTruthy();
        expect(badDashDelete.data.items).toEqual(['a', 'b']);

        // Invalid array index tokens ("01", "foo", "-1") fail cleanly
        for (const bad of ['/items/01', '/items/foo', '/items/-1']) {
            expect(protocol.getPointer(doc, bad)).toBeUndefined();
            const badSet = protocol.mutatePointer({data: doc, pointer: bad, value: 'x'});
            expect(badSet.ok).toBe(false);
            expect(badSet.diagnostic).toBeTruthy();
            expect(badSet.data.items).toEqual(['a', 'b'])
        }

        // Valid index deletion splices exact slot
        const delZero = protocol.mutatePointer({data: doc, pointer: '/items/0', value: undefined});
        expect(delZero.ok).toBe(true);
        expect(delZero.data.items).toEqual(['b']);

        // Prototype-chain set and delete through parseJsonl + direct mutatePointer leave Object.prototype untouched
        expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
        const setProto = protocol.mutatePointer({data: {}, pointer: '/__proto__/polluted', value: 'pwn'});
        expect(setProto.ok).toBe(false);
        expect(setProto.diagnostic).toBeTruthy();
        expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);

        const delProto = protocol.mutatePointer({data: {}, pointer: '/__proto__/toString', value: undefined});
        expect(delProto.ok).toBe(false);
        expect(delProto.diagnostic).toBeTruthy();
        expect(typeof ({}).toString).toBe('function');

        expect(protocol.getPointer({}, '/toString')).toBeUndefined();
        expect(protocol.getPointer({}, '/constructor/prototype')).toBeUndefined();
        expect(protocol.resolveValue({dataModel: {}, value: {'@path': '/toString'}})).toBeUndefined();

        const protoStream = projector.applyJsonl([
            {version: '1.0', createSurface: {root: 'root', surfaceId: 'sec'}},
            {version: '1.0', updateDataModel: {path: '/__proto__/polluted', surfaceId: 'sec', value: 'yes'}}
        ]);
        expect(protoStream.diagnostics.length).toBeGreaterThanOrEqual(1);
        expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);

        // Deeply nested v0.8 contents emits a diagnostic instead of throwing RangeError
        let deep = [{key: 'leaf', valueString: 'end'}];
        for (let i = 0; i < 80; i++) {
            deep = [{key: `lvl${i}`, valueMap: deep}]
        }
        const deepParsed = protocol.parseJsonl({
            dataModelUpdate: {contents: deep, path: '/deep', surfaceId: 'sec'}
        });
        expect(deepParsed.diagnostics.length).toBeGreaterThanOrEqual(1);
        expect(deepParsed.diagnostics[0].message).toContain('max depth')
    });

    test('prevents ESM comment/literal injection in ArtifactCodec and escapes markup in projected Grid cells', () => {
        // Adversarial surfaceId with "*/" and className with "'" still parse to 1 class + 1 default export
        const adversarialSource = ArtifactCodec.exportNeoModule({
            components: [{id: 'root', props: {text: 'safe */ literal'}, type: 'Text'}],
            rootId    : 'root',
            surfaceId : 'evil */ globalThis.__injected = true; /*'
        }, {
            className : "Bad'; globalThis.__injected = true; //",
            symbolName: 'SafeExport'
        });

        const ast            = acorn.parse(adversarialSource, {ecmaVersion: 'latest', sourceType: 'module'});
        const nonImportNodes = ast.body.filter(node => node.type !== 'ImportDeclaration');

        expect(nonImportNodes.map(node => node.type)).toEqual(['ClassDeclaration', 'ExportDefaultDeclaration']);
        expect(adversarialSource).not.toContain("className: 'Bad'");
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: adversarialSource,
            stdio: ['pipe', 'pipe', 'pipe']
        });

        // Markup-bearing Grid row values reach the rendered GridRow cell VDOM escaped,
        // and untrusted stream-supplied column `renderer` configs are stripped.
        const unclosedXss = '<img src=x onerror=alert(1)';
        const fullXss     = '<img src=x onerror=alert(1)>';
        const entityText  = 'a > b & c < d';
        projector.applyJsonl([
            {version: '1.0', createSurface: {root: 'root', surfaceId: 'xss'}},
            {version: '1.0', updateDataModel: {path: '', surfaceId: 'xss', value: {rows: [{id: 'r1', latencyMs: 10, region: 'eu', service: unclosedXss, status: entityText}]}}},
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'xss',
                    components: [{
                        '@catalogId': 'neo',
                        columns     : [
                            {dataField: 'service', renderer: 'rawBypass', text: 'Service'},
                            {dataField: 'status',  renderer: 'rawBypass', text: 'Status'}
                        ],
                        component: 'Grid',
                        id       : 'root',
                        rows     : {'@path': '/rows'}
                    }]
                }
            }
        ]);

        const grid   = projector.getComponent('xss', 'root');
        const record = grid.store.getAt(0);
        expect(record.get('service')).toBe(unclosedXss);
        expect(grid.columns.get('service').renderer({value: fullXss})).toBe('&lt;img src=x onerror=alert(1)&gt;');
        grid.body.columnPositions.add([
            {dataField: 'service', width: 160, x: 0},
            {dataField: 'status',  width: 160, x: 160}
        ]);
        grid.body.cellPoolSize   = 4;
        grid.body.mountedColumns = [0, 1];

        const row = Neo.create(GridRow, {
            appName,
            parentId: grid.body.id,
            record,
            rowIndex: 0
        });

        row.createVdom(true, true);

        const serviceCell = row.vdom.cn.find(node => node?.data?.field === 'service');
        const statusCell  = row.vdom.cn.find(node => node?.data?.field === 'status');
        expect(serviceCell).toBeTruthy();
        expect(serviceCell.html).toBe('&lt;img src=x onerror=alert(1)');
        expect(serviceCell.html).not.toContain('<img');
        expect(statusCell).toBeTruthy();
        expect(statusCell.html).toBe('a &gt; b &amp; c &lt; d');
        row.destroy()
    });

    test('PossessionKernel halts on refused begin_transaction and destroy() releases leases and sweeps transactions', async () => {
        projector.applyJsonl(PossessionScenario.createInitialEnvelopes({
            rows     : PossessionScenario.createTelemetryRows(4),
            surfaceId: 'tx'
        }));

        const headlineId = `${projector.idPrefix}-tx-headline`;
        const headline   = projector.getComponent('tx', 'headline');

        // Pre-open a transaction for 'gpt' so a second begin_transaction is refused with {opened: false}
        const firstBegin = await kernel.executeRpc({method: 'begin_transaction', params: {name: 'already-open'}, writerKey: 'gpt'});
        expect(firstBegin.ok).toBe(true);
        expect(firstBegin.result.opened).toBe(true);

        const refused = await kernel.runTransaction({
            name     : 'nested-second',
            ops      : [{
                method: 'set_instance_properties',
                params: {id: headlineId, properties: {text: 'MUST NOT EXECUTE'}}
            }],
            writerKey: 'gpt'
        });

        expect(refused.committed).toBe(false);
        expect(refused.opEntries).toHaveLength(0);
        expect(headline.text).toBe('Live Telemetry Control Surface');

        // Abort open tx, run a committed tx + hold lock, then verify kernel.destroy() releases leases & sweeps stacks
        await kernel.executeRpc({method: 'abort_transaction', params: {}, writerKey: 'gpt'});
        const committed = await kernel.runTransaction({
            name        : 'real-tx',
            ops         : [{
                method: 'set_instance_properties',
                params: {id: headlineId, properties: {text: 'Committed text'}}
            }],
            releaseAfter: false,
            writerKey   : 'gpt'
        });

        expect(committed.committed).toBe(true);
        expect(kernel.getHeldLocks().some(lock => lock.agentId === 'gpt')).toBe(true);
        expect((await kernel.listTransactions('gpt')).committed).toHaveLength(1);

        kernel.destroy();

        expect(kernel.getHeldLocks().some(lock => lock.agentId === 'gpt')).toBe(false);
        const gptWriter  = PossessionScenario.WRITERS.gpt;
        const afterStack = AiClient.transactionService.stackOf({id: {agentId: gptWriter.agentId, sessionId: gptWriter.sessionId}});
        expect(afterStack.open).toBeNull();
        expect(afterStack.committed).toHaveLength(0)
    });

    test('projector removes dropped children, forgets destroyed descendants on type change, destroys detached instances, and unwraps v0.8 children', () => {
        // v0.8 explicitList projects real children; template emits diagnostic
        const v08 = projector.applyJsonl([
            {beginRendering: {root: 'v08-root', surfaceId: 'v08'}},
            {
                surfaceUpdate: {
                    surfaceId : 'v08',
                    components: [
                        {id: 'v08-root',  component: {Column: {children: {explicitList: ['v08-child', 'v08-tpl']}}}},
                        {id: 'v08-child', component: {Text: {text: {literalString: 'Inside v0.8 column'}}}},
                        {id: 'v08-tpl',   component: {Column: {children: {template: {componentId: 'item', dataBinding: '/items'}}}}}
                    ]
                }
            }
        ]);

        expect(v08.diagnostics.some(d => d.message.includes('children.template'))).toBe(true);
        const v08Root  = projector.getComponent('v08', 'v08-root');
        const v08Child = projector.getComponent('v08', 'v08-child');
        expect(v08Root.items).toContain(v08Child);
        expect(v08Child.text).toBe('Inside v0.8 column');

        // Dropping a child removes it from parent container items
        projector.applyJsonl({
            version         : '1.0',
            updateComponents: {
                surfaceId : 'v08',
                components: [{children: ['v08-child'], component: 'Column', id: 'v08-root'}]
            }
        });
        const v08Tpl = projector.getComponent('v08', 'v08-tpl');
        expect(v08Root.items).toEqual([v08Child]);
        expect(v08Root.items).not.toContain(v08Tpl);

        // Type change destroys old subtree and forgets former descendants so later updates never touch destroyed instances
        projector.applyJsonl({
            version         : '1.0',
            updateComponents: {
                surfaceId : 'v08',
                components: [{component: 'Text', id: 'v08-root', text: 'Replaced root'}]
            }
        });
        expect(v08Root.isDestroyed).toBe(true);
        expect(v08Child.isDestroyed).toBe(true);
        expect(projector.getComponent('v08', 'v08-child')).toBeNull();

        // Updating data model / former descendant does not throw or touch destroyed v08Child
        expect(() => projector.applyJsonl({
            version         : '1.0',
            updateComponents: {
                surfaceId : 'v08',
                components: [{component: 'Text', id: 'v08-child', text: 'Fresh instance'}]
            }
        })).not.toThrow();
        const freshChild = projector.getComponent('v08', 'v08-child');
        expect(freshChild).not.toBe(v08Child);
        expect(freshChild.isDestroyed).toBeFalsy();

        // deleteSurface destroys even unattached/detached instances (v08Tpl and freshChild)
        projector.applyEnvelope({kind: 'deleteSurface', surfaceId: 'v08'});
        expect(v08Tpl.isDestroyed).toBe(true);
        expect(freshChild.isDestroyed).toBe(true)
    });

    test('covers ArtifactCodec prototype-key safety, SurfaceProjector status renderer / headerAlign / Card header guard, PossessionScenario stabilized /rows, and ViewportController guards', async () => {
        // 1. ArtifactCodec: inherited Object.prototype keys ("constructor", "toString", "__proto__") fall back safely to Label.
        const protoExport = ArtifactCodec.exportNeoModule({
            components: [
                {id: 'root', props: {children: ['c1', 'c2', 'c3']}, type: 'Column'},
                {id: 'c1',   props: {text: 'ctor-safe'},            type: 'constructor'},
                {id: 'c2',   props: {text: 'toString-safe'},        type: 'toString'},
                {id: 'c3',   props: {text: 'proto-safe'},           type: '__proto__'}
            ],
            rootId   : 'root',
            surfaceId: 'proto-check'
        });

        expect(protoExport).toContain("import Label from 'neo.mjs/src/component/Label.mjs';");
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: protoExport,
            stdio: ['pipe', 'pipe', 'pipe']
        });

        // 2. SurfaceProjector.statusCellRenderer: allowlisted states get styled object; unknown/markup values escape as plain strings.
        expect(SurfaceProjector.statusCellRenderer({value: 'success'})).toEqual({
            cls : ['gh-grid-state-cell', 'gh-grid-state-success'],
            html: 'success'
        });
        expect(SurfaceProjector.statusCellRenderer({value: 'alert'})).toEqual({
            cls : ['gh-grid-state-cell', 'gh-grid-state-alert'],
            html: 'alert'
        });
        expect(SurfaceProjector.statusCellRenderer({value: '<img src=x onerror=1>'})).toBe('&lt;img src=x onerror=1&gt;');

        // 3. SurfaceProjector: SAFE_COLUMN_KEYS keeps headerAlign, strips untrusted keys, and reconcileTree preserves Card headers.
        projector.applyJsonl(PossessionScenario.createInitialEnvelopes({
            rows     : PossessionScenario.createTelemetryRows(10),
            surfaceId: 'leaf2'
        }));

        const grid    = projector.getComponent('leaf2', 'telemetry-grid');
        const card    = projector.getComponent('leaf2', 'controls-card');
        const latCol  = grid.columns.get('latencyMs');
        const statCol = grid.columns.get('status');

        expect(latCol.headerAlign).toBe('auto');
        expect(statCol.renderer).toBe(SurfaceProjector.statusCellRenderer);

        const headerBefore = card.items.find(item => item?.cls?.includes('neo-panel-header-toolbar'));
        expect(headerBefore).toBeTruthy();

        // Update Card children without removing its Panel header toolbar.
        projector.applyJsonl({
            version         : '1.0',
            updateComponents: {
                surfaceId : 'leaf2',
                components: [{children: ['summary-text'], component: 'Card', id: 'controls-card'}]
            }
        });
        expect(card.items).toContain(headerBefore);

        // 4. PossessionScenario: Step 2/5 extra ops + Step 6 stabilized /rows heal grid telemetry rows in place.
        const steps   = PossessionScenario.createDefaultSteps({idPrefix: projector.idPrefix, rowCount: 16, surfaceId: 'leaf2'});
        const spark   = projector.getComponent('leaf2', 'latency-spark');
        const summary = projector.getComponent('leaf2', 'summary-text');

        await kernel.runStep(steps[1]); // Step 2: GPT triage (5 ops)
        expect(summary.text).toContain('GPT holding WriteGuard lock');
        expect(spark.values).toEqual([14, 18, 26, 39, 48, 54, 49, 52]);

        await kernel.runStep(steps[3]); // Step 4: release lock
        await kernel.runStep(steps[4]); // Step 5: Gemini remediation (4 ops)
        expect(spark.values).toEqual([38, 42, 31, 22, 16, 14, 13, 14]);

        await kernel.runStep(steps[5]); // Step 6: stabilized /rows updateDataModel
        expect(grid.store.count).toBe(16);
        for (let i = 0; i < grid.store.count; i++) {
            const rec = grid.store.getAt(i);
            expect(rec.get('latencyMs')).toBeLessThanOrEqual(17);
            expect(rec.get('status')).toBe('success')
        }

        // 5. ViewportController: tear-out controller delegation & step concurrency guard.
        const primaryHost = Neo.create(Container, {appName, controller: ViewportController});
        const tearoutHost = Neo.create(Container, {appName, controller: ViewportController});
        const primaryCtrl = primaryHost.controller;
        const tearoutCtrl = tearoutHost.controller;
        let   exported    = 0;

        primaryCtrl.onExportModule = () => { exported++ };
        tearoutCtrl.delegateTo     = primaryCtrl;

        expect(tearoutCtrl.resolveStudioController()).toBe(primaryCtrl);
        tearoutCtrl.onExportModule();
        expect(exported).toBe(1);

        primaryCtrl.kernel    = kernel;
        primaryCtrl.projector = projector;
        primaryCtrl.steps     = steps;
        primaryCtrl.stepping  = true;
        expect(await primaryCtrl.executeNextStep()).toBeNull();

        // 6. ViewportController#onResetSession flushes hostContainer VDOM teardown before recreating same-ID nodes and guards re-entrancy.
        let order = [];
        let releaseFlush;
        const fakeHost = {
            mounted      : true,
            promiseUpdate: () => new Promise(resolve => {
                order.push('flush-start');
                releaseFlush = () => { order.push('flush-end'); resolve() }
            })
        };
        const resetHost = Neo.create(Container, {appName, controller: ViewportController});
        const resetCtrl = resetHost.controller;
        resetCtrl.kernel    = {releaseAllLocks: () => 0};
        resetCtrl.projector = {
            applyEnvelope: env => { order.push(`envelope:${env.kind}`) },
            hostContainer: fakeHost
        };
        resetCtrl.executeNextStep = async () => { order.push('reproject') };
        resetCtrl.syncCockpit     = async () => { order.push('sync') };

        const firstReset  = resetCtrl.onResetSession();
        const secondReset = resetCtrl.onResetSession(); // ignored while resetting
        await secondReset;
        await resetCtrl.onStepNext();         // ignored while resetting
        await resetCtrl.onPlayChoreography(); // ignored while resetting
        expect(order).toEqual(['envelope:deleteSurface', 'flush-start']);
        releaseFlush();
        await firstReset;
        expect(order).toEqual(['envelope:deleteSurface', 'flush-start', 'flush-end', 'reproject', 'sync']);
        expect(resetCtrl.resetting).toBe(false);

        // 7. executeNextStep's finally clears `stepping` only for its own sessionEpoch (stale step never clears a reset's step flag).
        let resolveStaleStep;
        const epochHost = Neo.create(Container, {appName, controller: ViewportController});
        const epochCtrl = epochHost.controller;
        epochCtrl.kernel = {runStep: () => new Promise(resolve => { resolveStaleStep = resolve })};
        epochCtrl.steps  = [{kind: 'a2ui', summary: 'stale', writerKey: 'claude'}];

        const staleRun = epochCtrl.executeNextStep();
        expect(epochCtrl.stepping).toBe(true);
        // Simulate Reset advancing sessionEpoch and starting its own step while the stale step is still suspended.
        epochCtrl.sessionEpoch++;
        epochCtrl.stepping = true;
        resolveStaleStep({outcome: {ok: true}});
        expect(await staleRun).toBeNull();
        expect(epochCtrl.stepping).toBe(true);
        epochCtrl.kernel = null;
        epochHost.destroy();

        resetCtrl.kernel    = null;
        resetCtrl.projector = null;
        resetHost.destroy();

        tearoutHost.destroy();
        expect(primaryCtrl.isDestroyed).toBeFalsy();
        primaryCtrl.kernel    = null;
        primaryCtrl.projector = null;
        primaryHost.destroy()
    });

    test('AC-1..AC-6 (#23536): exports live mutated JSON Blueprint, ComponentService toJSON(), VDOM/VNode, live .mjs, undo rollback, and container.add() round-trip rehydration', async () => {
        const steps = PossessionScenario.createDefaultSteps({idPrefix: projector.idPrefix, rowCount: 12, surfaceId: 'ops'});

        // 1. Project initial surface via A2UI 1.0.
        await kernel.runStep(steps[0]);

        const surface    = projector.getSurface('ops');
        const noteField  = projector.getComponent('ops', 'note-field');
        const checkBox   = projector.getComponent('ops', 'autobalance-check');
        const threshComp = projector.getComponent('ops', 'threshold-field');
        const headline   = projector.getComponent('ops', 'headline');
        const badge      = projector.getComponent('ops', 'status-badge');
        const spark      = projector.getComponent('ops', 'latency-spark');

        // 2. Visitor mutates form controls directly on the mounted instances.
        noteField.value   = 'Visitor typed note';
        checkBox.checked  = false;

        // 3. Peer mutates different fields through real Neural Link transaction (set_instance_properties).
        await kernel.runStep({
            id          : 'peer-live-edit',
            kind        : 'neural-link',
            releaseAfter: true,
            summary     : 'Peer mutates headline, badge, sparkline, and threshold',
            txName      : 'peer-live-edit',
            writerKey   : 'gpt',
            ops         : [
                {method: 'set_instance_properties', params: {id: headline.id,   properties: {text: 'Peer NL Headline'}}},
                {method: 'set_instance_properties', params: {id: threshComp.id, properties: {value: 75}}},
                {method: 'set_instance_properties', params: {id: badge.id,      properties: {state: 'alert', text: 'Elevated'}}},
                {method: 'set_instance_properties', params: {id: spark.id,      properties: {values: [10, 20, 35, 50]}}}
            ]
        });

        // 4. Export live JSON Blueprint ({modules, items}) and verify BOTH visitor + Neural Link mutations are present.
        const liveSnapshot  = projector.getSurfaceSnapshot('ops', {includeLiveState: true});
        const blueprintJson = ArtifactCodec.exportNeoBlueprint(liveSnapshot);
        const blueprint     = JSON.parse(blueprintJson);

        expect(Array.isArray(blueprint.modules)).toBe(true);
        expect(blueprint.modules).toContain('src/form/field/Text.mjs');
        expect(blueprint.modules).toContain('src/form/field/Number.mjs');
        expect(blueprint.modules).toContain('src/form/field/CheckBox.mjs');
        expect(blueprint.modules).toContain('src/grid/Container.mjs');
        expect(blueprint.items).toHaveLength(1);
        expect(blueprint.meta.format).toBe('neo.json-blueprint.v1');
        expect(blueprint.meta.includeLiveState).toBe(true);
        expect(blueprint.meta.totalGridRows).toBe(12);
        expect(blueprintJson).toContain('Visitor typed note');
        expect(blueprintJson).toContain('Peer NL Headline');
        expect(blueprintJson).not.toContain(`"${headline.id}"`);
        expect(blueprintJson).not.toContain('"parentId"');

        // 5. Round-trip Blueprint Rehydration Proof: instantiate parsed blueprint.items into a fresh Container.
        const rehydratedHost = Neo.create(Container, {
            appName,
            id: `gh-rehydrate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        });

        try {
            const prepared = ArtifactCodec.prepareBlueprintForMount(blueprintJson, {
                appName,
                gridCellRenderer  : SurfaceProjector.escapeCellRenderer,
                gridStatusRenderer: SurfaceProjector.statusCellRenderer
            });

            rehydratedHost.add(prepared.items);

            const copyTextField   = rehydratedHost.down({className: 'Neo.form.field.Text'});
            const copyNumberField = rehydratedHost.down({className: 'Neo.form.field.Number'});
            const copyCheckBox    = rehydratedHost.down({className: 'Neo.form.field.CheckBox'});
            const copyHeadline    = rehydratedHost.down({className: 'Neo.component.Label'});
            const copyBadge       = rehydratedHost.down({className: 'Neo.component.StatusBadge'});
            const copySparkline   = rehydratedHost.down({className: 'Neo.component.Sparkline'});
            const copyGrid        = rehydratedHost.down({className: 'Neo.grid.Container'});

            expect(copyTextField.value).toBe('Visitor typed note');
            expect(copyTextField.id).not.toBe(noteField.id);
            expect(copyNumberField.value).toBe(75);
            expect(copyNumberField.id).not.toBe(threshComp.id);
            expect(copyCheckBox.checked).toBe(false);
            expect(copyHeadline.text).toBe('Peer NL Headline');
            expect(copyBadge.state).toBe('alert');
            expect(copyBadge.text).toBe('Elevated');
            expect(copySparkline.values).toEqual([10, 20, 35, 50]);
            expect(copyGrid.store.count).toBe(12);
        } finally {
            rehydratedHost.destroy(true)
        }

        // 6. Export live Neural Link toJSON() tree via ComponentService#getComponentTree({lean: false}) + stateProvider.toJSON().
        const vdomBefore   = structuredClone(surface.surfaceContainer.vdom);
        const liveTreeJson = ArtifactCodec.exportLiveInstanceTree(surface.surfaceContainer, {
            aiClient     : AiClient,
            stateProvider: surface.stateProvider
        });
        const liveTree = JSON.parse(liveTreeJson);

        expect(liveTree.format).toBe('neo.live.toJSON.v1');
        expect(liveTree.rootId).toBe(surface.surfaceContainer.id);
        expect(liveTree.tree.className).toBe('Neo.container.Base');
        expect(Array.isArray(liveTree.tree.items)).toBe(true);
        expect(liveTree.tree.items.length).toBeGreaterThan(0);
        expect(liveTree.stateProvider.className).toBe('Neo.state.Provider');
        expect(liveTreeJson).toContain('Visitor typed note');
        expect(liveTreeJson).toContain('"value": 75');

        // Non-mutation proof: mutating parsed export output never touches live component vdom.
        liveTree.tree.vdom.tag = 'mutated-tag';
        expect(surface.surfaceContainer.vdom).toEqual(vdomBefore);

        // 7. Export live VDOM / VNode JSON trees via ComponentService#getVdomVnode().
        const vdomVnodeJson = ArtifactCodec.exportVdomVnode(surface.surfaceContainer, {aiClient: AiClient});
        const vdomVnode     = JSON.parse(vdomVnodeJson);

        expect(vdomVnode.format).toBe('neo.live.vdom-vnode.v1');
        expect(vdomVnode.rootId).toBe(surface.surfaceContainer.id);
        expect(vdomVnode.vdom.id).toBe(surface.surfaceContainer.id);
        expect(Object.hasOwn(vdomVnode, 'vnode')).toBe(true);

        // 8. Export .mjs reflects live mutated state and parses cleanly as ESM.
        const liveModuleSrc = ArtifactCodec.exportNeoModule(liveSnapshot, {
            className : 'LiveExport.view.OpsSurface',
            symbolName: 'OpsSurface'
        });

        expect(() => acorn.parse(liveModuleSrc, {ecmaVersion: 2022, sourceType: 'module'})).not.toThrow();
        expect(liveModuleSrc).toContain('Visitor typed note');
        expect(liveModuleSrc).toContain('Peer NL Headline');
        expect(liveModuleSrc).toContain('75');

        // 9. TransactionService undo rollback reflects in subsequent Blueprint + .mjs exports while preserving visitor draft.
        const undone = await kernel.undo('gpt');
        expect(undone.ok).toBe(true);

        const afterUndoSnapshot  = projector.getSurfaceSnapshot('ops', {includeLiveState: true});
        const afterUndoBlueprint = ArtifactCodec.exportNeoBlueprint(afterUndoSnapshot);
        const afterUndoModule    = ArtifactCodec.exportNeoModule(afterUndoSnapshot);

        expect(afterUndoBlueprint).toContain('Visitor typed note');
        expect(afterUndoBlueprint).toContain('Live Telemetry Control Surface');
        expect(afterUndoBlueprint).not.toContain('Peer NL Headline');
        expect(afterUndoModule).toContain('Visitor typed note');
        expect(afterUndoModule).toContain('Live Telemetry Control Surface');

        // 10. Safety contract: prototype keys stripped, functions omitted, disallowed className rejected.
        const poisoned = {
            components: [{
                id   : 'root',
                props: {
                    children: [],
                    handler : () => 'should-drop',
                    text    : 'Safe Text'
                },
                type : 'Text'
            }],
            rootId   : 'root',
            surfaceId: 'safe'
        };
        Object.defineProperty(poisoned.components[0].props, '__proto__', {enumerable: true, value: {polluted: true}});
        poisoned.components[0].props.constructor = 'bad';

        const safeJson = ArtifactCodec.exportNeoBlueprint(poisoned);
        expect(safeJson).not.toContain('polluted');
        expect(safeJson).not.toContain('should-drop');
        expect(safeJson).not.toContain('"constructor"');

        expect(() => ArtifactCodec.prepareBlueprintForMount({
            items  : [{className: 'Neo.main.DomAccess'}],
            modules: []
        })).toThrow(/Disallowed blueprint className/)
    });

    test('AC-1 & AC-4 parity (#23536): Blueprint and ESM Module agree on mutated Grid rows, disabled true->false, and cleared NumberField values', async () => {
        // 1. Mount a surface where a NumberField starts disabled with a non-empty value alongside a live Grid.
        projector.applyJsonl([
            {version: '1.0', createSurface: {catalogId: A2uiProtocol.CATALOG_BASIC, root: 'root', surfaceId: 'parity'}},
            {
                version        : '1.0',
                updateDataModel: {
                    path     : '',
                    surfaceId: 'parity',
                    value    : {
                        rows: [
                            {id: 'row-0', latencyMs: 18, region: 'eu-central', service: 'edge-gw', status: 'success'},
                            {id: 'row-1', latencyMs: 24, region: 'us-east',    service: 'auth',    status: 'info'}
                        ]
                    }
                }
            },
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'parity',
                    components: [
                        {children: ['locked-num', 'live-grid'], component: 'Column', id: 'root'},
                        {component: 'NumberField', disabled: true, id: 'locked-num', label: 'Budget', value: 40},
                        {
                            '@catalogId': 'neo',
                            columns     : [
                                {dataField: 'service',   text: 'Service'},
                                {dataField: 'latencyMs', text: 'Latency (ms)'},
                                {dataField: 'status',    text: 'Status'}
                            ],
                            component: 'Grid',
                            id       : 'live-grid',
                            rows     : {'@path': '/rows'}
                        }
                    ]
                }
            }
        ]);

        const numField = projector.getComponent('parity', 'locked-num');
        const grid     = projector.getComponent('parity', 'live-grid');

        expect(numField.disabled).toBe(true);
        expect(numField.value).toBe(40);

        // 2. Enable the mounted NumberField via Neural Link, clear its value, and mutate the live Grid row.
        await kernel.runStep({
            id          : 'parity-nl-edit',
            kind        : 'neural-link',
            releaseAfter: true,
            summary     : 'Enable disabled NumberField and clear its value',
            txName      : 'parity-nl-edit',
            writerKey   : 'gpt',
            ops         : [
                {method: 'set_instance_properties', params: {id: numField.id, properties: {disabled: false, value: null}}}
            ]
        });

        grid.store.getAt(0).set({latencyMs: 45678});

        expect(numField.disabled).toBe(false);
        expect(numField.value).toBeNull();
        expect(grid.store.getAt(0).get('latencyMs')).toBe(45678);

        // 3. Export both JSON Blueprint and standalone ESM module from the same live snapshot.
        const snapshot      = projector.getSurfaceSnapshot('parity', {includeLiveState: true});
        const blueprintJson = ArtifactCodec.exportNeoBlueprint(snapshot);
        const blueprint     = JSON.parse(blueprintJson);
        const moduleSrc     = ArtifactCodec.exportNeoModule(snapshot, {
            className : 'ParityApp.view.LiveSurface',
            symbolName: 'LiveSurface'
        });

        // Verify live snapshot itself records the cleared value and enabled flag (not stale base props).
        const snapNum = snapshot.components.find(c => c.id === 'locked-num');
        expect(snapNum.props.disabled).toBe(false);
        expect(snapNum.props.value).toBeNull();

        // 4. Mount the exported Blueprint into a fresh host and verify exact live values survive.
        const copyHost = Neo.create(Container, {
            appName,
            id: `gh-parity-copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        });

        try {
            const prepared = ArtifactCodec.prepareBlueprintForMount(blueprintJson, {
                appName,
                gridCellRenderer  : SurfaceProjector.escapeCellRenderer,
                gridStatusRenderer: SurfaceProjector.statusCellRenderer
            });

            copyHost.add(prepared.items);

            const copyNum  = copyHost.down({className: 'Neo.form.field.Number'});
            const copyGrid = copyHost.down({className: 'Neo.grid.Container'});

            expect(copyNum.disabled).toBe(false);
            expect(copyNum.value).toBeNull();
            expect(copyGrid.store.count).toBe(2);
            expect(copyGrid.store.getAt(0).get('latencyMs')).toBe(45678)
        } finally {
            copyHost.destroy(true)
        }

        // 5. Parse the exported ESM module AST and extract its static config.items tree to verify exact parity with Blueprint.
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: moduleSrc,
            stdio: ['pipe', 'pipe', 'pipe']
        });

        const ast          = acorn.parse(moduleSrc, {ecmaVersion: 'latest', sourceType: 'module'});
        const classDecl    = ast.body.find(node => node.type === 'ClassDeclaration');
        const staticConfig = classDecl.body.body.find(node => node.type === 'PropertyDefinition' && node.static && node.key.name === 'config');
        const itemsProp    = staticConfig.value.properties.find(prop => prop.key.name === 'items');
        const itemsCode    = moduleSrc.slice(itemsProp.value.start, itemsProp.value.end);
        const evalItems    = new Function('Container', 'NumberField', 'Grid', `return ${itemsCode}`)('Neo.container.Base', 'Neo.form.field.Number', 'Neo.grid.Container');

        const bpChildren  = blueprint.items[0].items;
        const modChildren = evalItems[0].items;

        expect(modChildren).toHaveLength(2);
        expect(modChildren[0].disabled).not.toBe(true);
        expect(bpChildren[0].disabled).not.toBe(true);
        expect(modChildren[0].value).toBeNull();
        expect(bpChildren[0].value).toBeNull();
        expect(modChildren[1].store.data).toEqual(bpChildren[1].store.data);
        expect(modChildren[1].store.data[0].latencyMs).toBe(45678);
        expect(modChildren[1].columns).toEqual(bpChildren[1].columns)
    });

    test('#24239: Badge and StatusBadge keep their state class across label-only updates and bound data refreshes', () => {
        const stateTokens = badge => badge.vdom.cls.filter(token => token.startsWith('neo-state-'));

        ['Badge', 'StatusBadge'].forEach(type => {
            const surfaceId = `keep-state-${type}`;

            for (const props of [{state: 'success', label: 'Ready', cls: ['extra']}, {label: 'New'}]) {
                projector.applyEnvelope({
                    kind      : 'updateComponents',
                    surfaceId,
                    components: [{id: 'root', type, props}]
                })
            }

            const badge = projector.getComponent(surfaceId, 'root');

            expect(badge.text).toBe('New');
            expect(badge.state).toBe('success');
            expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'extra', 'neo-status-badge']));
            expect(stateTokens(badge)).toEqual(['neo-state-success']);

            projector.applyEnvelope({
                kind      : 'updateComponents',
                surfaceId,
                components: [{id: 'root', type, props: {state: 'error'}}]
            });

            expect(projector.getComponent(surfaceId, 'root')).toBe(badge);
            expect(stateTokens(badge)).toEqual(['neo-state-error']);

            projector.applyEnvelope({
                kind      : 'updateComponents',
                surfaceId,
                components: [{id: 'root', type, props: {cls: ['extra', 'more']}}]
            });

            expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'extra', 'more', 'neo-status-badge']));
            expect(stateTokens(badge)).toEqual(['neo-state-error'])
        });

        // A label-only refresh of a bound badge through updateDataModel
        projector.applyEnvelope({kind: 'updateDataModel', surfaceId: 'bound-badge', path: '/label', value: 'Ready'});
        projector.applyEnvelope({
            kind      : 'updateComponents',
            surfaceId : 'bound-badge',
            components: [{id: 'root', type: 'StatusBadge', props: {state: 'success', label: {'@path': '/label'}, cls: ['extra']}}]
        });

        const bound = projector.getComponent('bound-badge', 'root');

        projector.applyEnvelope({kind: 'updateDataModel', surfaceId: 'bound-badge', path: '/label', value: 'Later'});

        expect(projector.getComponent('bound-badge', 'root')).toBe(bound);
        expect(bound.text).toBe('Later');
        expect(bound.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'extra', 'neo-status-badge']));
        expect(stateTokens(bound)).toEqual(['neo-state-success'])
    });

    test('#24239: projected class updates replace and clear authored classes without touching state or independently held classes', () => {
        const stateTokens = badge => badge.vdom.cls.filter(token => token.startsWith('neo-state-'));
        const update      = props => projector.applyEnvelope({
            kind      : 'updateComponents',
            surfaceId : 'badge-cls',
            components: [{id: 'root', type: 'StatusBadge', props}]
        });
        const expectNoDuplicates = badge => expect(new Set(badge.vdom.cls).size).toBe(badge.vdom.cls.length);

        update({state: 'success', label: 'Ready', cls: ['extra']});

        const badge = projector.getComponent('badge-cls', 'root');

        badge.addCls('held');

        // Replace the authored extra class
        update({cls: ['other']});
        expect(badge.vdom.cls).not.toContain('extra');
        expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'other', 'held', 'neo-status-badge']));
        expect(stateTokens(badge)).toEqual(['neo-state-success']);
        expectNoDuplicates(badge);

        // Clear it
        update({cls: []});
        expect(badge.vdom.cls).not.toContain('other');
        expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'held', 'neo-status-badge']));
        expect(stateTokens(badge)).toEqual(['neo-state-success']);

        // State and authored classes together, state key first
        update({state: 'error', cls: ['first']});
        expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'first', 'held', 'neo-status-badge']));
        expect(stateTokens(badge)).toEqual(['neo-state-error']);
        expectNoDuplicates(badge);

        // ...and cls key first
        update({cls: ['second'], state: 'info'});
        expect(badge.vdom.cls).not.toContain('first');
        expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'second', 'held', 'neo-status-badge']));
        expect(stateTokens(badge)).toEqual(['neo-state-info']);
        expectNoDuplicates(badge);

        // An unknown state still falls back to the allowlisted neutral token
        update({state: 'bogus', label: 'Odd'});
        expect(badge.state).toBe('neutral');
        expect(stateTokens(badge)).toEqual(['neo-state-neutral']);
        expect(badge.vdom.cls).toEqual(expect.arrayContaining(['gh-a2ui-badge', 'second', 'held', 'neo-status-badge']));
        expectNoDuplicates(badge);

        expect(projector.getComponent('badge-cls', 'root')).toBe(badge)
    });

    test('#24239: projected classes only remove what the projector added, also for overlapping names', () => {
        const stateTokens = badge => badge.vdom.cls.filter(token => token.startsWith('neo-state-'));
        const update      = props => projector.applyEnvelope({
            kind      : 'updateComponents',
            surfaceId : 'badge-overlap',
            components: [{id: 'root', type: 'StatusBadge', props}]
        });

        update({state: 'success', label: 'Ready', cls: ['extra']});

        const badge = projector.getComponent('badge-overlap', 'root');

        // An authored list that repeats the component's own state token, then clears
        update({label: 'Repeats', cls: ['neo-state-success']});
        expect(badge.vdom.cls).not.toContain('extra');
        expect(stateTokens(badge)).toEqual(['neo-state-success']);

        update({label: 'Clears', cls: []});
        expect(stateTokens(badge)).toEqual(['neo-state-success']);

        // An authored list that repeats an independently held class, then clears
        badge.addCls('held');
        update({cls: ['held']});
        update({cls: []});
        expect(badge.vdom.cls).toContain('held');

        // A class the projector did add is still removed on clear
        update({cls: ['mine']});
        expect(badge.vdom.cls).toContain('mine');
        update({cls: []});
        expect(badge.vdom.cls).not.toContain('mine');
        expect(badge.vdom.cls).toContain('held');
        expect(stateTokens(badge)).toEqual(['neo-state-success']);

        expect(projector.getComponent('badge-overlap', 'root')).toBe(badge)
    });

    test('StatusBadge clears text overrides back to state presets on null/missing bindings and round-trips exports', () => {
        projector.applyJsonl([
            {
                version      : '1.0',
                createSurface: {catalogId: 'neo.glasshouse.v1', surfaceId: 'badge-surface'}
            },
            {
                version        : '1.0',
                updateDataModel: {
                    path     : '/badgeLabel',
                    surfaceId: 'badge-surface',
                    value    : 'Bound Alert'
                }
            },
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'badge-surface',
                    components: [
                        {children: ['b1', 'b2'], component: 'Column', id: 'root'},
                        {component: 'StatusBadge', id: 'b1', label: 'Danger', state: 'alert'},
                        {component: 'StatusBadge', id: 'b2', label: {'@path': '/badgeLabel'}, state: 'info'}
                    ]
                }
            }
        ]);

        const b1 = projector.getComponent('badge-surface', 'b1');
        const b2 = projector.getComponent('badge-surface', 'b2');

        expect(b1.state).toBe('alert');
        expect(b1.text).toBe('Danger');
        expect(b1.getLabelNode().text).toBe('Danger');
        expect(b2.text).toBe('Bound Alert');

        // 1. Clearing label to null on same instance restores state preset ('Info'), not stale 'Danger' or 'null'
        projector.applyJsonl([
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'badge-surface',
                    components: [
                        {component: 'StatusBadge', id: 'b1', label: null, state: 'info'}
                    ]
                }
            }
        ]);

        expect(projector.getComponent('badge-surface', 'b1')).toBe(b1);
        expect(b1.state).toBe('info');
        expect(b1.text).toBeNull();
        expect(b1.getLabelNode().text).toBe('Info');
        expect(b1.getLabelNode().removeDom).toBe(false);

        // 2. Clearing both label and text to null also preserves state preset
        projector.applyJsonl([
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId : 'badge-surface',
                    components: [
                        {component: 'StatusBadge', id: 'b1', label: null, state: 'success', text: null}
                    ]
                }
            }
        ]);

        expect(b1.state).toBe('success');
        expect(b1.text).toBeNull();
        expect(b1.getLabelNode().text).toBe('Success');

        // 3. Disappearing @path binding clears bound text back to preset
        projector.applyJsonl([
            {
                version        : '1.0',
                updateDataModel: {
                    path     : '/badgeLabel',
                    surfaceId: 'badge-surface',
                    value    : undefined
                }
            }
        ]);

        expect(b2.text).toBeNull();
        expect(b2.getLabelNode().text).toBe('Info');

        // 4. Live snapshot + Blueprint + ESM export preserve preset fallback (no stale 'Danger' or literal label/text: null)
        const liveSnapshot = projector.getSurfaceSnapshot('badge-surface', {includeLiveState: true});
        const snapB1       = liveSnapshot.components.find(c => c.id === 'b1');
        const snapB2       = liveSnapshot.components.find(c => c.id === 'b2');

        expect(Object.hasOwn(snapB1.props, 'label')).toBe(false);
        expect(Object.hasOwn(snapB1.props, 'text')).toBe(false);
        expect(Object.hasOwn(snapB2.props, 'label')).toBe(false);
        expect(Object.hasOwn(snapB2.props, 'text')).toBe(false);

        const blueprintJson = ArtifactCodec.exportNeoBlueprint(liveSnapshot);
        const moduleSrc     = ArtifactCodec.exportNeoModule(liveSnapshot, {
            className : 'BadgeApp.view.Surface',
            symbolName: 'BadgeSurface'
        });

        expect(blueprintJson).not.toContain('Danger');
        expect(blueprintJson).not.toContain('Bound Alert');
        expect(moduleSrc).not.toContain('Danger');
        expect(moduleSrc).not.toContain('"label":');
        expect(moduleSrc).not.toContain('"text":');
        execFileSync(process.execPath, ['--input-type=module', '--check'], {
            input: moduleSrc,
            stdio: ['pipe', 'pipe', 'pipe']
        });

        const copyHost = Neo.create(Container, {
            appName,
            id: `gh-badge-copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        });

        try {
            const prepared = ArtifactCodec.prepareBlueprintForMount(blueprintJson, {appName});
            copyHost.add(prepared.items);

            const badges = copyHost.items[0].items;
            expect(badges[0].state).toBe('success');
            expect(badges[0].text).toBeNull();
            expect(badges[0].getLabelNode().text).toBe('Success');
            expect(badges[1].state).toBe('info');
            expect(badges[1].text).toBeNull();
            expect(badges[1].getLabelNode().text).toBe('Info');

            // 5. Explicit empty string text still hides label node (icon-only badge) and survives live export
            projector.applyJsonl([
                {
                    version         : '1.0',
                    updateComponents: {
                        surfaceId : 'badge-surface',
                        components: [
                            {component: 'StatusBadge', id: 'b1', state: 'alert', text: ''}
                        ]
                    }
                }
            ]);

            expect(b1.text).toBe('');
            expect(b1.getLabelNode().removeDom).toBe(true);

            const emptySnap = projector.getSurfaceSnapshot('badge-surface', {includeLiveState: true});
            const emptyMod  = ArtifactCodec.exportNeoModule(emptySnap, {
                className : 'BadgeApp.view.EmptySurface',
                symbolName: 'EmptySurface'
            });

            expect(emptySnap.components.find(c => c.id === 'b1').props.label).toBe('');
            expect(emptyMod).toContain('"text": ""');
            expect(emptyMod).not.toContain('"label":')
        } finally {
            copyHost.destroy(true)
        }
    })
});
