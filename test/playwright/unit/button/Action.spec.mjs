import {setup} from '../../setup.mjs';

const appName = 'ButtonActionTest';

setup({appConfig: {name: appName}});

import {expect, test} from '@playwright/test';
import {mock}         from 'node:test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Action         from '../../../../src/manager/Action.mjs';
import Button         from '../../../../src/button/Base.mjs';
import Application    from '../../../../src/controller/Application.mjs';

test.describe('A button dispatches its saved action', () => {
    let button;

    test.beforeEach(() => {
        button = Neo.create(Button, {appName, useRippleEffect: false})
    });

    test.afterEach(() => {
        button.destroy()
    });

    test('a click and a held press supply the same runtime host and writer, ignoring event fields', async () => {
        const answer = {status: 'refused', message: 'ButtonActionTest does not allow set'},
              run    = mock.method(Action, 'run', () => answer),
              event  = {host: {}, writer: 'agent', action: {remove: 'record'}},
              edit   = {set: {status: 'won'}, on: 'record'};

        try {
            button.handlerScope = event.host;
            button.handler = edit;
            button.onClick(event);
            expect(button.handler).toEqual(edit);
            expect(button.callHandler(event)).toBe(answer);

            const list = [edit, {set: {text: 'Done'}}];
            button.handler = list;
            button.repeat = true;
            const hold = button.onRepeatPressStart(event);
            button.onRepeatPressEnd({});
            await hold;

            expect(run.mock.callCount()).toBe(3);
            run.mock.calls.forEach(({arguments: args}, index) => {
                expect(args).toHaveLength(1);
                expect(Object.keys(args[0]).sort()).toEqual(['action', 'host', 'writer']);
                expect(args[0].host).toBe(button);
                expect(args[0].writer).toBe('person');
                expect(args[0].action).toEqual(index === 2 ? list : edit)
            })
        } finally {
            run.mock.restore()
        }
    });

    test('functions still receive the event and names still resolve against handlerScope', () => {
        const event = {detail: 0}, calls = [],
              scope = {save(data) {calls.push([this, data])}};

        button.handler = data => calls.push([button, data]);
        button.onClick(event);
        button.handlerScope = scope;
        button.handler = 'save';
        button.onClick(event);
        button.handler = null;
        button.onClick(event);

        expect(calls).toHaveLength(2);
        expect(calls[0][1]).toBe(event);
        expect(calls[1][0]).toBe(scope);
        expect(calls[1][1]).toBe(event)
    });

    test('each application has its own plain grant config, defaulting to null', () => {
        const app     = Neo.create(Application, {name: 'ActionGrantTest', windowId: 2}),
              sibling = Neo.create(Application, {name: 'ActionGrantTest', windowId: 2, actionGrants: {person: ['remove']}});

        try {
            expect(app.actionGrants).toBeNull();
            app.set({actionGrants: {person: ['set']}});
            expect(app.actionGrants).toEqual({person: ['set']});
            app.set({actionGrants: {person: []}});
            expect(app.actionGrants.person).toEqual([]);
            expect(sibling.actionGrants).toEqual({person: ['remove']})
        } finally {
            sibling.destroy();
            app.destroy()
        }
    })
});
