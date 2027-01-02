import {setup} from '../../setup.mjs';

const appName = 'AgentLightTest';

setup({
    neoConfig: {
        allowAiClientInTests: true,
        unitTestMode        : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import Container       from '../../../../src/container/Base.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import StateProvider   from '../../../../src/state/Provider.mjs';

const ada    = {agentId: 'neo-opus-ada',     sessionId: 'ada-1'},
      julia  = {agentId: 'neo-gemini-julia', sessionId: 'julia-1'},
      window = 'window-1';

/**
 * Which request leaves a light, on what, and what it says. What a light looks like, how long it shines and where its tags
 * sit is covered in a browser: `test/playwright/e2e/neural-link/AgentLight.spec.mjs`.
 */
test.describe('Neo.ai.AgentLight', () => {
    let button, client, container, lights, loaded, original, provider, showLight;

    test.beforeAll(async () => {
        await import('../../../../src/ai/Client.mjs');
        client = Neo.ai.Client
    });

    test.beforeEach(() => {
        original  = {agentLights: Neo.config.agentLights, apps: Neo.apps, getAddon: Neo.currentWorker.getAddon, insertThemeFiles: Neo.currentWorker.insertThemeFiles};
        lights    = [];
        loaded    = [];
        showLight = async data => {lights.push(data); return true};

        Neo.config.agentLights = {'neo-opus-ada': {color: '#efb146', name: 'Ada'}};

        Object.assign(Neo.currentWorker, {
            getAddon        : async (name, windowId) => {loaded.push([name, windowId]); return {show: data => showLight(data)}},
            insertThemeFiles: (windowId, proto, className) => loaded.push([className, windowId])
        });

        container = Neo.create(Container, {appName, id: 'light-container', items: [{module: Component, id: 'light-button', text: 'Neo.mjs'}], windowId: window});
        button    = Neo.getComponent('light-button');
        provider  = Neo.create(StateProvider, {component: container, data: {count: 1}, id: 'light-provider'});
        loaded    = []
    });

    test.afterEach(async () => {
        await client.handleAgentDisconnected(ada);
        await client.handleAgentDisconnected(julia);

        provider.destroy();
        container.destroy();

        Neo.apps               = original.apps;
        Neo.config.agentLights = original.agentLights;
        Object.assign(Neo.currentWorker, {getAddon: original.getAddon, insertThemeFiles: original.insertThemeFiles})
    });

    /**
     * @summary Sends a request as an agent and reads the lights it left.
     * @param {String} method
     * @param {Object} params
     * @param {Object} [writer=ada]
     * @returns {Promise<{lights: Object[], result: *}>}
     */
    const send = async (method, params, writer = ada) => {
        lights = [];

        const result = await client.handleRequest(method, params, writer);

        // Nobody waits for a light, so the test does
        await client.timeout(5);

        return {lights: lights.map(({id, name, text, windowId}) => ({id, name, text, windowId})), result}
    };

    test('a write leaves a light in the window of the component, with the name and the color of the agent', async () => {
        await send('set_instance_properties', {id: 'light-button', properties: {text: 'Paris'}});

        expect(button.text).toBe('Paris');
        expect(loaded).toEqual([['Neo.main.addon.AgentLight', window], ['AgentLight', window]]);
        expect(lights).toEqual([{
            agentId: 'neo-opus-ada', color: '#efb146', duration: 2000, glow: true, id: 'light-button', name: 'Ada', text: 'set text', windowId: window
        }])
    });

    test('each kind of write says what the agent did', async () => {
        const at = (id, text) => [{id, name: 'Ada', text, windowId: window}];

        expect((await send('set_instance_properties', {id: 'light-button', properties: {hidden: false, text: 'x'}})).lights).toEqual(at('light-button', 'set hidden, text'));
        expect((await send('call_method', {id: 'light-button', method: 'getTheme'})).lights).toEqual(at('light-button', 'called getTheme()'));
        expect((await send('modify_state_provider', {data: {count: 2}, providerId: 'light-provider'})).lights, 'a provider lights its component').toEqual(at('light-container', 'set count'));

        const {lights: added, result} = await send('call_method', {
            id: 'light-container', method: 'add', args: [{ntype: 'component', id: 'light-new'}], undoKind: 'create_component'
        });

        expect(result.result.id).toBe('light-new');
        expect(added).toEqual(at('light-new', 'added component'));

        expect((await send('call_method', {id: 'light-new', method: 'destroy', args: [true], undoKind: 'remove_component'})).lights,
            'what is gone leaves its light to its parent').toEqual(at('light-container', 'removed component'));

        Neo.apps = {...Neo.apps, [window]: {mainView: container, name: appName}};
        const setRoute = client.services.runtime.setRoute;
        client.services.runtime.setRoute = () => ({status: 'ok'});

        try {
            expect((await send('set_route', {hash: '/learn', windowId: window})).lights, 'a route lights the whole window').toEqual(at('light-container', 'went to /learn'));

            Neo.apps = {[window]: Neo.apps[window]};
            expect((await send('set_route', {hash: '/learn'})).lights, 'also the only window, which nobody has to name').toEqual(at('light-container', 'went to /learn'))
        } finally {
            client.services.runtime.setRoute = setRoute
        }
    });

    test('an undo lights up what it takes back', async () => {
        await send('set_instance_properties', {id: 'light-button', properties: {text: 'Paris'}});

        const {lights, result} = await send('undo', {});

        expect(result.undone).toBe(true);
        expect(button.text).toBe('Neo.mjs');
        expect(lights).toEqual([{id: 'light-button', name: 'Ada', text: 'set text', windowId: window}])
    });

    test('a read, a refused write and a request without an agent leave no light', async () => {
        expect((await send('get_instance_properties', {id: 'light-button', properties: ['text']})).lights).toEqual([]);
        expect((await send('get_component_tree', {rootId: 'light-container'})).lights).toEqual([]);

        // Julia holds the button, so Ada is refused
        expect((await send('set_instance_properties', {id: 'light-button', properties: {text: 'Julia'}}, julia)).lights).toHaveLength(1);
        lights = [];
        await expect(client.handleRequest('set_instance_properties', {id: 'light-button', properties: {text: 'Ada'}}, ada)).rejects.toThrow('Write denied');
        await client.timeout(5);
        expect(lights).toEqual([]);

        expect((await send('set_instance_properties', {id: 'light-container', properties: {width: 100}}, null)).lights).toEqual([])
    });

    test('a write that answers that it did nothing leaves no light', async () => {
        const {dock, interaction, runtime} = client.services,
              event                        = {events: [{targetId: 'light-button', type: 'click', windowId: window}]},
              at                           = (id, text) => [{id, name: 'Ada', text, windowId: window}],
              answers                      = [
                  [dock,        'execute_dock_operation', 'executeDockOperation', {componentId: 'light-container', descriptor: {operation: 'moveItem'}}, {applied: true},  {applied: false, errors: ['no']}, at('light-container', 'ran moveItem')],
                  [dock,        'restore_perspective',    'restorePerspective',   {componentId: 'light-container', name: 'Review'},                      {switched: true}, {errors: ['no'], switched: false}, at('light-container', 'opened Review')],
                  [runtime,     'open_component_window',  'openComponentWindow',  {componentId: 'light-button'},                                         {success: true},  {error: 'no', success: false}, at('light-button', 'opened window')],
                  [interaction, 'simulate_event',         'simulateEvent',        event,                                                                 true,             false, at('light-button', 'clicked')]
              ];

        for (const [service, method, handler, params, done, refused, light] of answers) {
            // The handler lives on the class, so an own property covers it for one request and leaves again
            service[handler] = async () => done;
            expect((await send(method, params)).lights, method).toEqual(light);
            service[handler] = async () => refused;
            expect((await send(method, params)).lights, `${method}, refused`).toEqual([]);
            delete service[handler]
        }
    });

    test('while an app shows no lights, a write loads nothing', async () => {
        Neo.config.agentLights = false;

        expect((await send('set_instance_properties', {id: 'light-button', properties: {text: 'Paris'}})).lights).toEqual([]);
        expect(loaded).toEqual([])
    });

    test('an agent the app does not list keeps its id as name, and a color of its own', () => {
        const [a, b] = ['agent-1', 'agent-2'].map(id => client.agentLight.getAgent(id));

        expect(a).toEqual({agentId: 'agent-1', color: client.agentLight.getColor('agent-1'), name: 'agent-1'});
        expect(a.color).toMatch(/^oklch\(0\.7 0\.16 \d+\)$/);
        expect(b.color).not.toBe(a.color);

        const [first, second] = ['agent-f57f26bf-a7e1-401d-9f39-b7093cc97c91', 'agent-0c1d2e3f-a7e1-401d-9f39-b7093cc97c91'].map(id => client.agentLight.getAgent(id));

        expect([first.name, second.name], 'a generated id is no name').toEqual(['agent', 'agent']);
        expect(first.color, 'the color still tells them apart').not.toBe(second.color);
        expect(client.agentLight.getName('f57f26bf-a7e1-401d-9f39-b7093cc97c91')).toBe('f57f26bf-a7e1-401d-9f39-b7093cc97c91');

        Neo.config.agentLights = true;
        expect(client.agentLight.getAgent('neo-opus-ada').name).toBe('neo-opus-ada')
    });

    test('a light that hangs or fails costs an agent nothing', async () => {
        const params = {id: 'light-button', properties: {text: 'Paris'}}, warn = console.warn, warnings = [];

        showLight = () => new Promise(() => {});
        expect(await client.handleRequest('set_instance_properties', params, ada), 'the answer does not wait').toEqual({success: true});

        console.warn = message => warnings.push(message);
        showLight    = async () => {throw new Error('window gone')};

        try {
            expect(await client.handleRequest('set_instance_properties', params, ada)).toEqual({success: true});
            await client.timeout(5)
        } finally {
            console.warn = warn
        }

        expect(warnings).toEqual(['Neo.ai.AgentLight: no light for set_instance_properties'])
    });

    test('an agent points with its own color and name, unless it asks for another color', async () => {
        await send('highlight_component', {componentId: 'light-button'});
        expect(lights).toEqual([{
            agentId: 'neo-opus-ada', color: '#efb146', duration: 2000, glow: false, id: 'light-button', name: 'Ada', windowId: window
        }]);

        await send('highlight_component', {componentId: 'light-button', options: {color: 'blue'}});
        expect(lights[0]).toMatchObject({color: 'blue', name: 'Ada'});

        Neo.config.agentLights = false;
        await send('highlight_component', {componentId: 'light-button'});
        expect(lights).toEqual([{color: 'red', duration: 2000, glow: false, id: 'light-button', windowId: window}])
    })
});
