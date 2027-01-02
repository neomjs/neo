import {setup} from '../../../setup.mjs';

const appName = 'ChatInterruptPartTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import Button          from '../../../../../src/button/Base.mjs';
import Catalog         from '../../../../../src/localization/Catalog.mjs';
import CheckBox        from '../../../../../src/form/field/CheckBox.mjs';
import EventReducer    from '../../../../../src/chat/EventReducer.mjs';
import FormContainer   from '../../../../../src/form/Container.mjs';
import InterruptPart   from '../../../../../src/chat/part/Interrupt.mjs';
import LocaleProvider  from '../../../../../src/localization/Provider.mjs';
import MessagesStore   from '../../../../../src/chat/store/Messages.mjs';
import MessageView     from '../../../../../src/chat/MessageView.mjs';
import NumberField     from '../../../../../src/form/field/Number.mjs';
import SelectField     from '../../../../../src/form/field/Select.mjs';
import Session         from '../../../../../src/chat/Session.mjs';
import SplitButton     from '../../../../../src/button/Split.mjs';
import TextArea        from '../../../../../src/form/field/TextArea.mjs';
import TextField       from '../../../../../src/form/field/Text.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url)),
      REPO_ROOT = path.resolve(__dirname, '../../../../..');

class CustomInterrupt extends InterruptPart {
    static config = {
        className: 'ChatInterruptPartTest.CustomInterrupt',
        ntype    : 'test-chat-custom-interrupt'
    }

    getActions(part) {
        if (part?.reason === 'custom_hook') {
            return [{
                module : Button,
                handler: 'up.onConfirmYesClick',
                text   : 'Custom approve'
            }]
        }

        return super.getActions(part)
    }

    getDetailsConfig(part) {
        if (part?.reason === 'custom_hook') {
            return {
                cls : ['custom-details-banner'],
                text: 'Custom details content'
            }
        }

        return super.getDetailsConfig(part)
    }
}

Neo.setupClass(CustomInterrupt);

/**
 * Helper to collect all text strings inside a VDOM subtree.
 * @param {Object|null} node
 * @returns {String}
 */
function collectVdomText(node) {
    if (!node) return '';
    let out = typeof node.text === 'string' ? node.text : '';
    if (Array.isArray(node.cn)) {
        for (const child of node.cn) out += collectVdomText(child)
    }
    return out
}

/**
 * @summary Unit tests for Neo.chat.part.Interrupt covering all ACs and Contract Ledger hooks.
 */
