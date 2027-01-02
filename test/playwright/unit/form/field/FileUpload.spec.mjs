import {setup} from '../../../setup.mjs';

setup({appConfig: {appName: 'TestApp'}});

import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Effect         from '../../../../../src/core/Effect.mjs';
import {test, expect} from '@playwright/test';
import FileUpload     from '../../../../../src/form/field/FileUpload.mjs';
import Transport      from '../../../../../src/form/field/fileUpload/Transport.mjs';
import Xhr            from '../../../../../src/form/field/fileUpload/Xhr.mjs';

class TestTransport extends Transport {
    static config = {
        className: 'Test.form.field.fileUpload.Transport'
    }

    aborted = false
    deletedDocumentIds = []
    pendingReject = null
    serverStatus = 'AVAILABLE'
    statusDocumentIds = []
    uploadCalls = []

    upload({file, onProgress}) {
        this.uploadCalls.push(file);
        onProgress({loaded: 5, total: 10});

        if (file.pending) {
            return new Promise((resolve, reject) => {
                this.pendingReject = reject
            })
        }

        return Promise.resolve({success: true, documentId: 17})
    }

    abort() {
        this.aborted = true;

        if (this.pendingReject) {
            const error = new Error('Test upload aborted.');

            error.name = 'AbortError';
            this.pendingReject(error);
            this.pendingReject = null
        }
    }

    async deleteDocument(documentId) {
        this.deletedDocumentIds.push(documentId);

        return {status: 200, statusText: 'OK'}
    }

    async checkDocumentStatus(documentId) {
        this.statusDocumentIds.push(documentId);

        return {
            status    : 200,
            statusText: 'OK',
            json      : async () => ({status: this.serverStatus})
        }
    }
}

Neo.setupClass(TestTransport);

class FakeEventTarget {
    listeners = {}

    addEventListener(name, listener) {
        (this.listeners[name] || (this.listeners[name] = [])).push(listener)
    }

    emit(name, event) {
        this.listeners[name]?.forEach(listener => listener(event))
    }
}

class FakeXMLHttpRequest extends FakeEventTarget {
    static autoComplete = true
    static bytesSent = false
    static emitNetworkError = false
    static instances = []
    static response = {success: true, documentId: 42}
    static status = 200

    headers = {}
    response = ''
    status = 0
    upload = new FakeEventTarget()

    constructor() {
        super();
        FakeXMLHttpRequest.instances.push(this)
    }

    abort() {
        this.aborted = true;
        this.fail('abort')
    }

    /**
     * Reports in the browser's order: `upload` only hears of it while bytes are still on their way.
     * @param {String} type
     */
    fail(type) {
        !FakeXMLHttpRequest.bytesSent && this.upload.emit(type, {});
        this.emit(type, {});
        this.emit('loadend', {loaded: 0, target: this})
    }

    open(method, url, async) {
        this.openArgs = {method, url, async}
    }

    send(body) {
        this.body = body;

        if (FakeXMLHttpRequest.autoComplete) {
            queueMicrotask(() => {
                if (FakeXMLHttpRequest.emitNetworkError) {
                    this.fail('error');
                    return
                }

                this.upload.emit('progress', {loaded: 5, total: 10});
                this.status = FakeXMLHttpRequest.status;
                this.response = JSON.stringify(FakeXMLHttpRequest.response) ?? '';
                this.emit('loadend', {loaded: this.response.length, target: this})
            })
        }
    }

    setRequestHeader(name, value) {
        this.headers[name] = value
    }
}

