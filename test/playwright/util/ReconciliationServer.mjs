import {createServer}      from 'node:http';
import {isDeepStrictEqual} from 'node:util';
import {json}              from 'node:stream/consumers';
import {once}              from 'node:events';

/**
 * @summary An in-memory HTTP endpoint for offline sync tests, which can lose an acknowledgement or report a conflict on
 * demand.
 *
 * Every instance owns its records and an ephemeral port, so parallel Playwright workers never share state.
 *
 * - `GET /records` answers `{appliedOpCount, records, revision}`.
 * - `PATCH /records/:key` takes `{changes, expectedBefore, opId}`. The `Idempotency-Key` header can carry the `opId`.
 *   - `200` `{key, opId, revision, serverRecord}`: the edit is applied. The same `opId` gets the same answer again.
 *   - `409` `{revision, serverRecord}`: a field in `expectedBefore` differs from the server record. Fields it does not
 *     name never conflict, and the refused `opId` stays usable.
 *   - `400` for a malformed edit, `404` for an unknown record.
 *
 * Any origin can call it, since a page under test is served from another port.
 *
 * @example
 * const server = new ReconciliationServer({records: {1: {status: 'open'}}});
 *
 * await server.start();
 * server.injectNextAckDrop();
 * // PATCH `${server.url}/records/1` is applied, but its request fails. Sending it again returns the acknowledgement.
 * await server.close();
 */
class ReconciliationServer {
    /**
     * The acknowledgement of each applied edit by its `opId`
     * @member {Map<String, Object>} acks
     */
    acks = new Map()
    /**
     * Counted where an edit is written, not derived from `acks`, so that an edit applied twice shows up
     * @member {Number} appliedOpCount=0
     */
    appliedOpCount = 0
    /**
     * @member {Object[]} auditLog=[]
     */
    auditLog = []
    /**
     * @member {Boolean} dropNextAck=false
     */
    dropNextAck = false
    /**
     * @member {Map<String, Object>} records
     */
    records = new Map()
    /**
     * Increments with every record write, by a client or by `mutateServerRecord()`
     * @member {Number} revision=0
     */
    revision = 0
    /**
     * @member {http.Server} server
     */
    server = createServer((request, response) => this.onRequest(request, response))

    /**
     * The base URL, or `null` while the server is not listening
     * @member {String|null} url
     */
    get url() {
        let address = this.server.address();

        return address && `http://${address.address}:${address.port}`
    }

    /**
     * @param {Object} [config]
     * @param {Object} [config.records] The initial records by key
     */
    constructor({records = {}} = {}) {
        Object.entries(records).forEach(([key, record]) => this.records.set(key, this.toWire(record)))
    }

    /**
     * @summary Decides an edit. A known `opId` wins over the conflict check, since a retry always carries the state from
     * before its own edit.
     * @param {Object} edit
     * @param {Object} edit.changes
     * @param {Object} edit.expectedBefore
     * @param {String} edit.key
     * @param {String} edit.opId
     * @returns {{body: Object, outcome: String, status: Number}}
     */
    applyEdit({changes, expectedBefore, key, opId}) {
        let ack    = this.acks.get(opId),
            record = this.records.get(key);

        if (ack) {
            return {body: ack, outcome: 'duplicate', status: 200}
        }

        if (!record) {
            return {body: {error: `No record "${key}"`}, outcome: 'missing', status: 404}
        }

        if (!Object.entries(expectedBefore).every(([field, value]) => isDeepStrictEqual(record[field], value))) {
            return {body: {revision: this.revision, serverRecord: record}, outcome: 'conflict', status: 409}
        }

        this.writeRecord(key, changes);
        this.appliedOpCount++;

        ack = {key, opId, revision: this.revision, serverRecord: this.records.get(key)};
        this.acks.set(opId, ack);

        return {body: ack, outcome: 'applied', status: 200}
    }

    /**
     * @summary Stops listening and cuts open connections, so that a pending request cannot block a teardown. Safe to
     * call on a server which never started.
     * @returns {Promise<void>}
     */
    async close() {
        let closed = once(this.server, 'close');

        this.server.close();
        this.server.closeAllConnections();

        await closed
    }

    /**
     * @summary Returns one receipt for each well-formed edit, in the order they arrived.
     * @returns {Object[]} `{ackDropped, changes, key, opId, outcome}`, with the outcome `applied`, `conflict`,
     * `duplicate` or `missing`
     */
    getAuditLog() {
        return structuredClone(this.auditLog)
    }

