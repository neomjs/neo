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
import ComposerFiles  from '../../../../src/chat/ComposerFiles.mjs';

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

    test('composes keyed field, files, and send slots via [mergeFrom] in Tab order and satisfies blueprint contracts', () => {
        const composer = createComposer({
            fieldConfig: {placeholderText: 'Ask Neo…', rows: 2},
            filesConfig: {accept: 'image/*,.pdf'},
            sendConfig : {ui: 'secondary'}
        });

        expect(composer.items.map(item => item.reference)).toEqual(['field', 'files', 'send']);
        expect(composer.getAuthoredItems()).toBeUndefined();

        expect(Composer.configDescriptors.draft.blueprint).toBe(false);
        expect(Composer.configDescriptors.running.blueprint).toBe(false);
        expect(ComposerFiles.configDescriptors.files.blueprint).toBe(false);

        const field    = composer.getField(),
              filesCmp = composer.getFilesComponent(),
              sendBtn  = composer.getSendButton();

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

        // Listener refusing send via abort = true keeps text and files intact
        const refuser = data => { data.abort = true };
        composer.on('send', refuser);
        expect(composer.submit()).toBe(false);
        expect(composer.getFiles()).toEqual([file]);
        expect(composer.getFiles()[0]).toBe(file);

        // Accepted send delivers exact File reference and clears composer
        composer.un('send', refuser);
        expect(composer.submit()).toBe(true);
        expect(events.at(-1).text).toBe('   \n  ');
        expect(events.at(-1).files).toEqual([file]);
        expect(events.at(-1).files[0]).toBe(file);
        expect(composer.getText()).toBe('');
        expect(composer.getFiles()).toEqual([]);
        expect(composer.getSendButton().disabled).toBe(true)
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

    test('honors IME composition, Shift+Enter, sendOnEnter modes, and coarse-pointer touch fallback', () => {
        Neo.main.DomEvents ??= {};

        const registered   = [],
              unregistered = [],
              oldReg       = Neo.main.DomEvents.registerPreventDefaultKeys,
              oldUnreg     = Neo.main.DomEvents.unregisterPreventDefaultKeys,
              oldTouch     = Neo.config.hasTouchEvents,
              oldMouse     = Neo.config.hasMouseEvents;

        Neo.main.DomEvents.registerPreventDefaultKeys   = data => registered.push(data);
        Neo.main.DomEvents.unregisterPreventDefaultKeys = data => unregistered.push(data);

        try {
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

            // Coarse-pointer touch device defaults sendOnEnter to false, while explicit true still wins
            Neo.config.hasTouchEvents = true;
            Neo.config.hasMouseEvents = false;

            const touchDefault  = createComposer();
            const touchExplicit = createComposer({sendOnEnter: true});

            expect(touchDefault.sendOnEnter).toBe(false);
            expect(touchExplicit.sendOnEnter).toBe(true)
        } finally {
            Neo.main.DomEvents.registerPreventDefaultKeys   = oldReg;
            Neo.main.DomEvents.unregisterPreventDefaultKeys = oldUnreg;
            Neo.config.hasTouchEvents                       = oldTouch;
            Neo.config.hasMouseEvents                       = oldMouse
        }
    });

    test('toggles Send/Stop with running_, hides files when files: false, and supports subclass canSend/getPayload hooks', () => {
        const composer = createComposer({files: false}),
              stops    = [];

        expect(composer.getFilesComponent().hidden).toBe(true);
        expect(composer.cls).toContain('neo-chat-composer-no-files');

        // Pasted/dropped files are ignored while files is false
        const ignored = new File(['x'], 'ignored.txt', {type: 'text/plain'});
        composer.onPaste({files: [ignored]});
        composer.onDrop({files: [ignored]});
        expect(composer.getFiles()).toEqual([]);

        // Running switches button to enabled Stop and emits stop without clearing draft
        composer.draft = {files: [], text: 'Next question'};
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
});
