import {setup} from '../../setup.mjs';

const appName = 'ButtonActionTest';

setup({appConfig: {name: appName}});

import {expect, test}   from '@playwright/test';
import {mock}           from 'node:test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Action           from '../../../../src/manager/Action.mjs';
import Button           from '../../../../src/button/Base.mjs';
import Container        from '../../../../src/container/Base.mjs';
import EffectButton     from '../../../../src/button/Effect.mjs';
import FunctionalButton from '../../../../src/functional/button/Base.mjs';
import Application      from '../../../../src/controller/Application.mjs';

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

test.describe('Effect and functional buttons dispatch their saved action', () => {
    const event = {detail: 0};

    let app, root, effect, functional, run;

    /**
     * @summary Clicks a button and waits for the action run that click started, if any.
     * @param {Neo.component.Abstract} button
     * @returns {Promise<Object|undefined>} The result of the action run
     */
    const click = async button => {
        let count = run.mock.callCount();

        button.onClick(event);
        return run.mock.callCount() > count ? run.mock.calls[count].result : undefined
    };

    test.beforeEach(() => {
        app  = Neo.appsByName[appName][0];
        root = Neo.create(Container, {
            appName,
            items: [
                {module: EffectButton,     reference: 'effect',     badgeText: 'New', text: 'Save', useRippleEffect: false},
                {module: FunctionalButton, reference: 'functional', badgeText: 'New', text: 'Save', useRippleEffect: false}
            ]
        });
        app.mainView = root;
        effect       = root.getReference('effect');
        functional   = root.getReference('functional');
        run          = mock.method(Action, 'run')
    });

    test.afterEach(() => {
        run.mock.restore();
        delete app.actionGrants;
        delete app.mainView;
        root.destroy()
    });

    test('a call changes the badge once per click, and a list runs in order', async () => {
        for (let button of [effect, functional]) {
            button.handler = {set: {badgeText: 'Clicked'}};
            expect((await click(button)).status).toBe('committed');
            expect(button.badgeText).toBe('Clicked');
            expect(button.handler).toEqual({set: {badgeText: 'Clicked'}});

            button.handler = [{set: {badgeText: 'One'}}, {set: {badgeText: 'Two'}}];
            let result = await click(button);
            expect(result.status).toBe('committed');
            expect(result.results.map(({value}) => value.badgeText)).toEqual(['One', 'Two']);
            expect(button.badgeText).toBe('Two')
        }

        expect(run.mock.callCount()).toBe(4);
        run.mock.calls.forEach(({arguments: [args]}, index) => {
            expect(args.host).toBe(index < 2 ? effect : functional);
            expect(args.writer).toBe('person')
        })
    });

    test('without the grant nothing is written, and two apps in one window follow their own grants', async () => {
        let otherRoot = Neo.create(Container, {
                appName,
                items: [{module: FunctionalButton, reference: 'functional', badgeText: 'New', useRippleEffect: false}]
            }),
            otherButton = otherRoot.getReference('functional'),
            otherApp    = {...app, mainView: otherRoot, actionGrants: {person: ['set']}};

        app.actionGrants = {person: []};
        Neo.appsByName[appName].push(otherApp);

        try {
            for (let button of [effect, functional, otherButton]) {
                button.handler = {set: {badgeText: 'Clicked'}}
            }

            expect((await click(effect)).status).toBe('refused');
            expect((await click(functional)).status).toBe('refused');
            expect(effect.badgeText).toBe('New');
            expect(functional.badgeText).toBe('New');

            expect((await click(otherButton)).status).toBe('committed');
            expect(otherButton.badgeText).toBe('Clicked')
        } finally {
            Neo.appsByName[appName].pop();
            otherRoot.destroy()
        }
    });

    test('functions, names and handlerScope work as before in all three buttons', async () => {
        let button = Neo.create(Button, {appName, useRippleEffect: false});

        try {
            for (let item of [button, effect, functional]) {
                let calls = [],
                    scope = {save(data) {calls.push([this, data])}};

                item.handler = function(data) {calls.push([this, data])};
                expect(await click(item)).toBeUndefined();
                item.handlerScope = scope;
                item.handler = 'save';
                await click(item);
                item.handler = null;
                await click(item);

                expect(calls).toHaveLength(2);
                expect(calls[0][1]).toBe(event);
                expect(calls[1][0]).toBe(scope);
                expect(calls[1][1]).toBe(event)
            }

            expect(run.mock.callCount()).toBe(0)
        } finally {
            button.destroy()
        }
    })
});
