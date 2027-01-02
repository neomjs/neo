import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify}     from 'node:util';
import {setup}         from '../../setup.mjs';

const __dirname     = path.dirname(fileURLToPath(import.meta.url)),
      REPO_ROOT     = path.resolve(__dirname, '../../../..'),
      execFileAsync = promisify(execFile),
      uuidPattern   = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      appName       = 'PopoutPluginTest';

setup({appConfig: {name: appName}});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Component        from '../../../../src/component/Base.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';
import Container        from '../../../../src/container/Base.mjs';
import Popout           from '../../../../src/plugin/Popout.mjs';

const popup = 'popoutWindow';

let calls, closeOrphanedPopout, departed, first, isWindowDeparted, main, on, orphanedCalls, owner, plugin, second, un, view, windowConfigs, worker;

/**
 * Extracts the `?query` portion of a relative popup URL (excluding any `#hash`).
 * @param {String} url
 * @returns {String}
 */
function searchFromUrl(url) {
    const queryIndex = url.indexOf('?'),
          hashIndex  = url.indexOf('#');

    if (queryIndex === -1) {
        return ''
    }

    return hashIndex === -1 ? url.slice(queryIndex) : url.slice(queryIndex, hashIndex)
}

test.beforeEach(() => {
    ({Main: main, windowConfigs}                     = Neo);
    ({closeOrphanedPopout, isWindowDeparted, on, un} = Neo.currentWorker);

    departed      = new Set();
    orphanedCalls = [];

    // The worker of the unit tests has no events; record departures ahead of listeners as worker.Base#removePort does
    worker = Neo.create(Component, {appName});
    worker.on('disconnect', ({windowId}) => departed.add(windowId));

    Neo.currentWorker.closeOrphanedPopout = (windowId, text) => {
        orphanedCalls.push({text, windowId});
        return Promise.resolve()
    };
    Neo.currentWorker.isWindowDeparted = windowId => departed.has(windowId);
    Neo.currentWorker.on               = data => worker.on(data);
    Neo.currentWorker.un               = data => worker.un(data);

    calls    = [];
    Neo.Main = {
        ...main,
        getWindowData  : async () => ({innerHeight: 700, outerHeight: 780, screenLeft: 10, screenTop: 20}),
        windowClose    : async data => {calls.push(['close', data]); return true},
        windowCloseSelf: async data => {calls.push(['closeSelf', data]); return true},
        windowFocus    : async data => {calls.push(['focus', data]); return true},
        windowOpen     : async data => {
            calls.push(['open', data]);

            if (data.windowName === plugin.id) {
                Neo.windowConfigs[popup] = {url: {search: searchFromUrl(data.url)}}
            }

            return true
        }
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
    Object.assign(Neo.currentWorker, {closeOrphanedPopout, isWindowDeparted, on, un});
    Object.assign(Neo, {Main: main, windowConfigs})
});

test('the window opens where the container stands, and names it and a per-open token in its address', async () => {
    expect(await plugin.open()).toBe(true);
    expect(plugin.openToken).toMatch(uuidPattern);
    expect(calls).toEqual([['open', {
        url           : `./child/index.html?id=${plugin.id}&popoutToken=${plugin.openToken}`,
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

test('a window which closed before it had joined is opened again with a fresh popoutToken', async () => {
    await plugin.open();
    const firstToken = plugin.openToken;

    Neo.Main.windowFocus = async () => false;

    expect(await plugin.open()).toBe(true);
    expect(calls.map(([name]) => name)).toEqual(['open', 'open']);
    expect(plugin.openToken).toMatch(uuidPattern);
    expect(plugin.openToken).not.toBe(firstToken)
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

test('after a reload the items are there again with the same openToken, and the window still goes with its owner', async () => {
    await plugin.open();
    const token = plugin.openToken;

    const firstConnect  = {windowId: popup},
          secondConnect = {windowId: popup};

    worker.fire('connect', firstConnect);
    worker.fire('disconnect', {windowId: popup});
    expect(plugin.openToken).toBe(token);
    worker.fire('connect', secondConnect);

    expect(firstConnect.claimed).toBe(true);
    expect(secondConnect.claimed).toBe(true);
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
    expect(plugin.openToken).toBe(null);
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

test('when the opener disconnects, Popout delegates to worker.closeOrphanedPopout and subsequent destroy skips dead-opener calls', async () => {
    plugin.openerClosedNotice = 'Custom opener notice.';
    await plugin.open();
    worker.fire('connect', {windowId: popup});

    worker.fire('disconnect', {windowId: owner.windowId});

    expect(plugin.target).toBe(null);
    expect(plugin.openerId).toBe(null);
    expect(plugin.openToken).toBe(null);
    expect(first.isDestroyed).toBe(true);
    expect(second.isDestroyed).toBe(true);
    expect(view.items).toEqual([]);
    expect(orphanedCalls).toEqual([{text: 'Custom opener notice.', windowId: popup}]);

    // Simulated reapWindow destroying the opener's views must not hit the dead opener or closeSelf again
    owner.destroy();
    await Promise.resolve();

    expect(calls).toEqual([['open', expect.any(Object)]]);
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

    Neo.apps.customPopup          = {mainView: customView};
    Neo.windowConfigs.customPopup = {url: {search: `?id=${customPlugin.id}`}};
    customOwner.getDomRect        = async () => ({height: 300, left: 40, top: 100, width: 500});

    try {
        await customPlugin.open();
        worker.fire('connect', {windowId: 'customPopup'});
        expect(customPlugin.target).toBe(customView);

        worker.fire('disconnect', {windowId: 'home'});

        // Target stays attached until owner.destroy() so owner can read isDetached() and render its own end screen
        expect(customPlugin.target).toBe(customView);
        expect(orphanedCalls).toEqual([]);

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

test('when the opener disconnects before a newly opened popup connects, the stale token is cleared and left unclaimed', async () => {
    await plugin.open();
    const staleSearch = Neo.windowConfigs[popup].url.search;

    worker.fire('disconnect', {windowId: owner.windowId});
    expect(plugin.openToken).toBe(null);

    const beforeReap = {windowId: popup};
    worker.fire('connect', beforeReap);
    expect(beforeReap.claimed).toBeUndefined();
    expect(plugin.target).toBe(null);
    expect(view.items).toEqual([]);

    owner.destroy();

    const afterReap = {windowId: popup};
    Neo.windowConfigs[popup] = {url: {search: staleSearch}};
    worker.fire('connect', afterReap);
    expect(afterReap.claimed).toBeUndefined();
    expect(view.items).toEqual([])
});

test('a never-opened replacement plugin with the identical deterministic id refuses a stale popoutToken', async () => {
    await plugin.open();
    const staleId     = plugin.id,
          staleSearch = Neo.windowConfigs[popup].url.search;

    owner.destroy();

    const replacementOwner = Neo.create(Container, {
              appName,
              items   : [{module: Component}],
              plugins : [{id: staleId, module: Popout, url: './child/index.html'}],
              windowId: 'reloaded-home'
          }),
          replacementPlugin = replacementOwner.getPlugin('popout'),
          replacementItem   = replacementOwner.items[0];

    replacementOwner.getDomRect = async () => ({height: 300, left: 40, top: 100, width: 500});

    try {
        expect(replacementPlugin.id).toBe(staleId);
        expect(replacementPlugin.openToken).toBe(null);

        Neo.windowConfigs[popup] = {url: {search: staleSearch}};
        const staleConnect = {windowId: popup};
        worker.fire('connect', staleConnect);

        expect(staleConnect.claimed).toBeUndefined();
        expect(replacementPlugin.target).toBe(null);
        expect(replacementOwner.items).toEqual([replacementItem]);
        expect(view.items).toEqual([]);

        // Once the replacement plugin opens its own window, it still refuses the stale token and claims only its own
        Neo.Main.windowOpen = async data => {
            calls.push(['open', data]);
            Neo.windowConfigs.freshPopup = {url: {search: searchFromUrl(data.url)}};
            return true
        };

        const freshView = Neo.create(Container, {appName, windowId: 'freshPopup'});
        Neo.apps.freshPopup = {mainView: freshView};

        try {
            expect(await replacementPlugin.open()).toBe(true);

            const staleAgain = {windowId: popup};
            worker.fire('connect', staleAgain);
            expect(staleAgain.claimed).toBeUndefined();
            expect(replacementOwner.items).toEqual([replacementItem]);

            const freshConnect = {windowId: 'freshPopup'};
            worker.fire('connect', freshConnect);
            expect(freshConnect.claimed).toBe(true);
            expect(replacementPlugin.target).toBe(freshView);
            expect(freshView.items).toEqual([replacementItem])
        } finally {
            freshView.isDestroyed || freshView.destroy();
            delete Neo.apps.freshPopup;
            delete Neo.windowConfigs.freshPopup
        }
    } finally {
        replacementOwner.isDestroyed || replacementOwner.destroy()
    }
});

test('closeOnOpenerDisconnect: false leaves an unattached late-connecting popup unclaimed after opener disconnect', async () => {
    const customOwner = Neo.create(Container, {
              appName,
              items   : [{module: Component}],
              plugins : [{module: Popout, closeOnOpenerDisconnect: false, url: './child/index.html'}],
              windowId: 'home'
          }),
          customPlugin = customOwner.getPlugin('popout'),
          customView   = Neo.create(Container, {appName, windowId: 'lateChatPopup'});

    Neo.apps.lateChatPopup = {mainView: customView};
    customOwner.getDomRect = async () => ({height: 300, left: 40, top: 100, width: 500});
    Neo.Main.windowOpen    = async data => {
        calls.push(['open', data]);
        Neo.windowConfigs.lateChatPopup = {url: {search: searchFromUrl(data.url)}};
        return true
    };

    try {
        await customPlugin.open();
        worker.fire('disconnect', {windowId: 'home'});
        expect(customPlugin.openToken).toBe(null);

        const lateConnect = {windowId: 'lateChatPopup'};
        worker.fire('connect', lateConnect);
        expect(lateConnect.claimed).toBeUndefined();
        expect(customPlugin.target).toBe(null);
        expect(customView.items).toEqual([])
    } finally {
        customOwner.isDestroyed || customOwner.destroy();
        customView.isDestroyed  || customView.destroy();
        delete Neo.apps.lateChatPopup;
        delete Neo.windowConfigs.lateChatPopup
    }
});

test('moved-owner nested popout: after outer opener closes, close() closes target via windowCloseSelf and returns items home', async () => {
    const events = [];

    owner.windowId = 'inspector';
    owner.on({popin: () => events.push('popin')});

    await plugin.open();
    worker.fire('connect', {windowId: popup});

    // Outer popout closes inspector and moves inner owner back to main
    owner.windowId = 'main';
    worker.fire('disconnect', {windowId: 'inspector'});

    expect(plugin.openerId).toBe(null);
    expect(plugin.target).toBe(view);
    expect(view.items).toEqual([first, second]);
    expect(orphanedCalls).toEqual([]);
    expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);

    // User clicks Bring back in main -> close() uses windowCloseSelf on live target C
    expect(await plugin.close()).toBe(true);
    expect(calls.at(-1)).toEqual(['closeSelf', {windowId: popup}]);

    // Target C disconnects -> items return cleanly to owner in main
    worker.fire('disconnect', {windowId: popup});
    expect(plugin.target).toBe(null);
    expect(owner.items).toEqual([first, second]);
    expect(first.windowId).toBe('main');
    expect(events).toEqual(['popin'])
});

test('moved-owner closeOnOpenerDisconnect: false still keeps target open when the new home window departs', async () => {
    const chatOwner = Neo.create(Container, {
              appName,
              items   : [{module: Component}],
              plugins : [{module: Popout, closeOnOpenerDisconnect: false, url: './child/index.html'}],
              windowId: 'inspector'
          }),
          chatPlugin = chatOwner.getPlugin('popout'),
          chatView   = Neo.create(Container, {appName, windowId: 'chatPopup'});

    Neo.apps.chatPopup          = {mainView: chatView};
    Neo.windowConfigs.chatPopup = {url: {search: `?id=${chatPlugin.id}`}};
    chatOwner.getDomRect        = async () => ({height: 300, left: 40, top: 100, width: 500});

    try {
        await chatPlugin.open();
        worker.fire('connect', {windowId: 'chatPopup'});

        // Outer popout moves chat owner back to main before inspector disconnects
        chatOwner.windowId = 'main';
        worker.fire('disconnect', {windowId: 'inspector'});
        expect(chatPlugin.openerId).toBe(null);
        expect(chatPlugin.target).toBe(chatView);

        // Now main itself departs and reapWindow destroys chatOwner -> must NOT closeSelf chatPopup
        worker.fire('disconnect', {windowId: 'main'});
        chatOwner.destroy();

        expect(calls.filter(([name]) => name === 'closeSelf')).toEqual([]);
        expect(calls.filter(([name]) => name === 'close')).toEqual([])
    } finally {
        chatOwner.isDestroyed || chatOwner.destroy();
        chatView.isDestroyed  || chatView.destroy();
        delete Neo.apps.chatPopup;
        delete Neo.windowConfigs.chatPopup
    }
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

/**
 * @summary Exercises `Neo.worker.App#onConnect` and `#closeOrphanedPopout` in an isolated worker realm with zero preloaded `Popout` instances.
 * @param {'closed'|'refused'|'custom-notice'|'dead-port-departed'|'dead-port-live'|'claimed'|'no-token'} mode
 * @returns {Promise<{closeSelfCalls: Object[], itemCount: Number, noticeCls: String[]|null, noticeRole: String|null, noticeText: String|null, popoutLoaded: Boolean}>}
 */
async function runAppOrphanCase(mode) {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true, useSharedWorkers: true}});

        globalThis.postMessage = () => {};
        delete Neo.worker.App;

        const {default: app}       = await import('./src/worker/App.mjs'),
              {default: Container} = await import('./src/container/Base.mjs'),
              mode                 = ${JSON.stringify(mode)},
              closeSelfCalls       = [],
              windowId             = 'child-win-1',
              mainView             = Neo.create(Container, {appName: 'ChildApp', windowId}),
              port                 = {appNames: new Set(['ChildApp']), id: 'port-1', port: {close() {}, postMessage() {}}, windowId};

        Object.assign(app, {isSharedWorker: true, ports: [port], promises: {}});
        app.timeout = () => Promise.resolve();

        Neo.apps          = {[windowId]: {mainView}};
        Neo.windowConfigs = {
            [windowId]: {
                url: {search: mode === 'no-token' ? '?popout=pane' : '?id=neo-plugin-popout-1&popoutToken=stale-token'}
            }
        };
        Neo.Main = {
            getWindowData  : async () => ({hidden: false}),
            windowCloseSelf: async data => {
                closeSelfCalls.push(data);

                if (mode === 'dead-port-departed' || mode === 'dead-port-live') {
                    if (mode === 'dead-port-departed') {
                        app.departedWindowIds.add(windowId)
                    }

                    throw Object.assign(new Error('Port closed'), {
                        code: 'NEO_DEAD_PORT',
                        name: 'PortDisconnectedError',
                        windowId
                    })
                }

                return mode === 'closed'
            }
        };

        if (mode === 'claimed') {
            app.on('connect', data => {data.claimed = true})
        }

        if (mode === 'custom-notice') {
            await app.closeOrphanedPopout(windowId, 'Custom refusal text.')
        } else {
            await app.onConnect({appName: 'ChildApp', sourcePort: port, windowId});
            // Flush async closeOrphanedPopout + lazy EmptyState import when browser refuses close
            await new Promise(resolve => setTimeout(resolve, 50))
        }

        console.log('PROBE ' + JSON.stringify({
            closeSelfCalls,
            itemCount   : mainView.items.length,
            noticeCls   : mainView.items[0]?.cls  ?? null,
            noticeRole  : mainView.items[0]?.role ?? null,
            noticeText  : mainView.items[0]?.text ?? null,
            popoutLoaded: Boolean(Neo.plugin?.Popout)
        }));
        process.exit(0)
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: REPO_ROOT, encoding: 'utf8', timeout: 15000
    });

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).substring(6))
}

test.describe('Neo.worker.App#closeOrphanedPopout & unclaimed popoutToken handling', () => {
    test('closes an unclaimed popout child in a fresh worker with zero Popout instances', async () => {
        expect(await runAppOrphanCase('closed')).toEqual({
            closeSelfCalls: [{windowId: 'child-win-1'}],
            itemCount     : 0,
            noticeCls     : null,
            noticeRole    : null,
            noticeText    : null,
            popoutLoaded  : false
        })
    });

    test('lazily imports only EmptyState (never Popout) to render the notice when the browser refuses windowCloseSelf', async () => {
        expect(await runAppOrphanCase('refused')).toEqual({
            closeSelfCalls: [{windowId: 'child-win-1'}],
            itemCount     : 1,
            noticeCls     : ['neo-popout-opener-closed', 'neo-empty-state', 'neo-empty-state-plain', 'neo-align-center'],
            noticeRole    : 'status',
            noticeText    : 'Main window closed or reloaded.',
            popoutLoaded  : false
        })
    });

    test('renders a custom notice passed to closeOrphanedPopout on refusal', async () => {
        expect(await runAppOrphanCase('custom-notice')).toEqual({
            closeSelfCalls: [{windowId: 'child-win-1'}],
            itemCount     : 1,
            noticeCls     : ['neo-popout-opener-closed', 'neo-empty-state', 'neo-empty-state-plain', 'neo-align-center'],
            noticeRole    : 'status',
            noticeText    : 'Custom refusal text.',
            popoutLoaded  : false
        })
    });

    test('RA-1: treats NEO_DEAD_PORT as closed without a notice only when isDeparture(error, windowId) is true', async () => {
        expect(await runAppOrphanCase('dead-port-departed')).toEqual({
            closeSelfCalls: [{windowId: 'child-win-1'}],
            itemCount     : 0,
            noticeCls     : null,
            noticeRole    : null,
            noticeText    : null,
            popoutLoaded  : false
        })
    });

    test('RA-1: renders the notice on a generic NEO_DEAD_PORT error when the window is not departed (isDeparture === false)', async () => {
        expect(await runAppOrphanCase('dead-port-live')).toEqual({
            closeSelfCalls: [{windowId: 'child-win-1'}],
            itemCount     : 1,
            noticeCls     : ['neo-popout-opener-closed', 'neo-empty-state', 'neo-empty-state-plain', 'neo-align-center'],
            noticeRole    : 'status',
            noticeText    : 'Main window closed or reloaded.',
            popoutLoaded  : false
        })
    });

    test('does not close a popout child claimed by a live Popout listener', async () => {
        expect(await runAppOrphanCase('claimed')).toEqual({
            closeSelfCalls: [],
            itemCount     : 0,
            noticeCls     : null,
            noticeRole    : null,
            noticeText    : null,
            popoutLoaded  : false
        })
    });

    test('ignores connecting windows without a popoutToken query parameter', async () => {
        expect(await runAppOrphanCase('no-token')).toEqual({
            closeSelfCalls: [],
            itemCount     : 0,
            noticeCls     : null,
            noticeRole    : null,
            noticeText    : null,
            popoutLoaded  : false
        })
    })
});