test.describe('FileUpload documented-optional URL configs', () => {
    test('null URL configs pass through the beforeGet hooks without throwing', () => {
        let instance = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        expect(instance.documentStatusUrl).toBeNull();
        expect(instance.documentDeleteUrl).toBeNull();
        expect(instance.downloadUrl).toBeNull();

        instance.destroy()
    });

    test('createUrl passes nullish patterns through unchanged', () => {
        let instance = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        expect(instance.createUrl(null, {documentId: 1})).toBeNull();
        expect(instance.createUrl(undefined, {documentId: 1})).toBeUndefined();
        expect(instance.createUrl('/documents/{documentId}', {documentId: 42})).toBe('/documents/42');

        instance.destroy()
    });

    test('createUrl fails fast only when a present token has a nullish value', () => {
        let instance = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        expect(() => instance.createUrl('/documents/{documentId}', {documentId: null}))
            .toThrow('Cannot substitute nullish URL parameter: documentId');
        expect(() => instance.createUrl('/documents/{documentId}', {documentId: undefined}))
            .toThrow('Cannot substitute nullish URL parameter: documentId');

        expect(instance.createUrl('/documents/static', {documentId: null})).toBe('/documents/static');
        expect(instance.createUrl('/documents/{otherId}', {documentId: undefined})).toBe('/documents/{otherId}');
        expect(instance.createUrl('/documents/{documentId}', {documentId: 0})).toBe('/documents/0');
        expect(instance.createUrl('/documents/{documentId}', {documentId: false})).toBe('/documents/false');
        expect(instance.createUrl('/documents/{documentId}', {documentId: ''})).toBe('/documents/');

        instance.destroy()
    });

    test('an upload-only field reaches downloadable on success without throwing', () => {
        let instance = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        expect(() => instance.onUploadDone({success: true, documentId: 42})).not.toThrow();

        expect(instance.documentId).toBe(42);
        expect(instance.state).toBe('downloadable');

        instance.destroy()
    });

    test('configured URLs inherit fail-fast substitution while token-free and function forms remain valid', () => {
        let instance = Neo.create(FileUpload, {
            appName          : 'TestApp',
            documentDeleteUrl: '/documents/{documentId}',
            documentStatusUrl: '/status/{documentId}',
            downloadUrl      : '/download/{documentId}',
            uploadUrl        : '/upload'
        });

        instance.documentId = 7;

        expect(instance.documentDeleteUrl).toBe('/documents/7');
        expect(instance.documentStatusUrl).toBe('/status/7');
        expect(instance.downloadUrl).toBe('/download/7');

        instance.documentId = null;

        expect(() => instance.documentDeleteUrl).toThrow('Cannot substitute nullish URL parameter: documentId');
        expect(() => instance.documentStatusUrl).toThrow('Cannot substitute nullish URL parameter: documentId');
        expect(() => instance.downloadUrl).toThrow('Cannot substitute nullish URL parameter: documentId');

        instance.destroy();

        instance = Neo.create(FileUpload, {
            appName          : 'TestApp',
            documentDeleteUrl: '/documents/static',
            documentStatusUrl: () => '/status/fn',
            downloadUrl      : '/download/static',
            uploadUrl        : '/upload'
        });

        expect(instance.documentDeleteUrl).toBe('/documents/static');
        expect(instance.documentStatusUrl).toBe('/status/fn');
        expect(instance.downloadUrl).toBe('/download/static');

        instance.destroy()
    });
});

test.describe('FileUpload action button name', () => {
    test('names what a click does in every state', () => {
        const field = Neo.create(FileUpload, {appName: 'TestApp', uploadUrl: '/upload'});

        expect(field.vdom.cn[2]['aria-label']).toBe('Remove file');

        Object.entries({
            starting          : 'Cancel upload',
            uploading         : 'Cancel upload',
            'upload-failed'   : 'Remove file',
            'scan-failed'     : 'Remove file',
            downloadable      : 'Delete file',
            'not-downloadable': 'Delete file',
            deleted           : 'Remove file',
            error             : 'Remove file',
            ready             : 'Remove file'
        }).forEach(([state, name]) => {
            field.state = state;
            expect(field.vdom.cn[2]['aria-label'], state).toBe(name)
        });

        field.destroy()
    });

    test('uses overridden UI strings, including for an initially configured document', () => {
        const field = Neo.create(FileUpload, {
            appName     : 'TestApp',
            cancelUpload: 'Upload abbrechen',
            deleteFile  : 'Datei löschen',
            document    : {id: 1, fileName: 'a.pdf', size: 10, status: 'AVAILABLE'},
            removeFile  : 'Datei entfernen'
        });

        expect(field.vdom.cn[2]['aria-label']).toBe('Datei löschen');

        field.state = 'uploading';
        expect(field.vdom.cn[2]['aria-label']).toBe('Upload abbrechen');

        field.state = 'upload-failed';
        expect(field.vdom.cn[2]['aria-label']).toBe('Datei entfernen');

        field.destroy()
    })
});

