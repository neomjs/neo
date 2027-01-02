import {test, expect}       from '@playwright/test';
import net                  from 'node:net';
import {once}               from 'node:events';
import ReconciliationServer from '../../util/ReconciliationServer.mjs';

/**
 * @summary Proves over real HTTP that the offline sync fixture deduplicates edits, loses acknowledgements and reports
 * conflicts, so that a failing sync spec points at the sync code.
 */
test.describe('ReconciliationServer', () => {
    let server;

    /**
     * @param {Object}        edit      The request body
     * @param {Object}        [options]
     * @param {Object}        [options.headers]
     * @param {Number|String} [options.key=1]
     * @returns {Promise<Response>}
     */
    const patch = (edit, {headers, key = 1} = {}) => fetch(`${server.url}/records/${key}`, {
        body  : typeof edit === 'string' ? edit : JSON.stringify(edit),
        headers,
        method: 'PATCH'
    });

    /** @returns {Promise<Object>} */
    const readState = async () => (await fetch(`${server.url}/records`)).json();

    /** @returns {String[]} */
    const outcomes = () => server.getAuditLog().map(({opId, outcome}) => `${opId}:${outcome}`);

    test.beforeEach(async () => {
        server = new ReconciliationServer({records: {
            1: {note: '', status: 'open'},
            2: {note: '', status: 'open'}
        }});

        await server.start()
    });

    test.afterEach(() => server.close());

    test('parallel servers listen on their own loopback port and share no state', async () => {
        const other = new ReconciliationServer({records: {1: {status: 'other'}}});

        await other.start();

        try {
            expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
            expect(other.url).not.toBe(server.url);

            await patch({changes: {status: 'done'}, opId: 'a'});

            expect(await (await fetch(`${other.url}/records`)).json()).toEqual({
                appliedOpCount: 0, records: {1: {status: 'other'}}, revision: 0
            })
        } finally {
            await other.close()
        }
    });

    test('close() cuts an open connection, frees the port and can be repeated', async () => {
        const {url}  = server,
              {port} = new URL(url),
              socket = net.connect(port, '127.0.0.1');

        // An unfinished request, which a plain server.close() would wait for
        await once(socket, 'connect');
        socket.write('PATCH /records/1 HTTP/1.1\r\nHost: test\r\nContent-Length: 99\r\n\r\n{');
        await once(server.server, 'request');

        const socketClosed = once(socket.on('error', () => {}).resume(), 'close');

        await server.close();
        await socketClosed;

        expect(server.url).toBeNull();
        await expect(fetch(url)).rejects.toThrow();
        await server.close();
        await new ReconciliationServer().close()
    });

    test('an opId is applied once and gets its first acknowledgement again', async () => {
        const edit  = {changes: {status: 'done'}, expectedBefore: {status: 'open'}, opId: 'a'},
              first = await patch(edit),
              ack   = await first.json();

        expect(first.status).toBe(200);
        expect(ack).toEqual({key: '1', opId: 'a', revision: 1, serverRecord: {note: '', status: 'done'}});

        // Another client moves the record on, which the repeated edit must neither undo nor conflict with
        server.mutateServerRecord(1, {status: 'archived'});

        const {opId, ...body} = edit,
              second          = await patch(body, {headers: {'Idempotency-Key': opId}});

        expect(second.status).toBe(200);
        expect(await second.json()).toEqual(ack);
        expect(await readState()).toMatchObject({appliedOpCount: 1, records: {1: {status: 'archived'}}, revision: 2});
        expect(outcomes()).toEqual(['a:applied', 'a:duplicate'])
    });

    test('injectNextAckDrop() applies the edit, loses its answer and lets a retry recover it', async () => {
        const edit = {changes: {status: 'done'}, expectedBefore: {status: 'open'}, opId: 'a'};

        server.injectNextAckDrop();

        await expect(patch(edit)).rejects.toThrow();
        expect(await readState()).toMatchObject({appliedOpCount: 1, records: {1: {status: 'done'}}, revision: 1});

        const retry = await patch(edit);

        expect(retry.status).toBe(200);
        expect(await retry.json()).toMatchObject({opId: 'a', revision: 1, serverRecord: {status: 'done'}});
        expect(await readState()).toMatchObject({appliedOpCount: 1, revision: 1});
        expect(server.getAuditLog()).toEqual([
            {ackDropped: true,  changes: edit.changes, key: '1', opId: 'a', outcome: 'applied'},
            {ackDropped: false, changes: edit.changes, key: '1', opId: 'a', outcome: 'duplicate'}
        ])
    });

    test('an injected drop waits for the next new edit and hits only that one', async () => {
        await patch({changes: {status: 'done'}, opId: 'a'});
        server.injectNextAckDrop();

        await readState();
        expect((await patch({changes: {status: 'done'}, opId: 'a'})).status).toBe(200);
        expect((await patch({changes: {status: 'x'}, expectedBefore: {status: 'open'}, opId: 'b'})).status).toBe(409);
        expect((await patch({changes: {status: 'x'}, opId: 'c'}, {key: 'none'})).status).toBe(404);

        await expect(patch({changes: {note: 'lost'}, opId: 'd'})).rejects.toThrow();
        expect((await patch({changes: {note: 'kept'}, opId: 'e'})).status).toBe(200);
        expect(outcomes()).toEqual(['a:applied', 'a:duplicate', 'b:conflict', 'c:missing', 'd:applied', 'e:applied'])
    });

    test('mutateServerRecord() makes an edit of the same field conflict, but not one of another field', async () => {
        server.mutateServerRecord(1, {status: 'taken'});

        const edit     = {changes: {status: 'done'}, expectedBefore: {status: 'open'}, opId: 'a'},
              conflict = await patch(edit);

        expect(conflict.status).toBe(409);
        expect(await conflict.json()).toEqual({revision: 1, serverRecord: {note: '', status: 'taken'}});
        expect(await readState()).toMatchObject({appliedOpCount: 0, records: {1: {status: 'taken'}}, revision: 1});

        expect((await patch({changes: {note: 'hi'}, expectedBefore: {note: ''}, opId: 'b'})).status).toBe(200);

        // A refused opId is not used up, so a client can rebase the same edit
        expect((await patch({...edit, expectedBefore: {status: 'taken'}})).status).toBe(200);
        expect(await readState()).toMatchObject({appliedOpCount: 2, records: {1: {note: 'hi', status: 'done'}}});

        expect(() => server.mutateServerRecord('none', {status: 'x'})).toThrow('no record "none"')
    });

    test('what a client read compares equal to the server record, also for dates and nested values', async () => {
        server.mutateServerRecord(1, {due: new Date(0), tags: [{id: 1}]});

        const {due, tags} = (await readState()).records[1];

        expect((await patch({changes: {tags: []}, expectedBefore: {due, tags}, opId: 'a'})).status).toBe(200)
    });

    for (const [name, edit, headers] of [
        ['no opId',               {changes: {status: 'x'}}],
        ['two different opIds',   {changes: {status: 'x'}, opId: 'a'}, {'Idempotency-Key': 'b'}],
        ['a numeric opId',        {changes: {status: 'x'}, opId: 1}],
        ['no changes',            {opId: 'a'}],
        ['null as its old state', {changes: {status: 'x'}, expectedBefore: null, opId: 'a'}],
        ['a null body',           'null', {'Idempotency-Key': 'a'}],
        ['malformed JSON',        '{',    {'Idempotency-Key': 'a'}]
    ]) {
        test(`an edit with ${name} is refused and leaves no trace`, async () => {
            const response = await patch(edit, {headers});

            expect(response.status).toBe(400);
            expect(await response.json()).toEqual({error: expect.any(String)});
            expect(await readState()).toMatchObject({appliedOpCount: 0, revision: 0});
            expect(server.getAuditLog()).toEqual([])
        })
    }

    test('a page from another origin can send edits, and no answer keeps its connection open', async () => {
        const preflight = await fetch(`${server.url}/records/1`, {method: 'OPTIONS'}),
              answer    = await patch({changes: {status: 'done'}, opId: 'a'});

        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-headers')).toBe('*');
        expect(preflight.headers.get('access-control-allow-methods')).toBe('*');

        for (const {headers} of [preflight, answer]) {
            expect(headers.get('access-control-allow-origin')).toBe('*');
            expect(headers.get('connection')).toBe('close')
        }
    })
});
