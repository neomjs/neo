import {setup} from '../../setup.mjs';

const appName = 'ChatComposerUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Catalog        from '../../../../src/localization/Catalog.mjs';
import deCatalog      from '../../../../src/localization/catalogs/de.mjs';
import esCatalog      from '../../../../src/localization/catalogs/es.mjs';
import frCatalog      from '../../../../src/localization/catalogs/fr.mjs';
import Composer       from '../../../../src/chat/Composer.mjs';

class CustomComposer extends Composer {
    static config = {
        className: 'ChatComposerUnitTest.CustomComposer',
        minChars : 4
    }

    canSend() {
        return this.getText().trim().length >= this.minChars || this.getFiles().length > 0
    }

    getPayload() {
        return {
            ...super.getPayload(),
            channel: 'priority'
        }
    }
}

Neo.setupClass(CustomComposer);

/**
 * Helper to collect all nodes matching a predicate inside a VDOM tree.
 * @param {Object|null} node
 * @param {Function}    predicate
 * @param {Object[]}    [out=[]]
 * @returns {Object[]}
 */
function findVdomNodes(node, predicate, out=[]) {
    if (!node || typeof node !== 'object') {
        return out
    }

    if (predicate(node)) {
        out.push(node)
    }

    if (Array.isArray(node.cn)) {
        for (const child of node.cn) {
            findVdomNodes(child, predicate, out)
        }
    }

    return out
}

/**
 * Temporarily installs `registerPreventDefaultKeys` / `unregisterPreventDefaultKeys` recorders on
 * `Neo.main.DomEvents` (tolerating an absent or own-`undefined` property) and returns a `restore`
 * callback that reinstates exact prior property presence.
 * @summary Installs a scoped `Neo.main.DomEvents` preventDefault key stub with exact restoration.
 * @returns {{registered: Object[], restore: Function, unregistered: Object[]}}
 */
function stubDomEvents() {
    const hadDomEvents      = Object.hasOwn(Neo.main, 'DomEvents'),
          originalDomEvents = Neo.main.DomEvents;

    if (!originalDomEvents) {
        Neo.main.DomEvents = {}
    }

    const registered   = [],
          unregistered = [],
          hasReg       = Object.hasOwn(Neo.main.DomEvents, 'registerPreventDefaultKeys'),
          hasUnreg     = Object.hasOwn(Neo.main.DomEvents, 'unregisterPreventDefaultKeys'),
          oldReg       = Neo.main.DomEvents.registerPreventDefaultKeys,
          oldUnreg     = Neo.main.DomEvents.unregisterPreventDefaultKeys;

    Neo.main.DomEvents.registerPreventDefaultKeys   = data => registered.push(data);
    Neo.main.DomEvents.unregisterPreventDefaultKeys = data => unregistered.push(data);

    return {
        registered,
        unregistered,
        restore() {
            if (!originalDomEvents) {
                hadDomEvents ? (Neo.main.DomEvents = originalDomEvents) : delete Neo.main.DomEvents
            } else {
                hasReg   ? (Neo.main.DomEvents.registerPreventDefaultKeys   = oldReg)   : delete Neo.main.DomEvents.registerPreventDefaultKeys;
                hasUnreg ? (Neo.main.DomEvents.unregisterPreventDefaultKeys = oldUnreg) : delete Neo.main.DomEvents.unregisterPreventDefaultKeys
            }
        }
    }
}