test.describe('FileUpload transport seam', () => {
    test('class transports are field-owned while passed instances remain caller-owned', () => {
        const
            ownedField     = Neo.create(FileUpload, {
                appName        : 'TestApp',
                uploadTransport: TestTransport,
                uploadUrl      : '/unused'
            }),
            ownedTransport = ownedField.uploadTransport;

        expect(ownedTransport).toBeInstanceOf(TestTransport);
        expect(ownedTransport.field).toBe(ownedField);

        ownedField.destroy();

        expect(ownedTransport.isDestroyed).toBe(true);

        const
            externalTransport = Neo.create(TestTransport),
            externalField     = Neo.create(FileUpload, {
                appName        : 'TestApp',
                uploadTransport: externalTransport,
                uploadUrl      : '/unused'
            });

        externalField.destroy();

        expect(externalTransport.isDestroyed).not.toBe(true);
        expect(externalTransport.field).toBeNull();

        externalTransport.destroy()
    });

    test('reactive transport replacement aborts the old host and preserves ownership provenance', () => {
        const
            field             = Neo.create(FileUpload, {
                appName        : 'TestApp',
                uploadTransport: TestTransport,
                uploadUrl      : '/unused'
            }),
            ownedTransport    = field.uploadTransport,
            externalTransport = Neo.create(TestTransport);

        field.uploadTransport = externalTransport;

        expect(ownedTransport.isDestroyed).toBe(true);
        expect(externalTransport.field).toBe(field);

        field.uploadTransport = TestTransport;

        expect(externalTransport.aborted).toBe(true);
        expect(externalTransport.isDestroyed).not.toBe(true);
        expect(externalTransport.field).toBeNull();
        expect(field.uploadTransport).toBeInstanceOf(TestTransport);

        const replacementTransport = field.uploadTransport;

        field.destroy();

        expect(replacementTransport.isDestroyed).toBe(true);

        externalTransport.destroy()
    });

    test('a non-XHR transport drives progress, completion, abort, delete, and status', async () => {
        const field = Neo.create(FileUpload, {
            appName        : 'TestApp',
            uploadTransport: TestTransport,
            uploadUrl      : '/unused'
        });

        field.timeout = () => Promise.resolve();

        await field.upload({name: 'complete.txt', size: 10});

        const {uploadTransport} = field;

        expect(uploadTransport.uploadCalls).toHaveLength(1);
        expect(field.progress).toBe(0.5);
        expect(field.uploadSize).toBe(5);
        expect(field.documentId).toBe(17);
        expect(field.state).toBe('downloadable');

        field.documentStatusUrl = '/status/{documentId}';
        field.state = 'processing';
        await field.checkDocumentStatus();

        expect(uploadTransport.statusDocumentIds).toEqual([17]);
        expect(field.state).toBe('not-downloadable');

        await field.deleteDocument();

        expect(uploadTransport.deletedDocumentIds).toEqual([17]);
        expect(field.state).toBe('ready');

        const pendingUpload = field.upload({name: 'pending.txt', pending: true, size: 10});

        await expect.poll(() => Boolean(uploadTransport.pendingReject)).toBe(true);
        field.abortUpload();
        await pendingUpload;

        expect(uploadTransport.aborted).toBe(true);
        expect(field.state).toBe('ready');

        field.destroy()
    });

    test('a status check which reports a deleted document says so and stops scanning', async () => {
        const field = Neo.create(FileUpload, {
            appName        : 'TestApp',
            uploadTransport: TestTransport,
            uploadUrl      : '/unused'
        });

        field.uploadTransport.serverStatus = 'DELETED';
        field.documentId = 17;
        field.state = 'processing';

        const
            seen   = [],
            effect = new Effect(() => {seen.push([field.state, field.error])});

        await field.checkDocumentStatus();

        // one change: nobody sees the message of a field which is still processing
        expect(seen).toEqual([
            ['processing', null],
            ['deleted',    'Document 17 is no longer available']
        ]);
        expect(field.vdom.cn[1].cn[1].text).toBe('File was deleted');

        effect.destroy();
        field.destroy()
    });
});

