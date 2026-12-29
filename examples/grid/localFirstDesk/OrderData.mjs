import Base from '../../../src/core/Base.mjs';

const DB_NAME             = 'neo-local-first-desk-v1';
const DB_VERSION          = 1;
const DEFAULT_ORDER_COUNT = 50000;
const JOURNAL_STORE       = 'journal';
const MAX_ORDER_COUNT     = 100000;
const MAX_ORDER_QTY       = 500;
const META_STORE          = 'meta';
const RECORDS_STORE       = 'records';

const ACCOUNTS = Object.freeze([
    'Nordhavn Marine Lab',
    'Helvetia Precision AG',
    'Kansai Photonics KK',
    'Cascadia Robotics Inc.',
    'Rheinmetall Sensorik',
    'Solent Harbor Systems',
    'Aarhus Wind Telemetry',
    'Atacama Array Observatory',
    'Vltava Optical Works',
    'Singapura Fab Logistics',
    'Skagerrak Subsea AS',
    'Montréal Cryo Instruments'
]);

const REGIONS = Object.freeze([
    'EMEA', 'EMEA', 'APAC', 'AMER',
    'EMEA', 'EMEA', 'EMEA', 'AMER',
    'EMEA', 'APAC', 'EMEA', 'AMER'
]);

const STATUSES = Object.freeze([
    'allocated',
    'staged',
    'dispatch-ready',
    'hold-review'
]);

const CATALOG_ITEMS = Object.freeze([
    Object.freeze({item: 'EtherCAT Servo Coupler',      sku: 'MOD-410', unitPrice: 185}),
    Object.freeze({item: 'Bragg Grating Strain Kit',    sku: 'OPT-208', unitPrice: 340}),
    Object.freeze({item: 'DIN-Rail 48V Supply',         sku: 'PWR-512', unitPrice: 125}),
    Object.freeze({item: 'Tri-Axis MEMS Accelerometer', sku: 'SEN-119', unitPrice: 95}),
    Object.freeze({item: 'Halogen-Free Trunk 10m',      sku: 'CAB-304', unitPrice: 64}),
    Object.freeze({item: '24-Bit Bridge Input Card',    sku: 'DAQ-880', unitPrice: 490}),
    Object.freeze({item: 'Absolute Rotary Encoder',     sku: 'ENC-605', unitPrice: 275}),
    Object.freeze({item: 'Pt100 RTD Probe Pair',        sku: 'THM-142', unitPrice: 78})
]);

/**
 * @summary Deterministic order dataset generator and shared IndexedDB schema contract for `examples/grid/localFirstDesk`.
 *
 * Supplies `50,000`–`100,000` reproducible plain-JSON order rows (`ORD-000001`..`ORD-100000`) and the canonical
 * multi-store IndexedDB object-store descriptors (`records`, `journal`, `meta`) shared between the Data-worker
 * read pipeline and the App-worker {@link Neo.data.OfflineJournal} / {@link Neo.data.Outbox}.
 *
 * @class Neo.examples.grid.localFirstDesk.OrderData
 * @extends Neo.core.Base
 */
class OrderData extends Base {
    /**
     * IndexedDB database name storing local order rows, offline journal entries, and sync metadata.
     * @member {String} DB_NAME='neo-local-first-desk-v1'
     * @static
     */
    static DB_NAME = DB_NAME
    /**
     * IndexedDB schema version.
     * @member {Number} DB_VERSION=1
     * @static
     */
    static DB_VERSION = DB_VERSION
    /**
     * Default row count generated on initial cold seed (`50,000`, overrideable via `?rows=` up to `100,000`).
     * @member {Number} DEFAULT_ORDER_COUNT=50000
     * @static
     */
    static DEFAULT_ORDER_COUNT = DEFAULT_ORDER_COUNT
    /**
     * IndexedDB object store name holding sequenced offline journal entries.
     * @member {String} JOURNAL_STORE='journal'
     * @static
     */
    static JOURNAL_STORE = JOURNAL_STORE
    /**
     * Upper bound for `?rows=` order generation.
     * @member {Number} MAX_ORDER_COUNT=100000
     * @static
     */
    static MAX_ORDER_COUNT = MAX_ORDER_COUNT
    /**
     * Maximum editable order quantity accepted by the Grid cell editor.
     * @member {Number} MAX_ORDER_QTY=500
     * @static
     */
    static MAX_ORDER_QTY = MAX_ORDER_QTY
    /**
     * IndexedDB object store name holding history snapshots, lineage metadata, and outbox dispatch plans.
     * @member {String} META_STORE='meta'
     * @static
     */
    static META_STORE = META_STORE
    /**
     * IndexedDB object store name holding saved local order baseline rows.
     * @member {String} RECORDS_STORE='records'
     * @static
     */
    static RECORDS_STORE = RECORDS_STORE

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.OrderData'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.OrderData'
    }

    /**
     * @summary Formats a 1-based sequence index into a 6-digit `ORD-XXXXXX` identifier.
     * @param {Number} sequenceNumber 1-based sequence number
     * @returns {String}
     * @static
     */
    static formatOrderId(sequenceNumber) {
        return `ORD-${String(sequenceNumber).padStart(6, '0')}`
    }

    /**
     * @summary Generates `count` deterministic, IndexedDB-safe order rows suitable for Turbo Mode (`autoInitRecords: false`).
     * @param {Number} [count=OrderData.DEFAULT_ORDER_COUNT]
     * @returns {Object[]}
     * @static
     */
    static generateOrders(count=DEFAULT_ORDER_COUNT) {
        let clamped    = Math.min(MAX_ORDER_COUNT, Math.max(1, Math.floor(Number.isFinite(count) ? count : DEFAULT_ORDER_COUNT))),
            rows       = new Array(clamped),
            shipDates  = Array.from({length: 28}, (_, dayOffset) => new Date(Date.UTC(2026, 11, 1 + dayOffset)).toISOString()),
            acctLen    = ACCOUNTS.length,
            catalogLen = CATALOG_ITEMS.length,
            statusLen  = STATUSES.length;

        for (let i = 0; i < clamped; i++) {
            let acctIndex    = (i * 5 + 1) % acctLen,
                catalogEntry = CATALOG_ITEMS[(i * 3 + 2) % catalogLen],
                quantity     = ((i * 7 + 3) % 42) + 1;

            rows[i] = {
                account  : ACCOUNTS[acctIndex],
                item     : catalogEntry.item,
                orderId  : this.formatOrderId(i + 1),
                quantity,
                region   : REGIONS[acctIndex],
                shipDate : shipDates[i % 28],
                sku      : catalogEntry.sku,
                status   : STATUSES[(i * 3 + Math.floor(i / 4) + acctIndex) % statusLen],
                unitPrice: catalogEntry.unitPrice
            }
        }

        return rows
    }

    /**
     * @summary Returns the canonical multi-store IndexedDB schema descriptors for `records`, `journal`, and `meta`.
     * @returns {Object[]}
     * @static
     */
    static getObjectStores() {
        return [{
            keyPath: 'orderId',
            name   : RECORDS_STORE
        }, {
            indexes: [
                {keyPath: 'opId',  name: 'opId',  unique: true},
                {keyPath: 'state', name: 'state', unique: false}
            ],
            keyPath: 'seq',
            name   : JOURNAL_STORE
        }, {
            keyPath: 'id',
            name   : META_STORE
        }]
    }
}

export default Neo.setupClass(OrderData);