    /**
     * @summary Applies the next new edit, but cuts its connection instead of answering. Reads, preflights, duplicates and
     * refused edits do not use up the fault.
     */
    injectNextAckDrop() {
        this.dropNextAck = true
    }

    /**
     * @summary Writes to a record the way another client would, so that an edit based on its old state conflicts.
     * @param {Number|String} key
     * @param {Object}        fields
     */
    mutateServerRecord(key, fields) {
        key = String(key);

        if (!this.records.has(key)) {
            throw new Error(`ReconciliationServer has no record "${key}"`)
        }

        this.writeRecord(key, fields)
    }

    /**
     * @param {http.IncomingMessage} request
     * @param {http.ServerResponse}  response
     * @returns {Promise<void>}
     */
    async onRequest(request, response) {
        let {method}   = request,
            {pathname} = new URL(request.url, 'http://127.0.0.1'),
            key        = pathname.match(/^\/records\/([^/]+)$/)?.[1];

        try {
            if (method === 'OPTIONS') {
                this.send(response, {status: 204})
            } else if (method === 'GET' && pathname === '/records') {
                this.send(response, {
                    body: {
                        appliedOpCount: this.appliedOpCount,
                        records       : Object.fromEntries(this.records),
                        revision      : this.revision
                    },
                    status: 200
                })
            } else if (method === 'PATCH' && key) {
                this.receiveEdit(response, {
                    body    : await json(request),
                    headerId: request.headers['idempotency-key'],
                    key     : decodeURIComponent(key)
                })
            } else {
                this.send(response, {body: {error: `No route for ${method} ${pathname}`}, status: 404})
            }
        } catch (error) {
            // Malformed JSON or a malformed key is the client's mistake, everything else is ours
            this.send(response, {
                body  : {error: error.message},
                status: error instanceof SyntaxError || error instanceof URIError ? 400 : 500
            })
        }
    }

    /**
     * @summary Validates an edit, records its receipt and answers it, unless its acknowledgement has to get lost.
     * @param {http.ServerResponse} response
     * @param {Object}              data
     * @param {any}                 data.body       The parsed request body
     * @param {String}              [data.headerId] The `Idempotency-Key` header
     * @param {String}              data.key
     */
    receiveEdit(response, {body, headerId, key}) {
        let {changes, expectedBefore = {}, opId = headerId} = body ?? {},
            ackDropped, result;

        if (!opId || typeof opId !== 'string' || opId !== (headerId ?? opId)) {
            this.send(response, {body: {error: 'An edit needs one opId, in its body or as Idempotency-Key'}, status: 400});
            return
        }

        if ([changes, expectedBefore].some(value => Object.prototype.toString.call(value) !== '[object Object]')) {
            this.send(response, {body: {error: 'changes and expectedBefore have to be objects'}, status: 400});
            return
        }

        result     = this.applyEdit({changes, expectedBefore, key, opId});
        ackDropped = this.dropNextAck && result.outcome === 'applied';

        this.auditLog.push({ackDropped, changes, key, opId, outcome: result.outcome});

        if (ackDropped) {
            this.dropNextAck = false;
            response.destroy()
        } else {
            this.send(response, result)
        }
    }

    /**
     * @summary Answers a request and ends its connection.
     *
     * Chromium silently resends a request when a reused connection dies before the answer. That would hide a dropped
     * acknowledgement from the page, so no connection is ever reused.
     * @param {http.ServerResponse} response
     * @param {Object}              data
     * @param {Object}              [data.body]
     * @param {Number}              data.status
     */
    send(response, {body, status}) {
        response.writeHead(status, {
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': '*',
            'Access-Control-Allow-Origin' : '*',
            'Connection'                  : 'close',
            'Content-Type'                : 'application/json'
        });
        response.end(body && JSON.stringify(body))
    }

    /**
     * @summary Listens on a free port of the loopback interface.
     * @returns {Promise<void>}
     */
    async start() {
        this.server.listen(0, '127.0.0.1');
        await once(this.server, 'listening')
    }

    /**
     * @summary Copies a value into the form a client reads, so that a `Date` compares equal to the string it is sent
     * back as.
     * @param {Object} value
     * @returns {Object}
     */
    toWire(value) {
        return JSON.parse(JSON.stringify(value))
    }

    /**
     * @summary Replaces a record instead of changing it, which keeps the state inside earlier acknowledgements intact.
     * @param {String} key
     * @param {Object} fields
     */
    writeRecord(key, fields) {
        this.records.set(key, {...this.records.get(key), ...this.toWire(fields)});
        this.revision++
    }
}

export default ReconciliationServer;