test.describe('FileUpload default XHR transport', () => {
    let originalFetch, originalFormData, originalXMLHttpRequest;

    const
        createField = () => {
            const field = Neo.create(FileUpload, {
                appName  : 'TestApp',
                uploadUrl: '/upload'
            });

            field.timeout = () => Promise.resolve();

            return field
        },
        createFile = name => Object.defineProperty(new Blob(['x']), 'name', {value: name});

    test.beforeEach(() => {
        originalFetch = globalThis.fetch;
        originalFormData = globalThis.FormData;
        originalXMLHttpRequest = globalThis.XMLHttpRequest;

        FakeXMLHttpRequest.autoComplete = true;
        FakeXMLHttpRequest.bytesSent = false;
        FakeXMLHttpRequest.emitNetworkError = false;
        FakeXMLHttpRequest.instances = [];
        FakeXMLHttpRequest.response = {success: true, documentId: 42};
        FakeXMLHttpRequest.status = 200;
        globalThis.XMLHttpRequest = FakeXMLHttpRequest
    });

    test.afterEach(() => {
        globalThis.fetch = originalFetch;
        globalThis.FormData = originalFormData;
        globalThis.XMLHttpRequest = originalXMLHttpRequest
    });

    test('preserves upload, header injection, progress, status, and delete behavior', async () => {
        const fetchCalls = [];

        globalThis.fetch = async (url, options) => {
            fetchCalls.push({url, options});

            return url.startsWith('/status/')
                ? {status: 200, statusText: 'OK', json: async () => ({status: 'AVAILABLE'})}
                : {status: 200, statusText: 'OK'}
        };

        const field = Neo.create(FileUpload, {
            appName          : 'TestApp',
            documentDeleteUrl: '/delete/{documentId}',
            documentStatusUrl: '/status/{documentId}',
            headers          : {'X-Base': 'base'},
            uploadUrl        : '/upload'
        });

        field.timeout = () => Promise.resolve();
        field.on('beforeRequest', ({headers}) => {
            headers['X-Injected'] = 'yes'
        });

        const file = new Blob(['x']);

        Object.defineProperty(file, 'name', {value: 'xhr.txt'});

        await field.upload(file);
        await expect.poll(() => field.state).toBe('not-downloadable');

        const xhr = FakeXMLHttpRequest.instances[0];

        expect(field.uploadTransport).toBeInstanceOf(Xhr);
        expect(xhr.openArgs).toEqual({method: 'POST', url: '/upload', async: true});
        expect(xhr.headers).toEqual({'X-Base': 'base', 'X-Injected': 'yes'});
        expect(field.progress).toBe(0.5);
        expect(field.documentId).toBe(42);
        expect(fetchCalls[0]).toEqual({
            url    : '/status/42',
            options: {headers: {'X-Base': 'base', 'X-Injected': 'yes'}}
        });

        await field.deleteDocument();

        expect(fetchCalls[1]).toEqual({
            url    : '/delete/42',
            options: {
                method : 'DELETE',
                headers: {'X-Base': 'base', 'X-Injected': 'yes'}
            }
        });
        expect(field.state).toBe('ready');

        field.destroy()
    });

    test('delegates abort to the active XMLHttpRequest', async () => {
        FakeXMLHttpRequest.autoComplete = false;

        const field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        field.timeout = () => Promise.resolve();

        const file = new Blob(['x']);

        Object.defineProperty(file, 'name', {value: 'abort.txt'});

        const uploadPromise = field.upload(file);

        await expect.poll(() => FakeXMLHttpRequest.instances.length).toBe(1);
        field.abortUpload();
        await uploadPromise;

        expect(FakeXMLHttpRequest.instances[0].aborted).toBe(true);
        expect(field.state).toBe('ready');

        field.destroy()
    });

    test('preserves server-declared and network upload failure states', async () => {
        FakeXMLHttpRequest.status = 400;
        FakeXMLHttpRequest.response = {success: false, message: 'Rejected by service'};

        let field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        field.timeout = () => Promise.resolve();

        let file = new Blob(['x']);

        Object.defineProperty(file, 'name', {value: 'rejected.txt'});

        await field.upload(file);

        expect(field.state).toBe('upload-failed');
        expect(field.error).toBe('Rejected by service');

        field.destroy();

        FakeXMLHttpRequest.emitNetworkError = true;

        field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });
        field.timeout = () => Promise.resolve();
        file = new Blob(['x']);

        Object.defineProperty(file, 'name', {value: 'network.txt'});

        await field.upload(file);

        expect(field.state).toBe('upload-failed');
        expect(field.error).toBe(field.uploadError);

        field.destroy()
    });

    for (const [answer, status, response] of [
        ['with status 500', 500, {error: 'Out of memory'}],
        ['without content', 413, undefined]
    ]) {
        test(`an answer ${answer} ends as a failed upload`, async () => {
            FakeXMLHttpRequest.status = status;
            FakeXMLHttpRequest.response = response;

            const field = createField();

            await field.upload(createFile('refused.txt'));

            expect(field.state).toBe('upload-failed');
            expect(field.error).toBe(field.uploadError);

            field.destroy()
        })
    }

    test('a connection lost while the server works ends as a failed upload', async () => {
        FakeXMLHttpRequest.bytesSent = true;
        FakeXMLHttpRequest.emitNetworkError = true;

        const field = createField();

        await field.upload(createFile('lost.txt'));

        expect(field.state).toBe('upload-failed');
        expect(field.error).toBe(field.uploadError);

        field.destroy()
    });

    test('the X while the server works clears the field', async () => {
        FakeXMLHttpRequest.autoComplete = false;
        FakeXMLHttpRequest.bytesSent = true;

        const
            field         = createField(),
            uploadPromise = field.upload(createFile('late.txt'));

        await expect.poll(() => FakeXMLHttpRequest.instances.length).toBe(1);
        field.onActionButtonClick();
        await uploadPromise;

        expect(field.state).toBe('ready');
        expect(field.error).toBe('');
        expect(field.cls).toContain('neo-field-empty');

        field.destroy()
    });

    test('preserves non-success delete and status mappings', async () => {
        globalThis.fetch = async () => ({
            status    : 503,
            statusText: 'Unavailable'
        });

        const field = Neo.create(FileUpload, {
            appName          : 'TestApp',
            documentDeleteUrl: '/delete/{documentId}',
            documentStatusUrl: '/status/{documentId}',
            uploadUrl        : '/upload'
        });

        field.documentId = 42;
        field.state = 'processing';
        await field.checkDocumentStatus();

        expect(field.state).toBe('deleted');
        expect(field.error).toBe(`${field.documentStatusError}: Unavailable`);

        field.state = 'not-downloadable';
        await field.deleteDocument();

        expect(field.state).toBe('not-downloadable');
        expect(field.error).toBe(`${field.documentDeleteError}: Unavailable`);

        field.destroy()
    });
});

