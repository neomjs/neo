import {setup} from '../../setup.mjs';

const appName   = 'ComponentThemeHoldTest',
      classic   = 'neo-theme-dark',
      cyberpunk = 'neo-theme-cyberpunk',
      dark      = 'neo-theme-neo-dark',
      light     = 'neo-theme-neo-light',
      windowId  = 1;

// The app lists Dark, so a component without a window could only take it from the global list
setup({
    appConfig: {name: appName},
    neoConfig: {themes: [light, dark]}
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Component        from '../../../../src/component/Base.mjs';
import Container        from '../../../../src/container/Base.mjs';
import {holdThemeLoads} from '../../util/heldThemeLoads.mjs';

import '../../../../src/manager/Instance.mjs';

/**
 * @summary Lets a settled load run its commit.
 * @returns {Promise<void>}
 */
const settle = () => new Promise(resolve => setTimeout(resolve));

/**
 * `theme` and `getTheme()` name only a theme the component's window can paint. A write of a theme the window lacks
 * waits as the component's one pending intent, starts or joins the window's load, and commits as an ordinary write
 * once the load is in, unless a later write replaced it. The arms hold every load, so each step is observable.
 */
test.describe('Neo.component.Base — a theme write waits until its window can paint the theme', () => {
    let held = null,
        root = null;

    test.beforeEach(() => {
        held = holdThemeLoads([light, classic])
    });

    test.afterEach(() => {
        root?.destroy();
        root = null;
        held.release()
    });

    test('keeps theme and getTheme() on the painted theme until the load commits the written one', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId});

        root.theme = dark;

        expect(root.theme, 'the write waits').toBe(light);
        expect(root.getTheme()).toBe(light);
        expect(root.cls).not.toContain(dark);
        expect(held.loads.map(load => [load.windowId, load.theme]), 'and starts its window\'s load').toEqual([[windowId, dark]]);

        held.loads[0].finish();
        await settle();

        expect(root.theme, 'the load commits it').toBe(dark);
        expect(root.getTheme()).toBe(dark);
        expect(root.cls).toContain(dark)
    });

    test('a later write replaces the waiting one', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId});

        root.theme = dark;
        root.theme = cyberpunk;
        held.loads[0].finish();
        await settle();

        expect(root.theme, 'the replaced write never commits').toBe(light);

        held.loads[1].finish();
        await settle();

        expect(root.theme).toBe(cyberpunk)
    });

    test('writing the painted theme cancels the waiting one', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId});

        root.theme = dark;
        root.theme = light;
        held.loads[0].finish();
        await settle();

        expect(root.theme).toBe(light);
        expect(root.cls).not.toContain(dark)
    });

    test('a failed load keeps the painted theme, and writing the theme again loads it again', async () => {
        const errors  = [],
              {error} = console;

        console.error = (...args) => {errors.push(args)};

        try {
            root = Neo.create(Container, {appName, theme: light, windowId});

            root.theme = dark;
            held.loads[0].fail(new Error('sheet unreachable'));
            await settle();

            expect(root.theme).toBe(light);
            expect(errors, 'the failure is reported').toHaveLength(1);

            root.theme = dark;

            expect(held.loads, 'the choice stays retryable').toHaveLength(2);

            held.loads[1].finish();
            await settle();

            expect(root.theme).toBe(dark)
        } finally {
            console.error = error
        }
    });

    test('a held write whose window departed settles silently, while a non-departed NEO_DEAD_PORT still logs', async () => {
        const errors        = [],
              {error}       = console,
              {isDeparture} = Neo.currentWorker,
              departed      = new Set([windowId]),
              deadPort      = targetWindowId => ({code: 'NEO_DEAD_PORT', destination: targetWindowId, windowId: targetWindowId});

        console.error = (...args) => {errors.push(args)};
        Neo.currentWorker.isDeparture = (reason, targetWindowId) => reason?.code === 'NEO_DEAD_PORT' && departed.has(targetWindowId);

        const other = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            root = Neo.create(Container, {appName, theme: light, windowId});

            root.theme = dark;
            held.loads[0].fail(deadPort(windowId));
            await settle();

            expect(root.theme).toBe(light);
            expect(errors, 'a departed window settles silently').toEqual([]);

            other.theme = dark;
            held.loads[1].fail(deadPort(2));
            await settle();

            expect(other.theme).toBe(light);
            expect(errors, 'a non-departed NEO_DEAD_PORT still reports an error').toHaveLength(1)
        } finally {
            console.error                 = error;
            Neo.currentWorker.isDeparture = isDeparture;
            other.destroy()
        }
    });

    test('a container item created with a theme its window lacks paints its container\'s, and keeps its own', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items;

        expect(item.getTheme(), 'it paints its container\'s theme meanwhile').toBe(light);
        expect(item.cls).not.toContain(dark);

        root.theme = classic;

        expect(item.getTheme(), 'including a switch the container makes').toBe(classic);

        held.loads[0].finish();
        await settle();

        expect(item.theme, 'its own theme commits once it is in').toBe(dark);
        expect(item.getTheme()).toBe(dark);
        expect(item.cls).toContain(dark)
    });

    test('a component without a window holds a theme its app lists until its first window loads it', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId});

        const component = Neo.create(Component, {appName, theme: dark});

        expect(component.theme, 'the write waits, though the app lists Dark').not.toBe(dark);
        expect(held.loads, 'with no window to load into').toEqual([]);

        root.add(component);

        expect(held.loads.map(load => [load.windowId, load.theme]), 'one load, in its destination').toEqual([[windowId, dark]]);
        expect(component.theme).not.toBe(dark);
        expect(component.getTheme(), 'it paints its container\'s theme meanwhile').toBe(light);

        held.loads[0].finish();
        await settle();

        expect(component.theme, 'and commits once the load is in').toBe(dark);
        expect(component.cls).toContain(dark)
    });

    test('a component without a window commits its held theme on adoption into a window that paints it', () => {
        root = Neo.create(Container, {appName, theme: light, windowId});

        const component = Neo.create(Component, {appName, theme: classic});

        expect(component.theme).not.toBe(classic);

        root.add(component);

        expect(component.theme, 'at once, before the container updates').toBe(classic);
        expect(component.cls).toContain(classic);
        expect(held.loads).toEqual([])
    });

    test('an own theme moved into a window that lacks it paints the new container\'s theme until its load commits it', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items,
              other  = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            held.loads[0].finish();
            await settle();

            expect(item.theme, 'its first window paints it').toBe(dark);

            other.add(item);

            expect(held.loads.map(load => [load.windowId, load.theme]), 'the move loads it into its new window').toEqual([[windowId, dark], [2, dark]]);
            expect(item.theme, 'theme names no theme its window cannot paint').toBe(null);
            expect(item.getTheme(), 'it paints its new container\'s theme meanwhile').toBe(light);
            expect(item.cls).not.toContain(dark);

            other.theme = classic;

            expect(item.getTheme(), 'including a switch the container makes').toBe(classic);

            held.loads[1].finish();
            await settle();

            expect(item.theme, 'its own theme commits once it is in').toBe(dark);
            expect(item.getTheme()).toBe(dark);
            expect(item.cls).toContain(dark)
        } finally {
            other.destroy()
        }
    });

    test('an own theme moved into a window that already loaded it keeps painting, with no load', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items,
              other  = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            held.loads[0].finish();
            other.loadTheme(dark);
            held.loads[1].finish();
            await settle();

            other.add(item);

            expect(held.loads).toHaveLength(2);
            expect(item.theme).toBe(dark);
            expect(item.cls).toContain(dark)
        } finally {
            other.destroy()
        }
    });

    test('an own theme moved while a write waits stops painting where the window lacks it, and the write loads there alone', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items,
              other  = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            held.loads[0].finish();
            await settle();

            item.theme = cyberpunk;
            other.add(item);

            expect(held.loads.map(load => [load.windowId, load.theme])).toEqual([[windowId, dark], [windowId, cyberpunk], [2, cyberpunk]]);
            expect(item.theme, 'theme names no theme its window cannot paint').toBe(null);
            expect(item.getTheme()).toBe(light);
            expect(item.cls).not.toContain(dark);

            held.loads[1].fail(new Error('sheet unreachable'));
            await settle();
            held.loads[2].finish();
            await settle();

            expect(item.theme, 'the load in the window it left settles nothing').toBe(cyberpunk);
            expect(item.cls).toContain(cyberpunk)
        } finally {
            other.destroy()
        }
    });

    test('an own theme moved while a write waits keeps painting the inherited theme when the write fails to load there', async () => {
        const errors  = [],
              {error} = console;

        console.error = (...args) => {errors.push(args)};

        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items,
              other  = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            held.loads[0].finish();
            await settle();

            item.theme = cyberpunk;
            other.add(item);
            held.loads[2].fail(new Error('sheet unreachable'));
            await settle();

            expect(errors, 'the failure is reported').toHaveLength(1);
            expect(item.theme).toBe(null);
            expect(item.getTheme()).toBe(light);
            expect(item.cls).not.toContain(dark);
            expect(item.cls).not.toContain(cyberpunk)
        } finally {
            console.error = error;
            other.destroy()
        }
    });

    test('a write waiting when its component moves commits from the new window\'s load, whatever the old window\'s load does', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component, theme: dark}]});

        const [item] = root.items,
              other  = Neo.create(Container, {appName, theme: light, windowId: 2});

        try {
            held.loads[0].finish();
            other.loadTheme(dark);
            held.loads[1].finish();
            await settle();

            item.theme = cyberpunk;
            other.add(item);

            expect(item.theme, 'the new window paints its own theme, so it keeps painting it').toBe(dark);

            held.loads[2].fail(new Error('sheet unreachable'));
            await settle();
            held.loads[3].finish();
            await settle();

            expect(item.theme).toBe(cyberpunk)
        } finally {
            other.destroy()
        }
    });

    test('a container\'s theme waiting on an item commits as the container\'s, so the item keeps following it', async () => {
        root = Neo.create(Container, {appName, theme: light, windowId, items: [{module: Component}]});

        const [item] = root.items;

        item.applyParentTheme(dark);

        expect(item.theme, 'the write waits').toBe(light);

        held.loads[0].finish();
        await settle();

        expect(item.theme).toBe(dark);
        expect(item.ownsTheme, 'and never turned the item into a theme boundary').toBe(false);

        root.theme = classic;

        expect(item.theme).toBe(classic)
    });
});