test.describe('Neo.chat.Composer', () => {
    const created = [];

    test.afterEach(() => {
        while (created.length) {
            const cmp = created.pop();

            if (!cmp.isDestroyed) {
                cmp.destroy()
            }
        }

        Catalog.clearEngineCatalogs()
    });

    function createComposer(config={}) {
        const cmp = Neo.create(Composer, {
            appName,
            ...config
        });
        created.push(cmp);
        return cmp
    }

    test('composes keyed field, files, and send slots via [mergeFrom] in Tab order', () => {
        const composer = createComposer({
            fieldConfig: {placeholderText: 'Ask Neo…', rows: 2},
            filesConfig: {accept: 'image/*,.pdf'},
            sendConfig : {ui: 'secondary'}
        });

        expect(composer.items.map(item => item.reference)).toEqual(['field', 'files', 'send']);

        // Contract Ledger reactivity: draft, running, sendOnEnter are reactive; files and child *Config are construction-time only
        expect(typeof Object.getOwnPropertyDescriptor(Composer.prototype, 'draft')?.set).toBe('function');
        expect(typeof Object.getOwnPropertyDescriptor(Composer.prototype, 'running')?.set).toBe('function');
        expect(typeof Object.getOwnPropertyDescriptor(Composer.prototype, 'sendOnEnter')?.set).toBe('function');
        expect(Object.getOwnPropertyDescriptor(Composer.prototype, 'files')?.set).toBeUndefined();
        expect(Object.getOwnPropertyDescriptor(Composer.prototype, 'fieldConfig')?.set).toBeUndefined();
        expect(Object.getOwnPropertyDescriptor(Composer.prototype, 'filesConfig')?.set).toBeUndefined();
        expect(Object.getOwnPropertyDescriptor(Composer.prototype, 'sendConfig')?.set).toBeUndefined();

        const defaultComposer = createComposer();
        expect(defaultComposer.getField().rows).toBe(1);

        const field    = composer.getField(),
              filesCmp = composer.getFilesComponent(),
              sendBtn  = composer.getSendButton();

        expect(composer.files).toBe(true);
        expect(filesCmp.hidden).toBe(false);
        expect(composer.cls).not.toContain('neo-chat-composer-no-files');

        expect(field.autoGrow).toBe(true);
        expect(field.hideLabel).toBe(true);
        expect(field.rows).toBe(2);
        expect(field.placeholderText).toBe('Ask Neo…');
        expect(field.labelText).toBe('Message');
        expect(field.getInputEl()['aria-label']).toBe('Message');

        expect(filesCmp.accept).toBe('image/*,.pdf');
        expect(filesCmp.getInputEl().accept).toBe('image/*,.pdf');
        expect(filesCmp.getInputEl().id).toBe(filesCmp.getAttachLabelEl().for);

        expect(sendBtn.ui).toBe('secondary');
        expect(sendBtn.disabled).toBe(true);
        expect(sendBtn.text).toBe('Send');
        expect(sendBtn.ariaLabel).toBe('Send')
    });

    test('blocks empty sends, allows file-only sends, respects abort refusal, and clears on accepted send', () => {
        const composer = createComposer(),
              file     = new File(['hello'], 'notes.txt', {type: 'text/plain'}),
              events   = [];

        composer.on('send', data => events.push(data));

        // Empty or whitespace-only cannot send
        expect(composer.canSend()).toBe(false);
        expect(composer.submit()).toBe(false);
        expect(events).toHaveLength(0);

        composer.onFieldInput({target: {id: composer.getField().getInputElId()}, value: '   \n  '});
        expect(composer.canSend()).toBe(false);
        expect(composer.getSendButton().disabled).toBe(true);
        expect(composer.submit()).toBe(false);

        // File alone can be sent
        composer.addFiles([file]);
        expect(composer.canSend()).toBe(true);
        expect(composer.getSendButton().disabled).toBe(false);

        // Listener refusing send via abort = true keeps text and exact File identity intact without firing draftChange
        const draftChanges = [],
              refuser      = data => { data.abort = true };
        composer.on('draftChange', data => draftChanges.push(data.draft));
        composer.on('send', refuser);
        expect(composer.submit()).toBe(false);
        expect(composer.getText()).toBe('   \n  ');
        expect(composer.getFiles()).toEqual([file]);
        expect(composer.getFiles()[0]).toBe(file);
        expect(draftChanges).toEqual([]);

        // Accepted send delivers exact File reference, clears composer, and emits empty draftChange
        composer.un('send', refuser);
        expect(composer.submit()).toBe(true);
        expect(events.at(-1).text).toBe('   \n  ');
        expect(events.at(-1).files).toEqual([file]);
        expect(events.at(-1).files[0]).toBe(file);
        expect(composer.getText()).toBe('');
        expect(composer.getFiles()).toEqual([]);
        expect(composer.getSendButton().disabled).toBe(true);
        expect(draftChanges).toEqual([{files: [], text: ''}])
    });

    test('protects a replacement draft installed synchronously by a send listener and keeps draftChange consistent', () => {
        const createdUrls = [],
              revokedUrls = [],
              oldCreate   = URL.createObjectURL,
              oldRevoke   = URL.revokeObjectURL;

        URL.createObjectURL = f => {
            const url = `blob:ra1-test/${f.name}`;
            createdUrls.push(url);
            return url
        };
        URL.revokeObjectURL = url => {
            revokedUrls.push(url)
        };

        try {
            const composer     = createComposer(),
                  sentFile     = new File(['a'], 'first.png', {type: 'image/png'}),
                  nextFile     = new File(['b'], 'replacement.png', {type: 'image/png'}),
                  draftChanges = [],
                  sentPayloads = [];

            composer.draft = {files: [sentFile], text: 'A'};
            composer.on('draftChange', data => draftChanges.push(data.draft));
            composer.on('send', payload => {
                sentPayloads.push(payload);
                composer.set({
                    draft: {
                        files: [nextFile],
                        text : 'B'
                    }
                })
            });

            expect(composer.submit()).toBe(true);
            expect(sentPayloads).toHaveLength(1);
            expect(sentPayloads[0].text).toBe('A');
            expect(sentPayloads[0].files[0]).toBe(sentFile);

            // Replacement draft text, exact File identity, preview URL, and last draftChange survive submit()
            expect(composer.draft.text).toBe('B');
            expect(composer.draft.files).toEqual([nextFile]);
            expect(composer.draft.files[0]).toBe(nextFile);
            expect(composer.getFilesComponent().previewUrls.get(nextFile)).toBe('blob:ra1-test/replacement.png');
            expect(createdUrls).toEqual(['blob:ra1-test/first.png', 'blob:ra1-test/replacement.png']);
            expect(revokedUrls).toEqual(['blob:ra1-test/first.png']);
            expect(draftChanges).toHaveLength(1);
            expect(draftChanges[0].text).toBe('B');
            expect(draftChanges[0].files[0]).toBe(nextFile)
        } finally {
            URL.createObjectURL = oldCreate;
            URL.revokeObjectURL = oldRevoke
        }
    });

    test('keeps draftChange consistent with composer.draft across trailing-space edits and clear()', () => {
        const composer = createComposer(),
              field    = composer.getField(),
              inputId  = field.getInputElId(),
              file     = new File(['hello'], 'doc.txt', {type: 'text/plain'}),
              changes  = [];

        composer.on('draftChange', data => changes.push(data.draft));

        // Simulate DOM input bubble order: field.onInputValueChange (trims) -> composer.onFieldInput (raw)
        field.onInputValueChange({value: 'Hello'});
        composer.onFieldInput({target: {id: inputId}, value: 'Hello'});
        expect(composer.draft).toEqual({files: [], text: 'Hello'});
        expect(changes.at(-1)).toEqual(composer.draft);

        // Appending a trailing space leaves field.value trimmed ('Hello'), yet draftChange must reflect 'Hello '
        field.onInputValueChange({value: 'Hello '});
        composer.onFieldInput({target: {id: inputId}, value: 'Hello '});
        expect(composer.draft).toEqual({files: [], text: 'Hello '});
        expect(changes.at(-1)).toEqual({files: [], text: 'Hello '});

        // Removing the trailing space emits draftChange back to 'Hello'
        field.onInputValueChange({value: 'Hello'});
        composer.onFieldInput({target: {id: inputId}, value: 'Hello'});
        expect(composer.draft).toEqual({files: [], text: 'Hello'});
        expect(changes.at(-1)).toEqual({files: [], text: 'Hello'});

        // clear() on a populated draft (text + files) emits empty draftChange matching composer.draft
        composer.addFiles([file]);
        const countBeforeClear = changes.length;
        composer.clear();
        expect(composer.draft).toEqual({files: [], text: ''});
        expect(changes).toHaveLength(countBeforeClear + 1);
        expect(changes.at(-1)).toEqual({files: [], text: ''});

        // clear() on an already-empty draft does not spam duplicate draftChange events
        composer.clear();
        expect(changes).toHaveLength(countBeforeClear + 1)
    });

    test('switches drafts back and forth preserving exact text and File references without Neo.clone mangling', () => {
        const composer = createComposer(),
              fileA    = new File(['img-a'], 'screen-a.png', {type: 'image/png'}),
              fileB    = new File(['doc-b'], 'spec-b.pdf', {type: 'application/pdf'}),
              changes  = [];

        composer.on('draftChange', data => changes.push(data.draft));

        composer.draft = {files: [fileA], text: 'First thread\nline two'};
        const savedA = composer.draft;

        expect(savedA.text).toBe('First thread\nline two');
        expect(savedA.files).toEqual([fileA]);
        expect(savedA.files[0]).toBe(fileA);

        composer.draft = {files: [fileB], text: 'Second thread'};
        const savedB = composer.draft;

        expect(composer.getText()).toBe('Second thread');
        expect(composer.getFiles()[0]).toBe(fileB);
        // Saved snapshot A was not mutated by switching to B
        expect(savedA.text).toBe('First thread\nline two');
        expect(savedA.files[0]).toBe(fileA);

        // Restore draft A
        composer.draft = savedA;
        expect(composer.getText()).toBe('First thread\nline two');
        expect(composer.getFiles()).toEqual([fileA]);
        expect(composer.getFiles()[0]).toBe(fileA);

        // Restore draft B
        composer.draft = savedB;
        expect(composer.getText()).toBe('Second thread');
        expect(composer.getFiles()[0]).toBe(fileB);
        expect(changes.length).toBeGreaterThanOrEqual(4)
    });

    test('honors IME composition, Shift+Enter, sendOnEnter modes, and touch / touch-laptop fallback', () => {
        const {registered, restore, unregistered} = stubDomEvents(),
              oldTouch                            = Neo.config.hasTouchEvents,
              oldMouse                            = Neo.config.hasMouseEvents;

        try {
            Neo.config.hasMouseEvents = true;
            Neo.config.hasTouchEvents = false;

            const composer = createComposer({windowId: 1}),
                  inputId  = composer.getField().getInputElId(),
                  sent     = [];

            composer.on('send', data => sent.push(data.text));
            composer.mounted = true;

            expect(composer.sendOnEnter).toBe(true);
            expect(registered.at(-1)).toEqual({
                id      : inputId,
                keys    : [{altKey: false, ctrlKey: false, key: 'Enter', metaKey: false, shiftKey: false}],
                windowId: 1
            });

            composer.draft = {files: [], text: '日本語'};

            // IME Enter (isComposing or keyCode 229) sends nothing
            composer.onFieldKeyDown({isComposing: true, key: 'Enter', keyCode: 13, target: {id: inputId}});
            composer.onFieldKeyDown({isComposing: false, key: 'Enter', keyCode: 229, target: {id: inputId}});
            expect(sent).toEqual([]);

            // Shift+Enter sends nothing
            composer.onFieldKeyDown({isComposing: false, key: 'Enter', keyCode: 13, shiftKey: true, target: {id: inputId}});
            expect(sent).toEqual([]);

            // Plain Enter sends when sendOnEnter is true
            composer.onFieldKeyDown({isComposing: false, key: 'Enter', keyCode: 13, target: {id: inputId}});
            expect(sent).toEqual(['日本語']);

            // Switch to sendOnEnter: false
            composer.sendOnEnter = false;
            expect(registered.at(-1).keys).toEqual([
                {altKey: false, ctrlKey: true, key: 'Enter', shiftKey: false},
                {altKey: false, key: 'Enter', metaKey: true, shiftKey: false}
            ]);

            composer.draft = {files: [], text: 'Multiline'};
            composer.onFieldKeyDown({isComposing: false, key: 'Enter', keyCode: 13, target: {id: inputId}});
            expect(sent).toEqual(['日本語']);

            composer.onFieldKeyDown({ctrlKey: true, isComposing: false, key: 'Enter', keyCode: 13, target: {id: inputId}});
            expect(sent).toEqual(['日本語', 'Multiline']);

            composer.draft = {files: [], text: 'Cmd send'};
            composer.onFieldKeyDown({isComposing: false, key: 'Enter', keyCode: 13, metaKey: true, target: {id: inputId}});
            expect(sent).toEqual(['日本語', 'Multiline', 'Cmd send']);

            composer.destroy();
            expect(unregistered.at(-1)).toEqual({id: inputId, windowId: 1});

            // 1. Mouse-only: defaults to true
            Neo.config.hasMouseEvents = true;
            Neo.config.hasTouchEvents = false;
            expect(createComposer().sendOnEnter).toBe(true);

            // 2. Touch-only: defaults to false, explicit true wins
            Neo.config.hasMouseEvents = false;
            Neo.config.hasTouchEvents = true;
            expect(createComposer().sendOnEnter).toBe(false);
            expect(createComposer({sendOnEnter: true}).sendOnEnter).toBe(true);

            // 3. Touch-laptop (both true): defaults to false, explicit true still wins
            Neo.config.hasMouseEvents = true;
            Neo.config.hasTouchEvents = true;
            expect(createComposer().sendOnEnter).toBe(false);
            expect(createComposer({sendOnEnter: true}).sendOnEnter).toBe(true)
        } finally {
            restore();
            Neo.config.hasTouchEvents = oldTouch;
            Neo.config.hasMouseEvents = oldMouse
        }
    });

    test('toggles Send/Stop with running_, hides files when files: false, and supports subclass canSend/getPayload hooks', () => {
        const composer = createComposer({files: false}),
              stops    = [];

        expect(composer.getFilesComponent().hidden).toBe(true);
        expect(composer.cls).toContain('neo-chat-composer-no-files');

        // Pasted/dropped/draft files are ignored while files is false
        const ignored = new File(['x'], 'ignored.txt', {type: 'text/plain'});
        composer.onPaste({files: [ignored]});
        composer.onDrop({files: [ignored]});
        composer.addFiles([ignored]);
        expect(composer.getFiles()).toEqual([]);

        // Running switches button to enabled Stop and emits stop without clearing draft
        composer.draft = {files: [ignored], text: 'Next question'};
        expect(composer.getFiles()).toEqual([]);
        composer.on('stop', data => stops.push(data.component));
        composer.running = true;

        expect(composer.getSendButton().disabled).toBe(false);
        expect(composer.getSendButton().text).toBe('Stop');
        expect(composer.getSendButton().ariaLabel).toBe('Stop');
        expect(composer.submit()).toBe(false);

        composer.onSendButtonClick();
        expect(stops).toEqual([composer]);
        expect(composer.getText()).toBe('Next question');

        composer.running = false;
        expect(composer.getSendButton().text).toBe('Send');
        expect(composer.getSendButton().disabled).toBe(false);

        // Subclass canSend and getPayload hooks
        const custom = Neo.create(CustomComposer, {appName});
        created.push(custom);
        const payloads = [];
        custom.on('send', data => payloads.push(data));

        custom.draft = {files: [], text: 'hey'};
        expect(custom.canSend()).toBe(false);
        expect(custom.submit()).toBe(false);

        custom.draft = {files: [], text: 'hello'};
        expect(custom.canSend()).toBe(true);
        expect(custom.submit()).toBe(true);
        expect(payloads[0].channel).toBe('priority');
        expect(payloads[0].text).toBe('hello')
    });

    test('creates and revokes image thumbnail object URLs cleanly and switches locales live', () => {
        Catalog.registerEngineCatalog('de', deCatalog);
        Catalog.registerEngineCatalog('es', esCatalog);
        Catalog.registerEngineCatalog('fr', frCatalog);

        const createdUrls = [],
              revokedUrls = [],
              oldCreate   = URL.createObjectURL,
              oldRevoke   = URL.revokeObjectURL;

        URL.createObjectURL = file => {
            const url = `blob:unit-test/${file.name}`;
            createdUrls.push(url);
            return url
        };
        URL.revokeObjectURL = url => {
            revokedUrls.push(url)
        };

        try {
            const composer = createComposer({localeProvider: {locale: 'en'}}),
                  img      = new File(['png'], 'shot.png', {type: 'image/png'}),
                  doc      = new File(['pdf'], 'plan.pdf', {type: 'application/pdf'});

            composer.addFiles([img, doc]);

            const filesCmp = composer.getFilesComponent(),
                  imgs     = findVdomNodes(filesCmp.vdom, n => n.tag === 'img'),
                  removes  = findVdomNodes(filesCmp.vdom, n => n.cls?.includes('neo-chat-composer-file-remove'));

            expect(createdUrls).toEqual(['blob:unit-test/shot.png']);
            expect(imgs).toHaveLength(1);
            expect(imgs[0].src).toBe('blob:unit-test/shot.png');
            expect(removes.map(btn => btn['aria-label'])).toEqual(['Remove shot.png', 'Remove plan.pdf']);

            // Switch locales live
            composer.localeProvider.locale = 'de';
            expect(composer.getField().labelText).toBe('Nachricht');
            expect(composer.getField().placeholderText).toBe('Nachricht schreiben…');
            expect(composer.getSendButton().text).toBe('Senden');
            expect(filesCmp.getInputEl()['aria-label']).toBe('Dateien anhängen');
            expect(findVdomNodes(filesCmp.vdom, n => n.cls?.includes('neo-chat-composer-file-remove'))[0]['aria-label'])
                .toBe('shot.png entfernen');

            composer.localeProvider.locale = 'fr';
            expect(composer.getSendButton().text).toBe('Envoyer');
            expect(filesCmp.getInputEl()['aria-label']).toBe('Joindre des fichiers');

            composer.localeProvider.locale = 'es';
            expect(composer.getSendButton().text).toBe('Enviar');

            // Removing image revokes its blob URL
            filesCmp.removeFileAt(0);
            expect(revokedUrls).toEqual(['blob:unit-test/shot.png']);

            // Re-adding and destroying revokes remaining URLs
            composer.addFiles([img]);
            composer.destroy();
            expect(revokedUrls).toEqual(['blob:unit-test/shot.png', 'blob:unit-test/shot.png'])
        } finally {
            URL.createObjectURL = oldCreate;
            URL.revokeObjectURL = oldRevoke
        }
    });

    test('trimmed field change echo after untrimmed input preserves trailing space in draft and draftChange', () => {
        const composer = createComposer(),
              inputId  = composer.getField().getInputElId(),
              events   = [];

        composer.on('draftChange', data => events.push(data.draft.text));

        // Paste/type "Hello " into empty field: raw input arrives untrimmed, followed by Text#onInputValueChange trimmed change
        composer.onFieldInput({target: {id: inputId}, value: 'Hello '});
        composer.onFieldChange({value: 'Hello'});

        expect(composer.draft.text).toBe('Hello ');
        expect(events).toEqual(['Hello '])
    });

    test('survives synchronous destruction inside a send listener without late writes', () => {
        const composer = createComposer(),
              sent     = [];

        composer.draft = {files: [], text: 'Goodbye'};
        composer.on('send', payload => {
            sent.push(payload.text);
            composer.destroy()
        });

        expect(composer.submit()).toBe(true);
        expect(sent).toEqual(['Goodbye']);
        expect(composer.isDestroyed).toBe(true)
    });

    test('handles a pre-existing own undefined Neo.main.DomEvents property cleanly', () => {
        const hadDomEvents      = Object.hasOwn(Neo.main, 'DomEvents'),
              originalDomEvents = Neo.main.DomEvents;

        Neo.main.DomEvents = undefined;

        try {
            const {registered, restore, unregistered} = stubDomEvents();

            try {
                const composer = createComposer({windowId: 1}),
                      inputId  = composer.getField().getInputElId();

                composer.mounted = true;
                expect(registered.at(-1).id).toBe(inputId);
                composer.destroy();
                expect(unregistered.at(-1)).toEqual({id: inputId, windowId: 1})
            } finally {
                restore()
            }

            expect(Object.hasOwn(Neo.main, 'DomEvents')).toBe(true);
            expect(Neo.main.DomEvents).toBeUndefined()
        } finally {
            hadDomEvents ? (Neo.main.DomEvents = originalDomEvents) : delete Neo.main.DomEvents
        }
    });
});