/**
 * `afterSetState` owns the re-sync of `neo-field-empty` against whether the field holds anything —
 * an invariant its `@summary` now records, because until this change nothing but an unexecuted
 * statement claimed it. The sync was really distributed across `clear()`, `onInputValueChange()`
 * and `afterSetDocument()`, and only `clear()` ever added the class back. These arms hold the
 * method to what it documents, so a later path that clears `file` and `document` inherits a
 * working sync rather than a sentence.
 *
 * Both sync arms fail before the repair: nothing outside `clear()` adds the class, and nothing
 * removes it once it is wrongly present. The third arm pins the assignment count instead of the
 * class set — `validate()` contributes one and the swap contributes the other, so a repair that
 * reached for `toggleCls()` would show up here as a third rather than as a passing class set.
 */
test.describe('FileUpload#afterSetState — the neo-field-empty sync', () => {
    test('a state change with neither file nor document marks the field empty', () => {
        const field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        field.removeCls('neo-field-empty');

        expect(field.file).toBeFalsy();
        expect(field.document).toBeNull();
        expect(field.cls).not.toContain('neo-field-empty');

        field.state = 'not-downloadable';

        expect(field.cls).toContain('neo-field-empty');

        field.destroy()
    });

    test('a state change while a document is held leaves the field unmarked', () => {
        const field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        field.document = {fileName: 'held.pdf', id: 17, size: 2048, status: 'AVAILABLE'};

        expect(field.cls).not.toContain('neo-field-empty');

        field.addCls('neo-field-empty');
        field.state = 'downloadable';

        expect(field.cls).not.toContain('neo-field-empty');

        field.destroy()
    });

    test('the repair adds no cls assignment — validate() already contributes the second', () => {
        const field = Neo.create(FileUpload, {
            appName  : 'TestApp',
            uploadUrl: '/upload'
        });

        let assignments = 0;

        Object.defineProperty(field, 'cls', {
            configurable: true,
            get() {
                return Object.getPrototypeOf(field).__lookupGetter__('cls').call(field)
            },
            set(value) {
                assignments++;
                Object.getPrototypeOf(field).__lookupSetter__('cls').call(field, value)
            }
        });

        field.state = 'not-downloadable';

        expect(assignments, 'one assignment from validate(), one from the state-class swap — a ' +
            'third means the swap was split across two cls writes').toBe(2);
        expect(field.cls).toContain('neo-file-upload-state-not-downloadable');
        expect(field.cls).not.toContain('neo-file-upload-state-ready');

        delete field.cls;
        field.destroy()
    });
});