/**
 * `loadTheme()` serves a caller that commits the theme itself, such as a switch revealed by a view transition: the
 * theme waits as the component's pending intent, which a later write supersedes, and nothing commits on its own.
 */
test.describe('Neo.component.Base#loadTheme — the caller commits the theme', () => {
    let held = null,
        root = null;

    test.beforeEach(() => {
        held = holdThemeLoads([light]);
        root = Neo.create(Container, {appName, theme: light, windowId})
    });

    test.afterEach(() => {
        root.destroy();
        held.release()
    });

    test('resolves true once the theme is in, and the caller\'s write commits it at once', async () => {
        const loading = root.loadTheme(dark);

        expect(root.theme).toBe(light);

        held.loads[0].finish();

        expect(await loading).toBe(true);
        expect(root.theme, 'nothing commits on its own').toBe(light);

        root.theme = dark;

        expect(root.theme).toBe(dark)
    });

    test('resolves false once a later write superseded it', async () => {
        const loading = root.loadTheme(dark);

        root.theme = light;
        held.loads[0].finish();

        expect(await loading).toBe(false);
        expect(root.theme).toBe(light)
    });

    test('rejects when the load fails, and loading the theme again retries it', async () => {
        const loading = root.loadTheme(dark);

        held.loads[0].fail(new Error('sheet unreachable'));

        await expect(loading).rejects.toThrow('sheet unreachable');

        const retry = root.loadTheme(dark);

        held.loads[1].finish();

        expect(await retry).toBe(true)
    });

    test('explicit loadTheme() still rejects on a departed window without logging', async () => {
        const errors        = [],
              {error}       = console,
              {isDeparture} = Neo.currentWorker,
              deadPort      = {code: 'NEO_DEAD_PORT', destination: windowId, windowId};

        console.error                 = (...args) => {errors.push(args)};
        Neo.currentWorker.isDeparture = (reason, targetWindowId) => reason?.code === 'NEO_DEAD_PORT' && targetWindowId === windowId;

        try {
            const loading = root.loadTheme(dark);

            held.loads[0].fail(deadPort);

            await expect(loading).rejects.toEqual(deadPort);
            expect(errors).toEqual([])
        } finally {
            console.error                 = error;
            Neo.currentWorker.isDeparture = isDeparture
        }
    });

    test('resolves false for a component without a window, which has nothing to load into', async () => {
        const component = Neo.create(Component, {appName});

        try {
            expect(await component.loadTheme(light)).toBe(false);
            expect(await component.loadTheme(dark)).toBe(false);
            expect(held.loads).toEqual([])
        } finally {
            component.destroy()
        }
    });
});
