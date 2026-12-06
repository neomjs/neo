import A2uiProtocol from './A2uiProtocol.mjs';
import Base         from '../../../../src/core/Base.mjs';

const
    REGIONS  = Object.freeze(['eu-central', 'us-east', 'us-west', 'ap-northeast']),
    SERVICES = Object.freeze([
        'app-worker',
        'vdom-worker',
        'data-worker',
        'canvas-worker',
        'neural-bridge',
        'state-hub',
        'grid-scroller',
        'dock-arbiter'
    ]),
    WRITERS  = Object.freeze({
        claude: Object.freeze({
            accent   : '#d97757',
            agentId  : 'claude',
            label    : 'Claude',
            role     : 'Architect',
            sessionId: 'glasshouse-claude'
        }),
        gemini: Object.freeze({
            accent   : '#4285f4',
            agentId  : 'gemini',
            label    : 'Gemini',
            role     : 'Live Control',
            sessionId: 'glasshouse-gemini'
        }),
        gpt: Object.freeze({
            accent   : '#10a37f',
            agentId  : 'gpt',
            label    : 'GPT',
            role     : 'Telemetry',
            sessionId: 'glasshouse-gpt'
        })
    });

/**
 * @summary Built-in zero-API-key multi-agent possession choreography and deterministic telemetry
 * generator for The Glass House.
 *
 * Supplies an end-to-end story combining genuine A2UI 1.0 JSONL surface projection with live
 * Neural Link RPC transactions, real `WriteGuard` lock contention between rival model writers,
 * lock handoff, and object-permanent incremental A2UI patching.
 *
 * @class Neo.examples.dashboard.glassHouse.engine.PossessionScenario
 * @extends Neo.core.Base
 */
