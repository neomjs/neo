import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'ViewportBodyThemeTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Application    from '../../../../src/controller/Application.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Viewport       from '../../../../src/container/Viewport.mjs';
import WorkerBase     from '../../../../src/worker/Base.mjs';

const appName = 'ViewportBodyThemeTest';

/**
 * `Neo.container.Viewport` publishes its theme onto `document.body`, because the body class is written
 * once at main-thread boot from `Neo.config.themes[0]` and nothing in the theme path rewrote it. These
 * arms pin WHEN it publishes and WHAT it publishes, at the main-thread boundary rather than through a
 * rendered page — the rendered half is covered by `e2e/portal/StoredThemeBoot.spec.mjs`.
 *
 * The transition that matters here is the one boot cases structurally cannot reach: `theme_: null` is a
 * supported state meaning "inherit", so a reset from an explicit theme must republish what `getTheme()`
 * now resolves. Reading the `theme` CONFIG instead of the effective theme leaves the body on the last
 * explicit value while every other surface has moved on — the same two-surface disagreement the publisher
 * exists to remove, arriving through its own fix.
 */
test.describe('Neo.container.Viewport — body-theme publication', () => {
    let applyBodyCalls       = [],
        calls                = [],
        departed             = false,
        original             = null,
        originalDeparted     = undefined,
        originalBodyThemes   = undefined,
        originalDeparture    = undefined,
        originalWindowThemes = undefined,
        rejectWith           = null,
        viewport             = null;

    test.beforeEach(() => {
        applyBodyCalls = [];
        calls          = [];
        rejectWith     = null;
        departed       = false;

        Neo.currentWorker ??= {};
        originalDeparted     = Neo.currentWorker.isWindowDeparted;
        originalDeparture    = Neo.currentWorker.isDeparture;
        originalWindowThemes = Neo.currentWorker.getWindowThemes;
        originalBodyThemes   = Neo.currentWorker.bodyThemes;
        // Each test starts on a body nothing has published to
        Neo.currentWorker.bodyThemes       = new Map();
        Neo.currentWorker.isWindowDeparted = () => departed;
        // The real predicate over the stubbed evidence: the site asks `isDeparture`, which reads both halves.
        Neo.currentWorker.isDeparture = WorkerBase.prototype.isDeparture;

        Neo.main            ??= {};
        Neo.main.DomAccess  ??= {};
        original              = {
            applyBodyCls: Neo.main.DomAccess.applyBodyCls,
            setBodyCls  : Neo.main.DomAccess.setBodyCls
        };

        Neo.main.DomAccess.applyBodyCls = data => {
            applyBodyCalls.push(data)
        };
        // The real call is a remote method: it ALWAYS answers a promise, and `syncBodyTheme` attaches
        // its terminal handler to that promise. A stub returning a plain value would let a missing
        // handler pass unnoticed here while throwing in production.
        Neo.main.DomAccess.setBodyCls = data => {
            calls.push(data);

            return rejectWith ? Promise.reject(rejectWith) : Promise.resolve()
        }
    });

    test.afterEach(() => {
        viewport?.destroy();
        viewport = null;

        Neo.main.DomAccess.applyBodyCls    = original.applyBodyCls;
        Neo.main.DomAccess.setBodyCls      = original.setBodyCls;
        Neo.currentWorker.isWindowDeparted = originalDeparted;
        Neo.currentWorker.isDeparture      = originalDeparture;
        Neo.currentWorker.getWindowThemes  = originalWindowThemes;
        Neo.currentWorker.bodyThemes       = originalBodyThemes
    });

    /** @returns {String|null} the theme the last publication put on the body */
    const published = () => calls.at(-1)?.add?.[0] ?? null;

    test('an explicit theme at construction is published once', () => {
        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

        expect(applyBodyCalls).toHaveLength(1);
        expect(calls).toHaveLength(1);
        expect(published()).toBe('neo-theme-neo-light');
        expect(viewport.getTheme()).toBe('neo-theme-neo-light');
    });

    test('a reset to inheritance republishes the effective theme, not the last explicit one', () => {
        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

        expect(published(), 'the explicit theme lands first').toBe('neo-theme-neo-light');

        viewport.theme = null;

        // `getTheme()` walks to the window/app default once the config is cleared. The body has to follow
        // it: reading `theme` here returns null, and skipping on null is what left the body on light.
        const effective = viewport.getTheme();

        expect(effective, 'the viewport falls back to the app default').toBe(Neo.config.themes[0]);
        expect(calls, 'the reset publishes rather than being skipped').toHaveLength(2);
        expect(published(), 'and the two surfaces agree again').toBe(effective);
    });

    test('an explicit theme change also republishes — the working control for the reset arm', () => {
        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

        viewport.theme = 'neo-theme-neo-dark';

        // Without this arm a reset arm could pass against a publisher that never fires at all.
        expect(calls).toHaveLength(2);
        expect(published()).toBe('neo-theme-neo-dark');
        expect(viewport.getTheme()).toBe('neo-theme-neo-dark');
    });

    test('a viewport that never carries a theme publishes nothing', () => {
        viewport = Neo.create(Viewport, {appName, autoMount: false});

        // The untouched default already agrees with the body, and this path must not start depending on
        // the publisher. An implementation that published `getTheme()` unconditionally passes every arm
        // above and fails this one.
        expect(calls).toHaveLength(0);
    });

    test('a switch removes every theme the window admits, one it loaded at runtime that the viewport never wrote included', () => {
        // An earlier viewport or another writer left a runtime theme on the body: it is neither listed nor `oldValue`
        Neo.currentWorker.getWindowThemes = windowId => [...originalWindowThemes(windowId), 'neo-theme-cyberpunk'];

        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});
        viewport.theme = 'neo-theme-neo-dark';

        expect(published()).toBe('neo-theme-neo-dark');
        expect(calls.at(-1).remove).toContain('neo-theme-cyberpunk');
        expect(calls.at(-1).remove).not.toContain('neo-theme-neo-dark')
    });

    test('a reset in a window without themes adds no class, and removes the explicit one', () => {
        const {themes} = Neo.config;

        Neo.config.themes = [];

        try {
            viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});
            viewport.theme = null;

            expect(viewport.getTheme(), 'no theme resolves').toBeUndefined();
            // Strict: toEqual() reads `[undefined]`, the class `undefined` on <body>, as `[]`
            expect(calls.at(-1).add, 'no class is added').toStrictEqual([]);
            expect(calls.at(-1).remove).toEqual(['neo-theme-neo-light'])
        } finally {
            Neo.config.themes = themes
        }
    });

    test('a publication into a window this worker RECORDED as departed settles silently', async () => {
        departed = true;

        const errors = [],
              origin = console.error;

        console.error = (...args) => errors.push(args);
        rejectWith    = Object.assign(new Error('no live port'), {code: 'NEO_DEAD_PORT'});

        try {
            viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

            await new Promise(resolve => setTimeout(resolve, 0));

            expect(calls, 'the publication was attempted').toHaveLength(1);
            expect(errors, 'a departed window is an expected outcome, not a failure').toEqual([])
        } finally {
            console.error = origin
        }
    });

    test('the SAME typed rejection reaches the console when no departure was recorded', async () => {
        const errors = [],
              origin = console.error;

        console.error = (...args) => errors.push(args);
        // Identical rejection to the arm above. Only the evidence differs, and only the evidence may
        // buy silence: `NEO_DEAD_PORT` is attached to any send that resolved no message id, including
        // a port that was never there.
        rejectWith    = Object.assign(new Error('no live port'), {code: 'NEO_DEAD_PORT'});
        departed      = false;

        try {
            viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

            await new Promise(resolve => setTimeout(resolve, 0));

            expect(errors, 'unreachable is not departed').toHaveLength(1);
            expect(errors[0][0]).toContain('body-theme publication failed')
        } finally {
            console.error = origin
        }
    });

    test('any other publication failure still reaches the console — the control for the arms above', async () => {
        const errors = [],
              origin = console.error;

        console.error = (...args) => errors.push(args);
        rejectWith    = new Error('main thread said no');

        try {
            viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light'});

            await new Promise(resolve => setTimeout(resolve, 0));

            // Without this arm the silent-settle arm passes against a handler that swallows everything,
            // and against one that was never attached at all.
            expect(errors, 'the observer fires').toHaveLength(1);
            expect(errors[0][0]).toContain('body-theme publication failed')
        } finally {
            console.error = origin
        }
    });

    test('applyBodyCls:false opts out even with an explicit theme', () => {
        viewport = Neo.create(Viewport, {
            appName,
            applyBodyCls: false,
            autoMount   : false,
            theme       : 'neo-theme-neo-light'
        });

        viewport.theme = null;

        expect(applyBodyCalls).toHaveLength(0);
        expect(calls).toHaveLength(0);
    });

    test('a nested viewport inside a parent container touches neither neo-body-viewport nor body theme', () => {
        const host = Neo.create(Container, {appName, theme: 'neo-theme-neo-dark'});

        try {
            const nested = host.add({
                module   : Viewport,
                autoMount: false,
                theme    : 'neo-theme-dark'
            });

            expect(nested.parentId).toBe(host.id);
            expect(nested.getTheme()).toBe('neo-theme-dark');

            nested.theme = 'neo-theme-light';
            expect(nested.getTheme()).toBe('neo-theme-light');

            nested.theme = null;
            expect(nested.getTheme()).toBe('neo-theme-neo-dark');

            expect(applyBodyCalls).toHaveLength(0);
            expect(calls).toHaveLength(0)
        } finally {
            host.destroy()
        }
    });

    test('a parentless component answers what the body paints: its window root\'s theme, across a switch', () => {
        const app      = Neo.apps[1],
              mainView = app.mainView,
              toast    = Neo.create(Component, {appName, parentId: 'document.body', windowId: 1});

        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light', windowId: 1});
        // What an app names its root once it has rendered one
        app.mainView = viewport;

        try {
            expect(toast.getTheme()).toBe('neo-theme-neo-light');

            viewport.theme = 'neo-theme-neo-dark';
            expect(published(), 'the body takes the switch').toBe('neo-theme-neo-dark');
            expect(toast.getTheme(), 'and so does the answer of what it paints').toBe('neo-theme-neo-dark');

            // A reset republishes the effective theme, and the answer follows the publication
            viewport.theme = null;
            expect(toast.getTheme()).toBe(published());

            // A root themed by its class alone never publishes: the body keeps the theme the window paints first
            const classTheme   = Neo.config.themes[0] === 'neo-theme-neo-light' ? 'neo-theme-neo-dark' : 'neo-theme-neo-light',
                  publications = calls.length,
                  classOnly    = Neo.create(Viewport, {appName, autoMount: false, cls: [classTheme], windowId: 1});

            app.mainView = classOnly;
            expect(calls, 'it published nothing').toHaveLength(publications);
            expect(classOnly.getTheme(), 'its own answer is its class').toBe(classTheme);
            expect(toast.getTheme(), 'the toast answers what the body paints').toBe(Neo.config.themes[0]);
            classOnly.destroy();

            // A root that does not own the body leaves it on the theme the window paints first
            app.mainView = Neo.create(Container, {appName, theme: 'neo-theme-neo-dark', windowId: 1});
            expect(toast.getTheme()).toBe(Neo.config.themes[0]);
            app.mainView.destroy()
        } finally {
            app.mainView = mainView;
            toast.destroy()
        }
    });

    test('a second app starting in the window takes its app slot, not its body', () => {
        const app      = Neo.apps[1],
              mainView = app.mainView,
              toast    = Neo.create(Component, {appName, parentId: 'document.body', windowId: 1});

        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light', windowId: 1});
        app.mainView = viewport;

        // A sibling app in the same window whose root is a container that never publishes
        const sibling = Neo.create(Application, {name: 'ViewportBodyThemeSibling', windowId: 1});

        sibling.mainView = Neo.create(Container, {appName: 'ViewportBodyThemeSibling', autoMount: false, windowId: 1});

        try {
            expect(Neo.apps[1], 'the sibling holds the app slot').toBe(sibling);
            expect(toast.getTheme(), 'the body still paints the viewport\'s publication').toBe('neo-theme-neo-light');

            viewport.theme = 'neo-theme-neo-dark';
            expect(toast.getTheme(), 'and follows its next one').toBe('neo-theme-neo-dark')
        } finally {
            sibling.destroy();
            app.mainView = mainView;
            toast.destroy()
        }
    });

    test('two apps whose viewports both own the body: the answer is the latest publication', () => {
        const app      = Neo.apps[1],
              mainView = app.mainView,
              toast    = Neo.create(Component, {appName, parentId: 'document.body', windowId: 1});

        viewport = Neo.create(Viewport, {appName, autoMount: false, theme: 'neo-theme-neo-light', windowId: 1});
        app.mainView = viewport;

        const sibling = Neo.create(Application, {name: 'ViewportBodyThemeSecond', windowId: 1});

        sibling.mainView = Neo.create(Viewport, {appName: 'ViewportBodyThemeSecond', autoMount: false, theme: 'neo-theme-neo-dark', windowId: 1});

        try {
            expect(published(), 'the second app published last').toBe('neo-theme-neo-dark');
            expect(toast.getTheme(), 'the body paints its publication').toBe('neo-theme-neo-dark');

            // The first app publishes again: the latest is its own
            viewport.theme = null;
            expect(toast.getTheme()).toBe(published())
        } finally {
            sibling.destroy();
            app.mainView = mainView;
            toast.destroy()
        }
    })
});
