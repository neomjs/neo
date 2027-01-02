import {setup} from '../../setup.mjs';

const appName = 'PopoutPluginTest';

setup({appConfig: {name: appName}});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Component        from '../../../../src/component/Base.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';
import Container        from '../../../../src/container/Base.mjs';
import Popout           from '../../../../src/plugin/Popout.mjs';

const popup = 'popoutWindow';

let calls, first, main, on, owner, plugin, second, un, view, windowConfigs, worker;

test.beforeEach(() => {
    ({Main: main, windowConfigs} = Neo);
    ({on, un}                    = Neo.currentWorker);

    // The worker of the unit tests has no events
    worker = Neo.create(Component, {appName});
    Neo.currentWorker.on = data => worker.on(data);
    Neo.currentWorker.un = data => worker.un(data);

    calls    = [];
    Neo.Main = {
        ...main,
        getWindowData  : async () => ({innerHeight: 700, outerHeight: 780, screenLeft: 10, screenTop: 20}),
        windowClose    : async data => {calls.push(['close', data]); return true},
        windowCloseSelf: async data => {calls.push(['closeSelf', data]); return true},
        windowFocus    : async data => {calls.push(['focus', data]); return true},
        windowOpen     : async data => {calls.push(['open', data]); return true}
    };

    owner  = Neo.create(Container, {appName, items: [{module: Component}, {module: Component}], plugins: [{module: Popout, url: './child/index.html'}], theme: 'neo-theme-neo-dark', windowId: 'home'});
    plugin = owner.getPlugin('popout');
    view   = Neo.create(Container, {appName, windowId: popup});

    [first, second] = owner.items;

    owner.getDomRect  = async () => ({height: 300, left: 40, top: 100, width: 500});
    Neo.apps[popup]   = {mainView: view};
    Neo.windowConfigs = {[popup]: {url: {search: `?id=${plugin.id}`}}}
});

test.afterEach(() => {
    [owner, view, worker].forEach(item => item.isDestroyed || item.destroy());
    delete Neo.apps[popup];
    Object.assign(Neo.currentWorker, {on, un});
    Object.assign(Neo, {Main: main, windowConfigs})
});

test('the window opens where the container stands, and names it in its address', async () => {
    expect(await plugin.open()).toBe(true);
    expect(calls).toEqual([['open', {
        url           : `./child/index.html?id=${plugin.id}`,
        windowFeatures: 'height=300,left=50,top=200,width=500',
        windowId      : owner.windowId,
        windowName    : plugin.id
    }]])
});

test('calls which come while it opens share one window, and a later one brings it to the front', async () => {
    expect(await Promise.all([plugin.open(), plugin.open()])).toEqual([true, true]);
    expect(calls.map(([name]) => name)).toEqual(['open']);

    expect(await plugin.open()).toBe(true);
    expect(calls.slice(1)).toEqual([['focus', {windowId: owner.windowId, windowName: plugin.id}]])
});

test('a window which closed before it had joined is opened again', async () => {
    await plugin.open();
    Neo.Main.windowFocus = async () => false;

    expect(await plugin.open()).toBe(true);
    expect(calls.map(([name]) => name)).toEqual(['open', 'open'])
});

test('the same items go there and come back, in their order', async () => {
    const events = [];

    owner.on({popin: () => events.push('popin'), popout: data => events.push(data.target)});
    await plugin.open();
    worker.fire('connect', {windowId: popup});

    expect(owner.items).toEqual([]);
    expect(view.items).toEqual([first, second]);
    expect(first.windowId).toBe(popup);
    expect(view.theme).toBe('neo-theme-neo-dark');
    expect(plugin.target).toBe(view);

    worker.fire('disconnect', {windowId: popup});

    expect(owner.items).toEqual([first, second]);
    expect(first.windowId).toBe(owner.windowId);
    expect(first.isDestroyed).toBeFalsy();
    expect(plugin.target).toBe(null);
    expect(events).toEqual([view, 'popin'])
});

test('after a reload the items are there again, and the window still goes with its owner', async () => {
    await plugin.open();
    ['connect', 'disconnect', 'connect'].forEach(name => worker.fire(name, {windowId: popup}));

    expect(view.items).toEqual([first, second]);

    owner.destroy();

    expect(view.items).toEqual([]);
    expect(calls.at(-1)[0]).toBe('close')
});