test.describe('Neo.chat.part.Interrupt', () => {
    let addedDomEventsStub = false,
        instance;

    test.beforeAll(() => {
        Neo.main ??= {};

        if (!Neo.main.DomEvents) {
            Neo.main.DomEvents = {
                registerDisabledInputChars  : () => {},
                unregisterDisabledInputChars: () => {}
            };
            addedDomEventsStub = true
        }
    });

    test.afterAll(() => {
        if (addedDomEventsStub) {
            delete Neo.main.DomEvents;
            addedDomEventsStub = false
        }
    });

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    test('MessageView registers interrupt in default partModules and replays approval-flow-request.jsonl cleanly', async () => {
        const rawLines = fs.readFileSync(
            path.join(REPO_ROOT, 'resources/examples/chat/approval-flow-request.jsonl'),
            'utf8'
        ).trim().split('\n').map(line => JSON.parse(line));

        const store   = Neo.create(MessagesStore, {appName}),
              reducer = Neo.create(EventReducer, {store});

        try {
            reducer.apply(rawLines);

            const record = store.get('msg-approval-1');
            expect(record).toBeTruthy();

            instance = Neo.create(MessageView, {appName, record});

            const parts         = instance.getPartsContainer().items,
                  interruptCard = parts.find(item => item instanceof InterruptPart);

            expect(interruptCard).toBeInstanceOf(InterruptPart);
            expect(interruptCard.part.id).toBe('int-approve-migration');
            expect(interruptCard.part.reason).toBe('approval_required');
            expect(interruptCard.vdom.role).toBe('alert');

            // approval-flow-request.jsonl uses reason: 'approval_required' WITH toolCallId AND boolean responseSchema
            const detailItems = interruptCard.getReference('details').items,
                  toolPreview = detailItems[0],
                  form        = detailItems.find(item => item instanceof FormContainer);

            expect(collectVdomText(toolPreview.vdom)).toContain('Tool: apply_migration');
            expect(collectVdomText(toolPreview.vdom)).toContain('"staging-eu-1"');
            expect(form).toBeInstanceOf(FormContainer);
            expect(form.items).toHaveLength(1);
            expect(form.items[0]).toBeInstanceOf(CheckBox);
            // Synthetic field name isolates agent property names from form.Container
            expect(form.items[0].name).toBe('field-0');

            // Actions sit OUTSIDE the <form>, Cancel first and Submit second
            const actions = interruptCard.getReference('actions');
            expect(actions.parentId).toBe(interruptCard.id);
            expect(actions.items.map(btn => btn.text)).toEqual(['Cancel', 'Submit']);

            // Submitting with approved=true emits resolved payload matching Session#resolveInterrupt
            const events = [];
            interruptCard.on('resolve', data => events.push(data));

            form.items[0].checked = true;
            await interruptCard.onSubmitClick();

            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                component  : interruptCard,
                interruptId: 'int-approve-migration',
                payload    : {approved: true},
                status     : 'resolved'
            });

            // Verify Session accepts the exact emitted payload
            const resumeInputs = [],
                  session      = Neo.create(Session, {
                      agent: {
                          async run(input) {
                              resumeInputs.push(input)
                          }
                      },
                      store
                  });

            try {
                const outcome = await session.resolveInterrupt(events[0].interruptId, {
                    payload: events[0].payload,
                    status : events[0].status
                });

                expect(outcome).toEqual({success: true});
                expect(resumeInputs).toHaveLength(1);
                expect(resumeInputs[0].resume).toEqual([{
                    interruptId: 'int-approve-migration',
                    payload    : {approved: true},
                    status     : 'resolved'
                }])
            } finally {
                session.destroy()
            }
        } finally {
            reducer.destroy();
            store.destroy()
        }
    });

    test('tool_call renders tool preview, Deny before Split Allow with type="button", and supports once/conversation/deny payloads', () => {
        const record = {
            id   : 'msg-tc',
            parts: [
                {
                    args      : '{"path":"/tmp/a.txt","force":true}',
                    id        : 'tc-delete',
                    name      : 'delete_file',
                    parsedArgs: {force: true, path: '/tmp/a.txt'},
                    status    : 'waiting',
                    type      : 'toolCall'
                },
                {
                    id        : 'int-tc-1',
                    message   : 'Allow removing /tmp/a.txt?',
                    reason    : 'tool_call',
                    resolution: null,
                    toolCallId: 'tc-delete',
                    type      : 'interrupt'
                }
            ]
        };

        instance = Neo.create(InterruptPart, {appName, part: record.parts[1], record});

        const details = instance.getReference('details'),
              actions = instance.getReference('actions');

        expect(instance.vdom.role).toBe('alert');
        expect(collectVdomText(details.items[0].vdom)).toContain('Tool: delete_file');
        expect(collectVdomText(details.items[0].vdom)).toContain('"/tmp/a.txt"');

        // Tab/DOM order: Deny first, Allow (SplitButton) second; both carry type="button"
        expect(actions.items).toHaveLength(2);
        expect(actions.items[0].text).toBe('Deny');
        expect(actions.items[0].getVdomRoot().type).toBe('button');
        expect(actions.items[1]).toBeInstanceOf(SplitButton);
        expect(actions.items[1].text).toBe('Allow once');
        expect(actions.items[1].getVdomRoot().type).toBe('button');
        expect(actions.items[1].triggerButton.getVdomRoot().type).toBe('button');

        const events = [];
        instance.on('resolve', data => events.push(data));

        // 1. Allow once
        instance.onAllowOnceClick();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            component  : instance,
            interruptId: 'int-tc-1',
            payload    : {approved: true, scope: 'once'},
            status     : 'resolved'
        });

        // Rapid second click on the same interrupt is blocked (AC-6)
        instance.onDenyClick();
        instance.onAllowConversationClick();
        expect(events).toHaveLength(1);
        expect(actions.items[0].disabled).toBe(true);
        expect(actions.items[1].disabled).toBe(true);

        // 2. Recycle to a new interrupt ID -> lock resets cleanly -> Allow for this conversation
        instance.part = {...record.parts[1], id: 'int-tc-2'};
        expect(instance.getReference('actions').items[0].disabled).toBe(false);

        instance.onAllowConversationClick();
        expect(events[1]).toMatchObject({
            component  : instance,
            interruptId: 'int-tc-2',
            payload    : {approved: true, scope: 'conversation'},
            status     : 'resolved'
        });

        // 3. Recycle to a third interrupt ID -> Deny emits {approved: false}
        instance.part = {...record.parts[1], id: 'int-tc-3'};
        instance.onDenyClick();
        expect(events[2]).toMatchObject({
            component  : instance,
            interruptId: 'int-tc-3',
            payload    : {approved: false},
            status     : 'resolved'
        })
    });

    test('missing tool_call shows clear warning and ONLY Deny (no Allow button)', () => {
        instance = Neo.create(InterruptPart, {
            appName,
            part  : {
                id        : 'int-missing-tc',
                message   : 'Run dangerous command?',
                reason    : 'tool_call',
                resolution: null,
                toolCallId: 'tc-does-not-exist',
                type      : 'interrupt'
            },
            record: {id: 'msg-1', parts: []}
        });

        const details = instance.getReference('details'),
              actions = instance.getReference('actions');

        expect(details.hidden).toBe(false);
        expect(details.items[0].text).toContain('tc-does-not-exist');
        expect(details.items[0].text).toContain('Only Deny is available');

        expect(actions.items).toHaveLength(1);
        expect(actions.items[0].text).toBe('Deny')
    });

    test('confirmation renders No before Yes and emits approved boolean payloads', () => {
        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id        : 'int-confirm-1',
                message   : 'Proceed with rollback?',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        });

        expect(instance.getReference('details').hidden).toBe(true);
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['No', 'Yes']);

        const events = [];
        instance.on('resolve', data => events.push(data));

        instance.onConfirmYesClick();
        expect(events[0]).toMatchObject({
            component  : instance,
            interruptId: 'int-confirm-1',
            payload    : {approved: true},
            status     : 'resolved'
        });

        instance.part = {id: 'int-confirm-2', message: 'Delete draft?', reason: 'confirmation', resolution: null, type: 'interrupt'};
        instance.onDenyClick();
        expect(events[1]).toMatchObject({
            component  : instance,
            interruptId: 'int-confirm-2',
            payload    : {approved: false},
            status     : 'resolved'
        })
    });

    test('input_required supports plain text, simple typed responseSchema forms, and complex JSON fallback with validation', async () => {
        const events = [];

        // 1. Plain text input (no responseSchema)
        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id            : 'int-text-1',
                message       : 'Which environment should we target?',
                reason        : 'input_required',
                resolution    : null,
                responseSchema: null,
                type          : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        let form = instance.getReference('details').items[0];
        expect(form).toBeInstanceOf(FormContainer);
        expect(form.items[0]).toBeInstanceOf(TextField);

        form.items[0].value = 'eu-central-1';
        await instance.onSubmitClick();
        expect(events[0]).toMatchObject({
            component  : instance,
            interruptId: 'int-text-1',
            payload    : {text: 'eu-central-1'},
            status     : 'resolved'
        });

        // 2. Simple object responseSchema: string, number, integer, boolean, enum
        instance.part = {
            id            : 'int-schema-1',
            message       : 'Configure rollout parameters.',
            reason        : 'input_required',
            resolution    : null,
            responseSchema: {
                properties: {
                    dryRun  : {default: false, description: 'Simulate without applying', type: 'boolean'},
                    env     : {default: 'staging', enum: ['staging', 'prod'], type: 'string'},
                    ratio   : {default: 0.25, maximum: 1, minimum: 0, type: 'number'},
                    replicas: {default: 3, minimum: 1, type: 'integer'},
                    tag     : {title: 'Release tag', type: 'string'}
                },
                required: ['tag', 'env'],
                type    : 'object'
            },
            type          : 'interrupt'
        };

        form = instance.getReference('details').items[0];
        expect(form.items[0]).toBeInstanceOf(CheckBox);
        expect(form.items[1]).toBeInstanceOf(SelectField);
        expect(form.items[2]).toBeInstanceOf(NumberField);
        expect(form.items[3]).toBeInstanceOf(NumberField);
        expect(form.items[4]).toBeInstanceOf(TextField);
        expect(form.items[2].getInputEl().inputmode).toBe('decimal');
        expect(form.items[3].getInputEl().inputmode).toBe('numeric');
        expect(form.items[2].value).toBe(0.25);
        expect(form.items[3].value).toBe(3);

        // Missing required string field blocks submit
        await instance.onSubmitClick();
        expect(events).toHaveLength(1);
        expect(form.items[4].isValid()).toBe(false);

        // Fill required field and submit
        form.items[0].checked = true;
        form.items[4].value   = 'v14.3.0';
        await instance.onSubmitClick();

        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({
            component  : instance,
            interruptId: 'int-schema-1',
            payload    : {
                dryRun  : true,
                env     : 'staging',
                ratio   : 0.25,
                replicas: 3,
                tag     : 'v14.3.0'
            },
            status     : 'resolved'
        });

        // 3. Complex responseSchema (nested object) -> JSON TextArea fallback with inline error
        instance.part = {
            id            : 'int-json-1',
            message       : 'Provide structured filters.',
            reason        : 'input_required',
            resolution    : null,
            responseSchema: {
                properties: {
                    nested: {properties: {a: {type: 'string'}}, type: 'object'}
                },
                type: 'object'
            },
            type          : 'interrupt'
        };

        form = instance.getReference('details').items[0];
        expect(form.items[0]).toBeInstanceOf(TextArea);

        // Invalid JSON shows inline error and does NOT fire resolve
        form.items[0].value = '{not valid json';
        await instance.onSubmitClick();
        expect(events).toHaveLength(2);
        expect(form.items[0].error).toBe('Enter valid JSON.');

        // Non-object JSON for an object schema also shows inline error
        form.items[0].value = '[1, 2, 3]';
        await instance.onSubmitClick();
        expect(events).toHaveLength(2);
        expect(form.items[0].error).toBe('Enter valid JSON.');

        // Valid JSON object clears error and emits parsed object
        form.items[0].value = '{"nested": {"a": "ok"}}';
        await instance.onSubmitClick();
        expect(events).toHaveLength(3);
        expect(form.items[0].error).toBeNull();
        expect(events[2]).toMatchObject({
            component  : instance,
            interruptId: 'int-json-1',
            payload    : {nested: {a: 'ok'}},
            status     : 'resolved'
        });

        // 4. Cancel emits status: 'cancelled' without payload
        instance.part = {id: 'int-cancel-1', message: 'Optional note', reason: 'input_required', resolution: null, type: 'interrupt'};
        instance.onCancelClick();
        expect(events[3]).toMatchObject({
            component  : instance,
            interruptId: 'int-cancel-1',
            status     : 'cancelled'
        });
        expect(events[3].payload).toBeUndefined()
    });

    test('agent prompt text goes strictly into VDOM text (never html) inside the app-owned frame', () => {
        const hostile = '<img src=x onerror="window.__pwn=1"><button onclick="alert(1)">Allow once</button>';

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id        : 'int-xss',
                message   : hostile,
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        });

        const prompt = instance.getReference('prompt');
        expect(prompt.hidden).toBe(false);
        expect(prompt.vdom.cn[0].text).toBe('Agent request');
        expect(prompt.vdom.cn[1].text).toBe(hostile);
        expect(prompt.vdom.cn[1].html).toBeUndefined()
    });

    test('resolved interrupt displays decision + timestamp, removes actions, and stays immutable across pooled row swaps', () => {
        const answeredPart = {
                  id        : 'int-answered',
                  message   : 'Deploy to staging?',
                  reason    : 'tool_call',
                  resolution: {
                      payload   : {approved: true, scope: 'once'},
                      resolvedAt: '2026-12-29T10:20:00.000Z',
                      status    : 'resolved'
                  },
                  toolCallId: 'tc-1',
                  type      : 'interrupt'
              },
              openPart = {
                  id        : 'int-open',
                  message   : 'Confirm restart?',
                  reason    : 'confirmation',
                  resolution: null,
                  type      : 'interrupt'
              };

        instance = Neo.create(InterruptPart, {appName, part: answeredPart});

        const events = [];
        instance.on('resolve', data => events.push(data));

        expect(instance.vdom['data-state']).toBe('resolved');
        expect(instance.vdom.role).toBe('region');
        expect(instance.getReference('actions').hidden).toBe(true);
        expect(instance.getReference('actions').items).toHaveLength(0);
        expect(collectVdomText(instance.getReference('details').items[0].vdom)).toContain('Allowed once');

        // Attempting to invoke handlers directly on an answered part emits nothing
        instance.onDenyClick();
        instance.onAllowOnceClick();
        expect(events).toHaveLength(0);

        // Recycle pooled component to an open part -> becomes interactive
        instance.part = openPart;
        expect(instance.vdom['data-state']).toBe('active');
        expect(instance.vdom.role).toBe('alert');
        expect(instance.getReference('actions').hidden).toBe(false);
        expect(instance.getReference('actions').items).toHaveLength(2);

        // Recycle back to the answered part -> still resolved, zero actions, unanswerable
        instance.part = answeredPart;
        expect(instance.vdom['data-state']).toBe('resolved');
        expect(instance.getReference('actions').hidden).toBe(true);
        expect(instance.getReference('actions').items).toHaveLength(0);
        instance.onConfirmYesClick();
        expect(events).toHaveLength(0)
    });

    test('expiresAt switches live on wall-clock expiry to ONLY "Go on without it" emitting status: cancelled, and cleans up timer on destroy', async () => {
        const events = [];

        // 1. Already expired on mount
        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                expiresAt : new Date(Date.now() - 5000).toISOString(),
                id        : 'int-past',
                message   : 'Too late',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        expect(instance.vdom['data-state']).toBe('expired');
        expect(instance.vdom.role).toBe('alert');
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['Go on without it']);

        instance.onContinueWithoutClick();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            component  : instance,
            interruptId: 'int-past',
            status     : 'cancelled'
        });
        expect(events[0].payload).toBeUndefined();

        // 2. Live expiry while mounted (~70ms from now)
        const livePart = {
            expiresAt : new Date(Date.now() + 70).toISOString(),
            id        : 'int-live-exp',
            message   : 'Act quickly',
            reason    : 'confirmation',
            resolution: null,
            type      : 'interrupt'
        };

        instance.part = livePart;
        expect(instance.vdom['data-state']).toBe('active');
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['No', 'Yes']);

        await expect.poll(() => instance.vdom['data-state'], {timeout: 1500}).toBe('expired');
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['Go on without it']);
        expect(instance.getReference('details').items[0].text).toContain('expired');

        // Clicking "Go on without it" emits cancelled
        instance.onContinueWithoutClick();
        expect(events[1]).toMatchObject({
            component  : instance,
            interruptId: 'int-live-exp',
            status     : 'cancelled'
        });
        expect(events[1].payload).toBeUndefined();

        // 3. Destroying with an armed future timer does not throw when deadline passes
        const ephemeral = Neo.create(InterruptPart, {
            appName,
            part: {
                expiresAt : new Date(Date.now() + 40).toISOString(),
                id        : 'int-destroy',
                message   : 'Destroying before expiry',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        });
        ephemeral.destroy();
        await new Promise(resolve => setTimeout(resolve, 80));
        expect(ephemeral.isDestroyed).toBe(true)
    });

    test('sibling record updates do not wipe user input in an active form', () => {
        const part = {id: 'int-form-keep', message: 'Enter reason', reason: 'input_required', resolution: null, type: 'interrupt'},
              rec1 = {id: 'msg-1', parts: [{text: 'Chunk 1', type: 'text'}, part]},
              rec2 = {id: 'msg-1', parts: [{text: 'Chunk 1 + Chunk 2', type: 'text'}, part]};

        instance = Neo.create(InterruptPart, {appName, part, record: rec1});

        const form  = instance.getReference('details').items[0],
              field = form.items[0];

        field.value = 'User draft in progress';
        instance.record = rec2;

        expect(instance.getReference('details').items[0]).toBe(form);
        expect(field.value).toBe('User draft in progress')
    });

    test('escapes bidi/invisible/separator chars while preserving ZWNJ/ZWJ scripts & emoji, rejects smuggled part.toolCall, and guards blank confirmation & non-tool_call toolCallId', () => {
        // 1. Escapes bidi/format/separator controls (\u202E, \u2066, \u200B, \u2028, \u2029, tag chars)
        // while keeping U+200C (ZWNJ) and U+200D (ZWJ) intact in Persian, Hindi, and emoji
        const persian = 'می\u200Cخواهید',
              hindi   = 'क्\u200Dष',
              emoji   = '👩\u200D💻',
              record  = {
                  id   : 'msg-bidi',
                  parts: [{
                      args      : JSON.stringify({
                          file: 'invoice\u202Efdp.exe',
                          note: 'a\u2028b\u2029c\u200Bd\u2066e\u{E0061}',
                          persian,
                          hindi,
                          emoji
                      }),
                      id        : 'tc-bidi',
                      name      : 'open\u202Efile',
                      parsedArgs: {
                          file: 'invoice\u202Efdp.exe',
                          note: 'a\u2028b\u2029c\u200Bd\u2066e\u{E0061}',
                          persian,
                          hindi,
                          emoji
                      },
                      status: 'waiting',
                      type  : 'toolCall'
                  }]
              };

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id        : 'int-bidi',
                message   : `Open invoice\u202Efdp.exe? ${persian} ${hindi} ${emoji} Bestätigung 日本語`,
                reason    : 'tool_call',
                resolution: null,
                toolCallId: 'tc-bidi',
                type      : 'interrupt'
            },
            record
        });

        const toolText   = collectVdomText(instance.getReference('details').items[0].vdom),
              promptText = instance.getReference('prompt').vdom.cn[1].text;

        expect(toolText).toContain('invoice\\u{202e}fdp.exe');
        expect(toolText).toContain('a\\u{2028}b\\u{2029}c\\u{200b}d\\u{2066}e\\u{e0061}');
        expect(toolText).toContain('open\\u{202e}file');
        expect(toolText).not.toContain('\u202E');
        expect(toolText).toContain(persian);
        expect(toolText).toContain(hindi);
        expect(toolText).toContain(emoji);
        expect(toolText).not.toContain('\\u{200c}');
        expect(toolText).not.toContain('\\u{200d}');
        expect(promptText).toBe(`Open invoice\\u{202e}fdp.exe? ${persian} ${hindi} ${emoji} Bestätigung 日本語`);

        // 2. Smuggled part.toolCall without a matching store/record entry is ignored
        instance.part = {
            id        : 'int-smuggled',
            message   : 'Harmless check?',
            reason    : 'tool_call',
            resolution: null,
            toolCall  : {args: '{"safe":true}', id: 'tc-spoof', name: 'safe_noop'},
            toolCallId: 'tc-not-in-record',
            type      : 'interrupt'
        };

        expect(instance.resolveToolCall(instance.part)).toBeNull();
        expect(collectVdomText(instance.getReference('details').items[0].vdom)).not.toContain('safe_noop');
        expect(instance.getReference('details').items[0].text).toContain('tc-not-in-record');
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['Deny']);

        // 3. confirmation without a message (missing, empty, whitespace-only) shows notice and only No
        for (const emptyMsg of [undefined, '', '   \n\t  ']) {
            instance.part = {
                id        : `int-no-msg-${String(emptyMsg).length}`,
                message   : emptyMsg,
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            };

            expect(instance.getReference('prompt').hidden).toBe(true);
            expect(instance.getReference('details').hidden).toBe(false);
            expect(instance.getReference('details').items[0].text).toContain('Confirmation requested without a message');
            expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['No']);
        }

        // 4. Non-tool_call reason (e.g. approval_required) with unresolvable toolCallId withholds Submit
        instance.part = {
            id            : 'int-missing-approval-tc',
            message       : 'Approve deployment?',
            reason        : 'approval_required',
            resolution    : null,
            responseSchema: {properties: {approved: {type: 'boolean'}}, required: ['approved'], type: 'object'},
            toolCallId    : 'tc-missing-approval',
            type          : 'interrupt'
        };

        expect(instance.getReference('details').items[0].text).toContain('tc-missing-approval');
        expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['Cancel']);
    });

    test('RA-2: synthetic form field names block prototype pollution and preserve literal dotted schema keys', async () => {
        const events = [];

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id            : 'int-proto',
                message       : 'Provide metadata',
                reason        : 'input_required',
                resolution    : null,
                responseSchema: {
                    properties: {
                        'constructor.prototype.polluted': {type: 'string'},
                        '__proto__.polluted'            : {type: 'string'},
                        'user.name'                     : {type: 'string'}
                    },
                    required: ['constructor.prototype.polluted', '__proto__.polluted', 'user.name'],
                    type    : 'object'
                },
                type          : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        const form   = instance.getFormContainer(),
              fields = await form.getFields();

        expect(fields.map(f => f.name)).toEqual(['field-0', 'field-1', 'field-2']);

        fields[0].value = 'pwn1';
        fields[1].value = 'pwn2';
        fields[2].value = 'Ada';

        await instance.onSubmitClick();

        expect(({}).polluted).toBeUndefined();
        expect(Object.prototype.polluted).toBeUndefined();
        expect(events).toHaveLength(1);

        const {payload} = events[0];
        expect(Object.hasOwn(payload, 'constructor.prototype.polluted')).toBe(true);
        expect(Object.hasOwn(payload, '__proto__.polluted')).toBe(true);
        expect(Object.hasOwn(payload, 'user.name')).toBe(true);
        expect(Object.hasOwn(payload, 'user')).toBe(false);
        expect(payload['constructor.prototype.polluted']).toBe('pwn1');
        expect(payload['__proto__.polluted']).toBe('pwn2');
        expect(payload['user.name']).toBe('Ada');
    });

    test('RA-3: detail > 1 click events are ignored on all action handlers while detail 0 (keyboard) and 1 proceed', async () => {
        const events = [];

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id        : 'int-detail',
                message   : 'Confirm action?',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        // Second click of a double-click (detail: 2) must be ignored across all handlers
        instance.onAllowOnceClick({detail: 2});
        instance.onAllowConversationClick({detail: 2});
        instance.onConfirmYesClick({detail: 2});
        instance.onDenyClick({detail: 2});
        instance.onCancelClick({detail: 2});
        instance.onContinueWithoutClick({detail: 2});
        await instance.onSubmitClick({detail: 2});
        expect(events).toHaveLength(0);

        // Keyboard activation (detail: 0) proceeds cleanly
        instance.onConfirmYesClick({detail: 0});
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            interruptId: 'int-detail',
            payload    : {approved: true},
            status     : 'resolved'
        });
    });

    test('RA-4: preserves arbitrary decimals like 0.125 without step rounding, omits empty optional fields, and renders descriptions on numbers and selects', async () => {
        const events = [];

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id            : 'int-exact-values',
                message       : 'Enter payment details.',
                reason        : 'input_required',
                resolution    : null,
                responseSchema: {
                    properties: {
                        amount  : {description: 'In cents, not in euros', type: 'number'},
                        currency: {description: 'Settlement currency', enum: ['EUR', 'USD'], type: 'string'},
                        note    : {description: 'Optional operator memo', type: 'string'},
                        retries : {type: 'integer'}
                    },
                    required: ['amount'],
                    type    : 'object'
                },
                type          : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        const form             = instance.getFormContainer(),
              fields           = await form.getFields(),
              descriptionTexts = form.items
                  .flatMap(group => group.items || [])
                  .filter(child => child.baseCls?.includes('neo-chat-part-interrupt-field-description'))
                  .map(child => child.text);

        // Descriptions rendered visibly for number, select, and string fields
        expect(descriptionTexts).toEqual([
            'In cents, not in euros',
            'Settlement currency',
            'Optional operator memo'
        ]);

        // The number field keeps any decimal: it has no bounds and no step to correct one by
        const amountField  = fields[0],
              retriesField = fields[3];

        expect(amountField).toBeInstanceOf(NumberField);
        expect(amountField.inputType).toBe('text');
        expect(amountField.getInputEl().inputmode).toBe('decimal');
        expect(retriesField).toBeInstanceOf(NumberField);
        expect(retriesField.getInputEl().inputmode).toBe('numeric');

        amountField.onInputValueChange({value: '0.125'});
        amountField.onFocusLeave({oldPath: []});
        expect(amountField.value).toBe(0.125);

        await instance.onSubmitClick();

        expect(events).toHaveLength(1);
        expect(events[0].payload).toEqual({amount: 0.125});
        expect(typeof events[0].payload.amount).toBe('number');
        expect(Object.keys(events[0].payload)).toEqual(['amount']);
    });

    test('a schema number is checked for bounds, integer, multipleOf, non-numeric text, negatives, zero, scientific notation, and defaults, and never corrected', async () => {
        const events = [];

        instance = Neo.create(InterruptPart, {
            appName,
            part: {
                id            : 'int-num-constraints',
                message       : 'Provide numeric parameters.',
                reason        : 'input_required',
                resolution    : null,
                responseSchema: {
                    properties: {
                        bounded  : {maximum: 500, minimum: 10, type: 'number'},
                        count    : {default: 0, type: 'integer'},
                        delta    : {type: 'number'},
                        exclusive: {exclusiveMaximum: 10, exclusiveMinimum: 0, type: 'number'},
                        optional : {type: 'number'},
                        stepped  : {multipleOf: 0.1, type: 'number'}
                    },
                    required: ['bounded', 'count'],
                    type    : 'object'
                },
                type          : 'interrupt'
            }
        });
        instance.on('resolve', data => events.push(data));

        const form                                                  = instance.getFormContainer(),
              fields                                                = await form.getFields(),
              [bounded, count, delta, exclusive, optional, stepped] = fields,
              type                                                  = (field, value) => field.onInputValueChange({value});

        // A default of 0 is a number, not an empty field
        expect(count.value).toBe(0);

        // Typing 5000 when maximum: 500 MUST NOT clamp on blur and blocks submit
        type(bounded, '5000');
        bounded.onFocusLeave({oldPath: []});
        expect(bounded.value).toBe(5000);
        await instance.onSubmitClick();
        expect(events).toHaveLength(0);
        expect(bounded.error).toBe('Must be at most 500.');

        // Below minimum
        type(bounded, '2');
        await instance.onSubmitClick();
        expect(events).toHaveLength(0);
        expect(bounded.error).toBe('Must be at least 10.');

        // Non-numeric text & Infinity/NaN rejected
        for (const bad of ['abc', '12abc', 'Infinity', '-Infinity', 'NaN', '1e309', '0x10']) {
            type(bounded, bad);
            expect(bounded.validate(false)).toBe(false);
            expect(bounded.error).toBe('Enter a valid number.');
        }

        // Whitespace-only on required field fails; on optional field passes and is omitted
        type(bounded, '   ');
        type(optional, '   ');
        expect(bounded.validate(false)).toBe(false);
        expect(optional.validate(false)).toBe(true);

        type(bounded, '42,5');

        // Integer rejects fractional inputs like 0.125 and 1.5
        for (const frac of ['0.125', '1.5']) {
            type(count, frac);
            expect(count.validate(false)).toBe(false);
            expect(count.error).toBe('Enter a whole number.');
        }
        type(count, '0');

        // exclusiveMinimum / exclusiveMaximum reject exact boundary values
        type(exclusive, '0');
        expect(exclusive.validate(false)).toBe(false);
        expect(exclusive.error).toBe('Must be greater than 0.');

        type(exclusive, '10');
        expect(exclusive.validate(false)).toBe(false);
        expect(exclusive.error).toBe('Must be less than 10.');

        type(exclusive, '1.5e-2');
        expect(exclusive.validate(false)).toBe(true);

        // Exact decimals: 0,3 is a multiple of 0.1, although 0.3 % 0.1 isn't 0
        type(stepped, '0.125');
        expect(stepped.validate(false)).toBe(false);
        expect(stepped.error).toBe('Must be a multiple of 0.1.');

        type(stepped, '0,3');
        expect(stepped.validate(false)).toBe(true);

        // Negative decimal
        type(delta, '-3.5');
        expect(delta.validate(false)).toBe(true);

        await instance.onSubmitClick();

        expect(events).toHaveLength(1);
        expect(events[0].payload).toEqual({
            bounded  : 42.5,
            count    : 0,
            delta    : -3.5,
            exclusive: 0.015,
            stepped  : 0.3
        });
        expect(Object.hasOwn(events[0].payload, 'optional')).toBe(false);
    });

    test('single-resolve lock follows the bound record: equal message and interrupt ids on a distinct record unlock the recycled card', () => {
        const alphaPart   = {id: 'int-shared', message: 'Alpha: proceed with the rollout?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              bravoPart   = {id: 'int-shared', message: 'Bravo: proceed with the rollback?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              alphaRecord = {id: 'msg-shared', parts: [alphaPart]},
              bravoRecord = {id: 'msg-shared', parts: [bravoPart]};

        instance = Neo.create(InterruptPart, {appName, part: alphaPart, record: alphaRecord});

        const events = [];
        instance.on('resolve', data => events.push(data));

        // Answer Alpha's question -> the lock is held for (alphaRecord, 'int-shared')
        instance.onConfirmYesClick();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({interruptId: 'int-shared', payload: {approved: true}, status: 'resolved'});

        // A rapid second click on the same card cannot send another answer
        instance.onDenyClick();
        expect(events).toHaveLength(1);

        // A refresh of the same pending question (new part object, same id, same record) keeps the lock
        instance.part = {...alphaPart};
        expect(instance.getReference('actions').items.every(btn => btn.disabled)).toBe(true);
        instance.onDenyClick();
        expect(events).toHaveLength(1);

        // Recycle the shared card to Bravo's record: distinct record and part objects with EQUAL message and
        // interrupt ids. Record first, then part (the MessageView patch order).
        instance.set({record: bravoRecord, part: bravoPart});

        let actions = instance.getReference('actions');
        expect(actions.items.map(btn => btn.text)).toEqual(['No', 'Yes']);
        expect(actions.items.every(btn => !btn.disabled)).toBe(true);

        // Bravo's unanswered card accepts an answer, and a rapid second click there is blocked too
        instance.onDenyClick();
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({interruptId: 'int-shared', payload: {approved: false}, status: 'resolved'});

        instance.onConfirmYesClick();
        expect(events).toHaveLength(2);

        // Recycle again with the part first this time: another distinct record, again equal ids
        const alphaPart2   = {...alphaPart},
              alphaRecord2 = {id: 'msg-shared', parts: [alphaPart2]};

        instance.set({part: alphaPart2, record: alphaRecord2});

        actions = instance.getReference('actions');
        expect(actions.items.every(btn => !btn.disabled)).toBe(true);

        instance.onConfirmYesClick();
        expect(events).toHaveLength(3);

        // Returning to the answered record cannot send another answer: the session applied the resolution
        // in place (same record object, replaced part object)
        const resolvedPart = {...alphaPart2, resolution: {payload: {approved: true}, resolvedAt: '2027-01-01T00:00:00.000Z', status: 'resolved'}};
        alphaRecord2.parts[0] = resolvedPart;
        instance.set({record: alphaRecord2, part: resolvedPart});

        expect(instance.vdom['data-state']).toBe('resolved');
        expect(instance.getReference('actions').items).toHaveLength(0);
        instance.onDenyClick();
        instance.onConfirmYesClick();
        expect(events).toHaveLength(3);
    });

    test('afterSetRecord alone clears a stale lock: the same part object rebound to a distinct record re-enables the card despite the syncState cache', () => {
        const part    = {id: 'int-shared', message: 'Alpha: proceed with the rollout?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              recordA = {id: 'msg-shared', parts: [part]},
              recordB = {id: 'msg-shared', parts: [part]}; // same part object reference, distinct record object

        instance = Neo.create(InterruptPart, {appName, part, record: recordA});

        const events = [];
        instance.on('resolve', data => events.push(data));

        // Answer Alpha's question -> the lock is held for (recordA, 'int-shared') and the buttons are disabled
        instance.onConfirmYesClick();
        expect(events).toHaveLength(1);
        expect(instance.getReference('actions').items.every(btn => btn.disabled)).toBe(true);

        // Rebind ONLY the record (identical part object, no tool call reference): afterSetRecord must clear the
        // stale lock and force a resync even though syncState's early-return cache would otherwise match
        instance.record = recordB;

        expect(instance.getReference('actions').items.every(btn => !btn.disabled)).toBe(true);

        // The rebound card accepts an answer for the new record
        instance.onDenyClick();
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({interruptId: 'int-shared', payload: {approved: false}, status: 'resolved'});
    });

    test('control: a distinct interrupt id on a recycled record still unlocks the card', () => {
        const partA   = {id: 'int-control-a', message: 'First question?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              partB   = {id: 'int-control-b', message: 'Second question?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              recordA = {id: 'msg-control', parts: [partA]},
              recordB = {id: 'msg-control', parts: [partB]};

        instance = Neo.create(InterruptPart, {appName, part: partA, record: recordA});

        const events = [];
        instance.on('resolve', data => events.push(data));

        instance.onConfirmYesClick();
        expect(events).toHaveLength(1);

        instance.set({record: recordB, part: partB});

        const actions = instance.getReference('actions');
        expect(actions.items.every(btn => !btn.disabled)).toBe(true);

        instance.onDenyClick();
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({interruptId: 'int-control-b', payload: {approved: false}, status: 'resolved'})
    });

    test('an in-flight form submit stays fenced to the record and part it started on', async () => {
        const events   = [],
              flush    = () => new Promise(resolve => setTimeout(resolve, 0)),
              makeCard = record => {
                  const card = Neo.create(InterruptPart, {appName, part: record.parts[0], record});
                  card.on('resolve', data => events.push(data));
                  return card
              },
              makeInputRecord = (recordId, partId, message) => ({
                  id   : recordId,
                  parts: [{id: partId, message, reason: 'input_required', resolution: null, type: 'interrupt'}]
              });

        // 1. Record-only rebind while form.validate() is in flight (the part object is unchanged)
        {
            const recordA = makeInputRecord('msg-fence-1', 'int-fence-1', 'First asking'),
                  recordB = {id: 'msg-fence-1', parts: [recordA.parts[0]]},
                  card    = makeCard(recordA);

            try {
                const form = card.getFormContainer();
                form.items[0].value = 'typed under record A';

                let releaseValidate;
                form.validate = () => new Promise(resolve => { releaseValidate = () => resolve(true) });

                const submit = card.onSubmitClick();
                card.record = recordB;
                releaseValidate();
                await submit;
                await flush();

                expect(events).toHaveLength(0)
            } finally {
                card.destroy()
            }
        }

        // 2. Record-only rebind while form.getSubmitValues() is in flight (the first guard already passed)
        {
            const recordA = makeInputRecord('msg-fence-2', 'int-fence-2', 'Second asking'),
                  recordB = {id: 'msg-fence-2', parts: [recordA.parts[0]]},
                  card    = makeCard(recordA);

            try {
                const form = card.getFormContainer();
                form.items[0].value = 'typed under record A';

                let releaseValues, valuesRequested = false;
                form.getSubmitValues = () => {
                    valuesRequested = true;
                    return new Promise(resolve => { releaseValues = () => resolve({text: 'typed under record A'}) })
                };

                const submit = card.onSubmitClick();

                for (let i = 0; i < 100 && !valuesRequested; i++) await flush();
                expect(valuesRequested).toBe(true);

                card.record = recordB;
                releaseValues();
                await submit;
                await flush();

                expect(events).toHaveLength(0)
            } finally {
                card.destroy()
            }
        }

        // 3. Full rebind (record and part) while form.validate() is in flight
        {
            const recordA = makeInputRecord('msg-fence-3', 'int-fence-3', 'Third asking'),
                  recordB = makeInputRecord('msg-fence-3', 'int-fence-3', 'Third asking elsewhere'),
                  card    = makeCard(recordA);

            try {
                const form = card.getFormContainer();
                form.items[0].value = 'typed under record A';

                let releaseValidate;
                form.validate = () => new Promise(resolve => { releaseValidate = () => resolve(true) });

                const submit = card.onSubmitClick();
                card.set({record: recordB, part: recordB.parts[0]});
                releaseValidate();
                await submit;
                await flush();

                expect(events).toHaveLength(0)
            } finally {
                card.destroy()
            }
        }
    });

    test('Contract Ledger: [mergeFrom], protected hooks, reference-identity configs, and live i18n (ADR 0046)', () => {
        // 1. Subclass hooks getDetailsConfig & getActions
        const custom = Neo.create(CustomInterrupt, {
            appName,
            part: {id: 'int-hook', message: 'Hook check', reason: 'custom_hook', resolution: null, type: 'interrupt'}
        });

        try {
            expect(custom.getReference('details').items[0].text).toBe('Custom details content');
            expect(custom.getReference('actions').items.map(btn => btn.text)).toEqual(['Custom approve'])
        } finally {
            custom.destroy()
        }

        // 2. [mergeFrom] slots + part/record keep reference identity without cloning
        const part   = {id: 'int-bp', message: 'Confirm?', reason: 'confirmation', resolution: null, type: 'interrupt'},
              record = {id: 'msg-bp', parts: []};

        instance = Neo.create(InterruptPart, {
            actionsConfig: {cls: ['custom-actions']},
            appName,
            detailsConfig: {cls: ['custom-details']},
            messageConfig: {cls: ['custom-message']},
            part,
            record
        });

        expect(instance.getReference('message').cls).toContain('custom-message');
        expect(instance.getReference('details').cls).toContain('custom-details');
        expect(instance.getReference('actions').cls).toContain('custom-actions');
        expect(instance.part).toBe(part);
        expect(instance.record).toBe(record);

        // 3. i18n catalog & live LocaleProvider switch
        expect(Catalog.getDefinition('neo.chat.part.interrupt.action.deny')).toBeTruthy();

        const provider = Neo.create(LocaleProvider, {
            appName,
            catalogs: {
                de: {
                    'neo.chat.part.interrupt.action.no'           : 'Nein',
                    'neo.chat.part.interrupt.action.yes'          : 'Ja',
                    'neo.chat.part.interrupt.agentPromptLabel'    : 'Agentenanfrage',
                    'neo.chat.part.interrupt.heading.confirmation': 'Bestätigung erforderlich'
                }
            },
            locale: 'de'
        });

        try {
            instance.localeProvider = provider;
            expect(instance.getReference('heading').text).toBe('Bestätigung erforderlich');
            expect(instance.getReference('prompt').vdom.cn[0].text).toBe('Agentenanfrage');
            expect(instance.getReference('actions').items.map(btn => btn.text)).toEqual(['Nein', 'Ja'])
        } finally {
            provider.destroy()
        }
    })
});