test.describe('FileUpload after the X', () => {
    for (const state of ['upload-failed', 'deleted', 'downloadable']) {
        test(`the X on a ${state} file offers the file input again and reports an empty field`, async () => {
            const
                changes = [],
                field   = Neo.create(FileUpload, {
                    appName        : 'TestApp',
                    uploadTransport: TestTransport,
                    uploadUrl      : '/unused'
                });

            field.timeout = () => Promise.resolve();

            await field.upload({name: 'first.txt', size: 10});
            field.state = state;
            field.on('change', ({value}) => changes.push(value));

            field.onActionButtonClick();
            await expect.poll(() => field.state).toBe('ready');

            expect(field.cls).toContain('neo-field-empty');
            expect(changes).toEqual([null]);

            field.destroy()
        })
    }

    test('the X on a starting upload cancels it before anything is sent', async () => {
        const
            focused = [],
            waiting = [],
            field   = Neo.create(FileUpload, {
                appName        : 'TestApp',
                uploadTransport: TestTransport,
                uploadUrl      : '/unused'
            });

        field.focus   = id => focused.push(id);
        field.timeout = () => new Promise(resolve => {waiting.push(resolve)});

        const cancelled = field.upload({name: 'first.txt', size: 10});

        expect(field.state).toBe('starting');
        expect(field.vdom.cn[2]['aria-label']).toBe('Cancel upload');

        field.onActionButtonClick();

        expect(field.state).toBe('ready');
        expect(field.file).toBeNull();
        expect(field.cls).toContain('neo-field-empty');

        waiting.splice(0).forEach(resolve => resolve());
        await cancelled;

        expect(field.uploadTransport.uploadCalls).toEqual([]);
        expect(field.state).toBe('ready');
        expect(focused).toEqual([field.getInputEl().id]);

        field.destroy()
    });

    for (const [name, retry] of [['the same file', null], ['another file', {name: 'second.txt', size: 10}]]) {
        test(`${name} chosen right after cancelling a starting upload is sent exactly once`, async () => {
            const
                first   = {name: 'first.txt', size: 10},
                second  = retry || first,
                waiting = [],
                field   = Neo.create(FileUpload, {
                    appName        : 'TestApp',
                    uploadTransport: TestTransport,
                    uploadUrl      : '/unused'
                });

            field.timeout = () => new Promise(resolve => {waiting.push(resolve)});

            const cancelled = field.upload(first);

            field.onActionButtonClick();

            const releaseCancelled = waiting.splice(0);
            const uploaded         = field.upload(second);

            releaseCancelled.forEach(resolve => resolve());
            await cancelled;

            expect(field.uploadTransport.uploadCalls).toEqual([]);
            expect(field.state).toBe('starting');

            waiting.splice(0).forEach(resolve => resolve());
            await uploaded;

            expect(field.uploadTransport.uploadCalls).toEqual([second]);
            expect(field.state).toBe('downloadable');

            field.destroy()
        })
    }
});