test('the window which opened the other one closes it, wherever the owner lives by then', async () => {
    const {windowId} = owner;

    expect(await plugin.close()).toBe(false);
    await plugin.open();
    owner.windowId = 'another';
    await plugin.close();

    expect(calls.at(-1)).toEqual(['close', {names: [plugin.id], windowId}])
});

test('the window follows a theme switch at home', async () => {
    const home                      = Neo.create(Container, {appName, theme: 'neo-theme-neo-dark'}),
          {appName: name, windowId} = owner,
          before                    = Neo.apps[windowId];

    Neo.apps[windowId] = {mainView: home, name};
    owner.set({parentComponent: home, theme: null});

    try {
        await plugin.open();
        worker.fire('connect', {windowId: popup});
        expect(view.theme).toBe('neo-theme-neo-dark');

        home.theme = 'neo-theme-neo-light';
        expect(view.theme).toBe('neo-theme-neo-light')
    } finally {
        before ? Neo.apps[windowId] = before : delete Neo.apps[windowId];
        owner.destroy();
        home.destroy()
    }
});

test('a window of someone else moves nothing', () => {
    Neo.windowConfigs[popup].url.search = '?id=another';
    worker.fire('connect', {windowId: popup});
    worker.fire('connect', {windowId: 'unknown'});
    worker.fire('disconnect', {windowId: popup});

    expect(owner.items).toEqual([first, second]);
    expect(plugin.target).toBe(null)
});

test('a window which the browser refuses leaves everything as it is', async () => {
    Neo.Main.windowOpen = async () => false;

    expect(await plugin.open()).toBe(false);
    owner.destroy();
    expect(calls).toEqual([])
});

test('an owner which goes before the window is there opens none', async () => {
    const opening = plugin.open();

    owner.destroy();

    await expect(opening).rejects.toBe(Neo.isDestroyed);
    expect(calls).toEqual([])
});

test('an owner which goes while the browser opens the window gets it closed', async () => {
    const {id} = plugin, {windowId} = owner;

    Neo.Main.windowOpen = async () => {owner.destroy(); return true};

    expect(await plugin.open()).toBe(false);
    expect(calls).toEqual([['close', {names: [id], windowId}]])
});

test('an owner which goes takes its items and the window along', async () => {
    const count = ComponentManager.getCount();

    await plugin.open();
    worker.fire('connect', {windowId: popup});
    owner.destroy();

    expect(first.isDestroyed).toBe(true);
    expect(view.items).toEqual([]);
    expect(calls.at(-1)).toEqual(['close', {names: [plugin.id], windowId: owner.windowId}]);
    // The owner and its two items
    expect(ComponentManager.getCount()).toBe(count - 3);

    // Its listeners are gone, so a window which is late finds nobody
    expect(() => worker.fire('connect', {windowId: popup})).not.toThrow()
});

test('when the opener disconnects, the popped-out window closes itself and subsequent destroy does not hit the dead opener', async () => {
    await plugin.open();
    worker.fire('connect', {windowId: popup});

    worker.fire('disconnect', {windowId: owner.windowId});

    expect(plugin.target).toBe(null);
    expect(first.isDestroyed).toBe(true);
    expect(second.isDestroyed).toBe(true);
    expect(view.items).toEqual([]);
    expect(calls).toEqual([
        ['open', expect.any(Object)],
        ['closeSelf', {windowId: popup}]
    ]);

    // Simulated reapWindow destroying the opener's views must not call windowClose on the dead opener
    owner.destroy();
    await Promise.resolve();

    expect(calls).toHaveLength(2);
    expect(view.items).toEqual([])
});