class PossessionScenario extends Base {
    /**
     * Canonical three-writer roster driving The Glass House studio session.
     * @member {Object} WRITERS
     * @static
     */
    static WRITERS = WRITERS

    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.PossessionScenario'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.PossessionScenario'
    }

    /**
     * @summary Builds the complete built-in multi-agent possession script for a target surface.
     * @param {Object} [options={}]
     * @param {Number} [options.rowCount=2000]
     * @param {String} [options.surfaceId='ops']
     * @param {String} [options.idPrefix='gh-surface']
     * @returns {Object[]}
     */
    static createDefaultSteps({idPrefix='gh-surface', rowCount=2000, surfaceId='ops'}={}) {
        const
            headlineId = `${idPrefix}-${surfaceId}-headline`,
            summaryId  = `${idPrefix}-${surfaceId}-summary-text`,
            badgeId    = `${idPrefix}-${surfaceId}-status-badge`,
            sparkId    = `${idPrefix}-${surfaceId}-latency-spark`,
            threshId   = `${idPrefix}-${surfaceId}-threshold-field`,
            stateId    = `${idPrefix}-${surfaceId}-state`,
            rows       = PossessionScenario.createTelemetryRows(rowCount);

        return [
            {
                id       : 'step-1-a2ui-scaffold',
                kind     : 'a2ui',
                summary  : 'Claude streams A2UI 1.0 JSONL mixing Basic Catalog + Neo Enterprise widgets.',
                writerKey: 'claude',
                envelopes: PossessionScenario.createInitialEnvelopes({rows, surfaceId})
            },
            {
                id          : 'step-2-gpt-lock-and-triage',
                kind        : 'neural-link',
                releaseAfter: false,
                summary     : 'GPT opens a real Neural Link transaction, inspects live state, and escalates status while holding its WriteGuard lock.',
                txName      : 'gpt-incident-triage',
                writerKey   : 'gpt',
                ops         : [
                    {
                        method: 'inspect_state_provider',
                        params: {providerId: stateId}
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : headlineId,
                            properties: {text: 'Incident Triage — eu-central p99 elevated'}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : badgeId,
                            properties: {labelAlert: 'Degraded (p99 42ms)', state: 'alert'}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : summaryId,
                            properties: {text: '2,000 live telemetry rows · eu-central p99 42ms · GPT holding WriteGuard lock'}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : sparkId,
                            properties: {values: [14, 18, 26, 39, 48, 54, 49, 52]}
                        }
                    }
                ]
            },
            {
                id       : 'step-3-gemini-collision',
                kind     : 'collision',
                summary  : 'Gemini attempts a concurrent write on the locked subtree — WriteGuard refuses it.',
                writerKey: 'gemini',
                method   : 'set_instance_properties',
                params   : {
                    id        : headlineId,
                    properties: {text: 'Premature Override Attempt'}
                }
            },
            {
                id       : 'step-4-gpt-release',
                kind     : 'release-lock',
                summary  : 'GPT releases its subtree write lease after finishing triage.',
                writerKey: 'gpt'
            },
            {
                id          : 'step-5-gemini-remediate',
                kind        : 'neural-link',
                releaseAfter: true,
                summary     : 'Gemini acquires the freed subtree, commits a multi-property remediation transaction, and stabilizes telemetry.',
                txName      : 'gemini-remediation',
                writerKey   : 'gemini',
                ops         : [
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : headlineId,
                            properties: {text: 'Cluster Stabilized — Worker Pool Rebalanced'}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : badgeId,
                            properties: {labelSuccess: 'Nominal (p99 14ms)', state: 'success'}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : sparkId,
                            properties: {values: [38, 42, 31, 22, 16, 14, 13, 14]}
                        }
                    },
                    {
                        method: 'set_instance_properties',
                        params: {
                            id        : threshId,
                            properties: {value: 25}
                        }
                    }
                ]
            },
            {
                id       : 'step-6-a2ui-live-patch',
                kind     : 'a2ui',
                summary  : 'Claude streams an A2UI updateDataModel patch — healing Grid telemetry and summary in place with zero remount.',
                writerKey: 'claude',
                envelopes: [
                    {
                        version        : '1.0',
                        updateDataModel: {
                            path : '/metrics/summary',
                            surfaceId,
                            value: '2,000 live telemetry rows · 0 remounts · p99 14ms'
                        }
                    },
                    {
                        version        : '1.0',
                        updateDataModel: {
                            path : '/rows',
                            surfaceId,
                            value: PossessionScenario.createTelemetryRows(rowCount, {stabilized: true})
                        }
                    }
                ]
            }
        ]
    }

    /**
     * @summary Builds the initial A2UI 1.0 envelopes creating the mixed Basic + Neo Enterprise surface.
     * @param {Object} [options={}]
     * @param {Object[]} [options.rows]
     * @param {String} [options.surfaceId='ops']
     * @returns {Object[]}
     */
    static createInitialEnvelopes({rows=[], surfaceId='ops'}={}) {
        return [
            {
                version      : '1.0',
                createSurface: {
                    catalogId: A2uiProtocol.CATALOG_BASIC,
                    root     : 'root',
                    surfaceId
                }
            },
            {
                version        : '1.0',
                updateDataModel: {
                    path : '',
                    surfaceId,
                    value: {
                        controls: {
                            autoBalance: true,
                            note       : '',
                            thresholdMs: 40
                        },
                        metrics: {
                            latencyHistory: [12, 15, 19, 28, 36, 42, 39, 41],
                            p99Ms         : 41,
                            summary       : `${rows.length.toLocaleString('en-US')} live telemetry rows · ready for possession`
                        },
                        rows
                    }
                }
            },
            {
                version         : '1.0',
                updateComponents: {
                    surfaceId,
                    components: [
                        {
                            children : ['header-row', 'controls-card', 'telemetry-grid'],
                            component: 'Column',
                            id       : 'root'
                        },
                        {
                            children : ['headline', 'status-badge'],
                            component: 'Row',
                            id       : 'header-row'
                        },
                        {
                            component: 'Text',
                            id       : 'headline',
                            text     : 'Live Telemetry Control Surface',
                            variant  : 'h2'
                        },
                        {
                            '@catalogId': A2uiProtocol.CATALOG_NEO,
                            component   : 'StatusBadge',
                            id          : 'status-badge',
                            label       : 'Monitoring',
                            state       : 'info'
                        },
                        {
                            children : ['summary-text', 'latency-spark', 'controls-row'],
                            component: 'Card',
                            id       : 'controls-card',
                            title    : 'Possession Controls'
                        },
                        {
                            component: 'Text',
                            id       : 'summary-text',
                            text     : {'@path': '/metrics/summary'},
                            variant  : 'caption'
                        },
                        {
                            '@catalogId': A2uiProtocol.CATALOG_NEO,
                            component   : 'Sparkline',
                            height      : 48,
                            id          : 'latency-spark',
                            values      : {'@path': '/metrics/latencyHistory'},
                            width       : '100%'
                        },
                        {
                            children : ['note-field', 'threshold-field', 'autobalance-check', 'rebalance-btn'],
                            component: 'Row',
                            id       : 'controls-row'
                        },
                        {
                            component  : 'TextField',
                            id         : 'note-field',
                            label      : 'Operator Note',
                            labelWidth : 112,
                            placeholder: 'Survives live agent mutations…',
                            value      : {'@path': '/controls/note'},
                            width      : 410
                        },
                        {
                            '@catalogId': A2uiProtocol.CATALOG_NEO,
                            component   : 'NumberField',
                            id          : 'threshold-field',
                            label       : 'SLA Threshold (ms)',
                            labelWidth  : 148,
                            maxValue    : 500,
                            minValue    : 5,
                            stepSize    : 5,
                            value       : {'@path': '/controls/thresholdMs'},
                            width       : 248
                        },
                        {
                            checked  : {'@path': '/controls/autoBalance'},
                            component: 'CheckBox',
                            id       : 'autobalance-check',
                            label    : 'Auto-balance'
                        },
                        {
                            action   : {name: 'rebalance', target: surfaceId},
                            component: 'Button',
                            id       : 'rebalance-btn',
                            label    : 'Rebalance Pool'
                        },
                        {
                            '@catalogId': A2uiProtocol.CATALOG_NEO,
                            columns     : [
                                {dataField: 'service',    flex: 1.5, minWidth: 145, text: 'Worker Service'},
                                {dataField: 'region',     flex: 1,   minWidth: 105, text: 'Region'},
                                {cellAlign: 'right', dataField: 'latencyMs',  flex: 0.9, headerAlign: 'auto', minWidth: 95, text: 'Latency (ms)'},
                                {cellAlign: 'right', dataField: 'errorRate',  flex: 0.7, headerAlign: 'auto', minWidth: 75, text: 'Error %'},
                                {cellAlign: 'right', dataField: 'throughput', flex: 0.8, headerAlign: 'auto', minWidth: 80, text: 'Req/s'},
                                {dataField: 'status',     flex: 0.8, minWidth: 86, text: 'State'}
                            ],
                            component: 'Grid',
                            flex     : 1,
                            id       : 'telemetry-grid',
                            rows     : {'@path': '/rows'}
                        }
                    ]
                }
            }
        ]
    }

    /**
     * @summary Generates deterministic multi-worker cluster telemetry rows for the Neo Enterprise Grid.
     * @param {Number} [count=2000]
     * @param {Object} [options={}]
     * @param {Boolean} [options.stabilized=false]
     * @returns {Object[]}
     */
    static createTelemetryRows(count=2000, {stabilized=false}={}) {
        const rows = [];

        for (let i = 0; i < count; i++) {
            const
                service    = SERVICES[i % SERVICES.length],
                region     = REGIONS[(i * 3) % REGIONS.length],
                latencyMs  = stabilized ? 7 + ((i * 5) % 11) : 8 + ((i * 17) % 44),
                errorRate  = stabilized ? Number((((i * 3) % 4) * 0.01).toFixed(2)) : Number((((i * 7) % 19) * 0.05).toFixed(2)),
                throughput = (stabilized ? 680 : 420) + ((i * 29) % 1800),
                status     = latencyMs > 44 ? 'alert' : latencyMs > 34 ? 'info' : 'success';

            rows.push({
                errorRate,
                id     : `row-${i + 1}`,
                latencyMs,
                region,
                service: `${service}-${String((i % 32) + 1).padStart(2, '0')}`,
                status,
                throughput
            })
        }

        return rows
    }
}

export default Neo.setupClass(PossessionScenario);
