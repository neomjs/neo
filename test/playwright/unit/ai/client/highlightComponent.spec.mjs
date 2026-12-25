import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'HighlightComponentTest'
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import AgentLight       from '../../../../../src/ai/AgentLight.mjs';
import Component        from '../../../../../src/component/Base.mjs';
import ComponentService from '../../../../../src/ai/client/ComponentService.mjs';

const appName = 'HighlightComponentTest';

/**
 * `highlight_component` belongs to the agent who points, `style` belongs to the app. The light is drawn by a main
 * thread addon in the component's window, so nothing of it reaches the component. The addon itself is covered in a
 * browser: `test/playwright/e2e/neural-link/HighlightComponent.spec.mjs`.
 */
test.describe('Neo.ai.client.ComponentService#highlightComponent', () => {
    let calls     = [],
        component = null,
        isVisible = true,
        service   = null,
        original;

    test.beforeEach(() => {
        original  = {getAddon: Neo.currentWorker.getAddon, insertThemeFiles: Neo.currentWorker.insertThemeFiles};
        calls     = [];
        isVisible = true;
        service   = Neo.create(ComponentService, {client: {agentLight: Neo.create(AgentLight)}});

        Object.assign(Neo.currentWorker, {
            getAddon: async (name, windowId) => {
                calls.push(['addon', name, windowId]);
                return {show: async data => {calls.push(['show', data]); return isVisible}}
            },
            insertThemeFiles: (windowId, proto, className) => calls.push(['sheet', className, windowId])
        })
    });

    test.afterEach(() => {
        component?.destroy();
        component = null;
        service.client.agentLight.destroy();
        service.destroy();
        Object.assign(Neo.currentWorker, original)
    });

    test('the light goes to the window of the component, with its sheet, and the component keeps its own style', async () => {
        component = Neo.create(Component, {appName, style: {color: 'rgb(1, 2, 3)'}, windowId: 'window-2'});
        calls     = [];

        expect(await service.highlightComponent({componentId: component.id, options: {color: 'blue', duration: 5}})).toEqual({success: true});

        expect(calls).toEqual([
            ['sheet', 'Neo.main.addon.AgentLight', 'window-2'],
            ['addon', 'AgentLight', 'window-2'],
            ['show', {color: 'blue', duration: 5, glow: false, id: component.id, windowId: 'window-2'}]
        ]);
        expect(component.style, 'the app\'s style holds only what the app put there').toEqual({color: 'rgb(1, 2, 3)'});
        expect(component.vdom.style).toEqual({color: 'rgb(1, 2, 3)'})
    });

    test('without options the frame is red and shines for two seconds, and box-shadow lets it glow', async () => {
        component = Neo.create(Component, {appName});

        await service.highlightComponent({componentId: component.id});
        await service.highlightComponent({componentId: component.id, options: {style: 'box-shadow'}});

        expect(calls.filter(([type]) => type === 'show').map(([, {color, duration, glow}]) => ({color, duration, glow}))).toEqual([
            {color: 'red', duration: 2000, glow: false},
            {color: 'red', duration: 2000, glow: true}
        ])
    });

    test('a style the app writes while a light shines stays, also when two lights overlap', async () => {
        component = Neo.create(Component, {appName, style: {color: 'black'}});

        await service.highlightComponent({componentId: component.id, options: {duration: 10}});
        component.style = {color: 'blue'};
        await service.highlightComponent({componentId: component.id, options: {duration: 10}});
        await service.timeout(60);

        expect(component.style).toEqual({color: 'blue'});
        expect(component.vdom.style).toEqual({color: 'blue'})
    });

    test('the answer says when there is nothing to see', async () => {
        component = Neo.create(Component, {appName});
        isVisible = false;

        expect(await service.highlightComponent({componentId: component.id})).toEqual({success: false})
    });

    test('an unknown component is refused before anything is loaded', async () => {
        await expect(service.highlightComponent({componentId: 'nobody'})).rejects.toThrow('Component not found: nobody');
        expect(calls).toEqual([])
    })
});