test('when the browser refuses windowCloseSelf after opener disconnect, the popped-out window shows a plain-text notice instead of staying blank', async () => {
    let resolveCloseSelf;

    Neo.Main.windowCloseSelf = data => {
        calls.push(['closeSelf', data]);
        return new Promise(resolve => {resolveCloseSelf = resolve})
    };

    await plugin.open();
    worker.fire('connect', {windowId: popup});

    // Opener disconnects, then reapWindow destroys owner & plugin BEFORE windowCloseSelf settles
    worker.fire('disconnect', {windowId: owner.windowId});
    owner.destroy();

    expect(plugin.isDestroyed).toBe(true);
    expect(view.isDestroyed).toBeFalsy();
    expect(view.items).toEqual([]);

    // Browser refuses window.close()
    resolveCloseSelf(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(view.items).toHaveLength(1);
    expect(view.items[0].text).toBe('Main window closed or reloaded.');
    expect(view.items[0].role).toBe('status')
});

test('a PortDisconnectedError from windowCloseSelf means the popup already closed and adds no notice', async () => {
    Neo.Main.windowCloseSelf = async data => {
        calls.push(['closeSelf', data]);
        throw Object.assign(new Error('Worker port disconnected before reply'), {
            code    : 'NEO_DEAD_PORT',
            name    : 'PortDisconnectedError',
            windowId: popup
        })
    };

    await plugin.open();
    worker.fire('connect', {windowId: popup});
    worker.fire('disconnect', {windowId: owner.windowId});
    owner.destroy();
    await Promise.resolve();
    await Promise.resolve();

    expect(view.items).toEqual([])
});

test('closeOnOpenerDisconnect: false leaves the popped-out window open for its owner to show its own end screen', async () => {
    const customOwner = Neo.create(Container, {
              appName,
              items   : [{module: Component}],
              plugins : [{module: Popout, closeOnOpenerDisconnect: false, url: './child/index.html'}],
              windowId: 'home'
          }),
          customPlugin = customOwner.getPlugin('popout'),
          customView   = Neo.create(Container, {appName, windowId: 'customPopup'});

    Neo.apps.customPopup           = {mainView: customView};
    Neo.windowConfigs.customPopup  = {url: {search: `?id=${customPlugin.id}`}};
    customOwner.getDomRect         = async () => ({height: 300, left: 40, top: 100, width: 500});

    try {
        await customPlugin.open();
        worker.fire('connect', {windowId: 'customPopup'});
        expect(customPlugin.target).toBe(customView);

        worker.fire('disconnect', {windowId: 'home'});

        // Target stays attached until owner.destroy() so owner can read isDetached() and render its own end screen
        expect(customPlugin.target).toBe(customView);
        expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);

        customOwner.destroy();
        expect(customView.items).toEqual([]);
        expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);
        expect(calls.filter(([name]) => name === 'close')).toEqual([])
    } finally {
        customOwner.isDestroyed || customOwner.destroy();
        customView.isDestroyed  || customView.destroy();
        delete Neo.apps.customPopup;
        delete Neo.windowConfigs.customPopup
    }
});

test('when the opener disconnects before a newly opened popup connects, the late-connecting popup closes itself', async () => {
    await plugin.open();
    worker.fire('disconnect', {windowId: owner.windowId});
    owner.destroy();

    expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);

    // Popup finishes booting after opener is already gone
    worker.fire('connect', {windowId: popup});
    await Promise.resolve();

    expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([['closeSelf', {windowId: popup}]]);
    expect(view.items).toEqual([])
});

test('when the opener leaves after the owner moved to another window, the popup stays open and close() falls back to windowCloseSelf', async () => {
    await plugin.open();
    worker.fire('connect', {windowId: popup});

    owner.windowId = 'another';
    worker.fire('disconnect', {windowId: 'home'});

    expect(plugin.target).toBe(view);
    expect(view.items).toEqual([first, second]);
    expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);

    expect(await plugin.close()).toBe(true);
    expect(calls.at(-1)).toEqual(['closeSelf', {windowId: popup}])
});

test('two plugins in one app with two windows open: closing one leaves the other alone', async () => {
    const otherOwner = Neo.create(Container, {
              appName,
              items   : [{module: Component}],
              plugins : [{module: Popout, url: './child/index.html'}],
              windowId: 'home'
          }),
          otherPlugin = otherOwner.getPlugin('popout'),
          otherView   = Neo.create(Container, {appName, windowId: 'otherPopup'}),
          otherItem   = otherOwner.items[0];

    Neo.apps.otherPopup          = {mainView: otherView};
    Neo.windowConfigs.otherPopup = {url: {search: `?id=${otherPlugin.id}`}};
    otherOwner.getDomRect        = async () => ({height: 300, left: 40, top: 100, width: 500});

    try {
        await plugin.open();
        worker.fire('connect', {windowId: popup});

        await otherPlugin.open();
        worker.fire('connect', {windowId: 'otherPopup'});

        expect(plugin.target).toBe(view);
        expect(otherPlugin.target).toBe(otherView);

        worker.fire('disconnect', {windowId: popup});

        expect(plugin.target).toBe(null);
        expect(owner.items).toEqual([first, second]);
        expect(otherPlugin.target).toBe(otherView);
        expect(otherView.items).toEqual([otherItem])
    } finally {
        otherOwner.isDestroyed || otherOwner.destroy();
        otherView.isDestroyed  || otherView.destroy();
        delete Neo.apps.otherPopup;
        delete Neo.windowConfigs.otherPopup
    }
});
