import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      execute = promisify(execFile);

/**
 * @summary Runs one case against the real app worker, with Main's `Stylesheet` addon replaced by a recorder that holds
 * every `addThemeFiles` reply until the case settles it.
 *
 * Runs in a child process: the app worker is a singleton that installs its message handlers and console interceptor
 * at module load. The case body sees the helpers below and writes its observations into `report`.
 * @param {String} body
 * @returns {Promise<Object>} The case's `report`
 */
async function runCase(body) {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({appConfig: {name: 'ThemeRegistryTest'}, mockMain: false, neoConfig: {unitTestMode: true}});

        globalThis.postMessage = () => {};
        delete Neo.worker.App;

        const
            {default: app} = await import('./src/worker/App.mjs'),
            report         = {},
            calls          = [],
            replies        = [],
            // Long enough for a settled reply to run its bookkeeping
            tick           = () => new Promise(resolve => setTimeout(resolve, 5));

        Object.assign(app, {isSharedWorker: true, ports: [], promises: {}});
        app.onRegisterRemote({className: 'Neo.main.addon.Stylesheet', destination: 'app', methods: ['addThemeFiles', 'setThemeMap'], origin: 'main'});

        Object.assign(Neo.main.addon.Stylesheet, {
            addThemeFiles: data => new Promise((resolve, reject) => {
                calls.push(data);
                replies.push({reject, resolve})
            }),
            setThemeMap: ({windowId}) => {calls.push({setThemeMap: windowId})}
        });

        // Answers every held reply, or fails it the way Main reports a sheet whose load failed
        const settle = async (fail=false) => {
            replies.splice(0).forEach(reply => fail ? reply.reject(new Error('Stylesheet failed to load')) : reply.resolve());
            await tick()
        };

        // Calls as one line each: the setThemeMap marker, or the class and the folders it asks for
        const brief = list => list.map(({className, folders, setThemeMap}) => setThemeMap ? 'setThemeMap' : \`\${className}: \${folders.join(' ')}\`);

        // A window's registry as {mapClassName: {folder: state}}
        const registry = windowId => Object.fromEntries([...app.themeRegistry.get(windowId) || []].map(([key, entries]) =>
            [key, Object.fromEntries([...entries].map(([folder, {state}]) => [folder, state]))]));

        Neo.appsByName = {Demo: [{appThemeFolder: 'palette'}]};

        Neo.cssMap = {fileInfo: {
            themes: {'neo-theme-light': ['theme-classic'], 'neo-theme-neo-dark': ['theme-neo']},
            Neo   : {
                Global   : ['src', 'theme-base', 'theme-classic', 'theme-neo'],
                button   : {Base: ['src', 'theme-base', 'theme-classic', 'theme-neo']},
                component: {Base: ['src', 'theme-classic', 'theme-neo']}
            },
            apps: {palette: {Card: ['src', 'theme-neo']}}
        }};

        Neo.windowConfigs = {bare: {themes: []}, blank: {themes: ['']}, main: {themes: ['neo-theme-light']}};

        ${body}

        console.log(JSON.stringify(report));
        process.exit(0)
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root, encoding: 'utf8', timeout: 15000
    });

    return JSON.parse(stdout.trim().split('\n').at(-1))
}

/**
 * @summary A window's theme registry: each class it holds, keyed by its theme-map key, with the state of every folder
 * requested for it, so the window can load another theme for all of them at runtime.
 */
test.describe('Neo.worker.App theme registry', () => {
    test('loading a second theme requests its folders for every class the window holds, and a class that mounts afterwards requests both', async () => {
        const report = await runCase(`
            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            report.boot = calls.splice(0);
            await settle();

            const load = app.loadThemeFiles('main', 'neo-theme-neo-dark');
            report.load = calls.splice(0);
            await settle();
            await load;

            app.insertThemeFiles('main', null, 'Neo.button.Base');
            report.mount = calls.splice(0)
        `);

        expect(report).toEqual({
            boot: [
                {setThemeMap: 'main'},
                {className: 'Neo.Global',         folders: ['src', 'theme-base', 'theme-classic'], themes: ['neo-theme-light'], windowId: 'main'},
                {className: 'Neo.component.Base', folders: ['src', 'theme-classic'],               themes: ['neo-theme-light'], windowId: 'main'}
            ],
            load: [
                {className: 'Neo.Global',         folders: ['theme-neo'], themes: ['neo-theme-neo-dark'], windowId: 'main'},
                {className: 'Neo.component.Base', folders: ['theme-neo'], themes: ['neo-theme-neo-dark'], windowId: 'main'}
            ],
            mount: [{
                className: 'Neo.button.Base',
                folders  : ['src', 'theme-base', 'theme-classic', 'theme-neo'],
                themes   : ['neo-theme-light', 'neo-theme-neo-dark'],
                windowId : 'main'
            }]
        })
    });

    test('a failed load leaves no entry and does not admit its theme, and loading the theme again requests it again', async () => {
        const report = await runCase(`
            app.initWindowThemes('main');
            await settle();
            calls.splice(0);

            const first = app.loadThemeFiles('main', 'neo-theme-neo-dark').then(() => 'resolved', error => error.message);
            await settle(true);
            report.first    = await first;
            report.failed   = registry('main');
            report.admitted = app.getWindowThemes('main');
            report.loading  = app.countLoadingThemeFiles;
            calls.splice(0);

            const second = app.loadThemeFiles('main', 'neo-theme-neo-dark');
            report.retry = calls.splice(0);
            await settle();
            await second;
            report.loaded   = registry('main');
            report.readmitted = app.getWindowThemes('main')
        `);

        expect(report).toEqual({
            first     : 'Stylesheet failed to load',
            failed    : {'Neo.Global': {src: 'loaded', 'theme-base': 'loaded', 'theme-classic': 'loaded'}},
            admitted  : ['neo-theme-light'],
            loading   : 0,
            retry     : [{className: 'Neo.Global', folders: ['theme-neo'], themes: ['neo-theme-neo-dark'], windowId: 'main'}],
            loaded    : {'Neo.Global': {src: 'loaded', 'theme-base': 'loaded', 'theme-classic': 'loaded', 'theme-neo': 'loaded'}},
            readmitted: ['neo-theme-light', 'neo-theme-neo-dark']
        })
    });

    test('a failed boot sheet reports once and leaves no entry, so loading its listed theme requests it again', async () => {
        const report = await runCase(`
            process.on('unhandledRejection', reason => {(report.unhandled ??= []).push(reason.message)});

            app.initWindowThemes('main');
            calls.splice(0);
            await settle(true);
            report.failed  = registry('main');
            report.loading = app.countLoadingThemeFiles;

            const load = app.loadThemeFiles('main', 'neo-theme-light');
            report.retry = calls.splice(0);
            await settle();
            await load;
            report.loaded = registry('main')
        `);

        expect(report).toEqual({
            unhandled: ['Stylesheet failed to load'],
            failed   : {'Neo.Global': {}},
            loading  : 0,
            retry    : [{className: 'Neo.Global', folders: ['src', 'theme-base', 'theme-classic'], themes: ['neo-theme-light'], windowId: 'main'}],
            loaded   : {'Neo.Global': {src: 'loaded', 'theme-base': 'loaded', 'theme-classic': 'loaded'}}
        })
    });

    test('a load whose sheets are loaded asks Main nothing, concurrent loads share requests, and none holds mounts as those of a mounting class do', async () => {
        const report = await runCase(`
            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            await settle();
            calls.splice(0);

            await app.loadThemeFiles('main', 'neo-theme-light');
            report.loaded = calls.splice(0);

            const loads = [app.loadThemeFiles('main', 'neo-theme-neo-dark'), app.loadThemeFiles('main', 'neo-theme-neo-dark')];
            report.joined  = calls.splice(0).map(({className}) => className);
            report.pending = registry('main');
            report.loading = app.countLoadingThemeFiles;

            app.insertThemeFiles('main', null, 'Neo.button.Base');
            report.mounting = app.countLoadingThemeFiles;
            await settle();
            await Promise.all(loads);
            report.settled = app.countLoadingThemeFiles
        `);

        expect(report).toEqual({
            loaded : [],
            joined : ['Neo.Global', 'Neo.component.Base'],
            pending: {
                'Neo.Global'        : {src: 'loaded', 'theme-base': 'loaded', 'theme-classic': 'loaded', 'theme-neo': 'pending'},
                'Neo.component.Base': {src: 'loaded', 'theme-classic': 'loaded', 'theme-neo': 'pending'}
            },
            loading : 0,
            mounting: 1,
            settled : 0
        })
    });

    for (const [fail, result] of [[false, 'resolved'], [true, 'Stylesheet failed to load']]) {
        test(`a load started before the theme map waits for it, and its window's cached classes request the theme as it lands (${result})`, async () => {
            const report = await runCase(`
                process.on('unhandledRejection', () => {});

                const {fileInfo} = Neo.cssMap;

                delete Neo.cssMap;
                app.themedWindows.add('main');
                app.insertThemeFiles('main', null, 'Neo.component.Base');

                const load = app.loadThemeFiles('main', 'neo-theme-neo-dark').then(() => 'resolved', error => error.message);
                await tick();
                report.beforeMap = calls.splice(0);

                app.createThemeMap(fileInfo);
                report.onMap = brief(calls.splice(0));
                await settle(${fail});
                report.result = await load
            `);

            expect(report).toEqual({
                beforeMap: [],
                onMap    : [
                    'setThemeMap',
                    'Neo.Global: src theme-base theme-classic theme-neo',
                    'Neo.component.Base: src theme-classic theme-neo'
                ],
                result
            })
        })
    }

    test('a class whose boot sheets were left out or delivered registers anyway, so a theme loaded later fetches what it lacks', async () => {
        const report = await runCase(`
            // A blank first theme leaves Neo.Global's sheets out at boot
            app.initWindowThemes('blank');
            app.insertThemeFiles('blank', null, 'Neo.button.Base');
            report.blankBoot = brief(calls.splice(0));
            await settle();

            const blank = app.loadThemeFiles('blank', 'neo-theme-neo-dark');
            report.blankLoad = brief(calls.splice(0));
            await settle();
            await blank;

            // An SSR server delivered the listed theme's sheets of the classes it rendered
            Neo.windowConfigs.ssr = {themes: ['neo-theme-light'], useSSR: true};
            Neo.cssMap.ssr        = {Neo: {component: {Base: true}}};

            app.initWindowThemes('ssr');
            app.insertThemeFiles('ssr', null, 'Neo.component.Base');
            report.ssrBoot = brief(calls.splice(0));

            const ssr = app.loadThemeFiles('ssr', 'neo-theme-neo-dark');
            report.ssrLoad = brief(calls.splice(0));
            await settle();
            await ssr
        `);

        expect(report).toEqual({
            blankBoot: ['setThemeMap', 'Neo.button.Base: src theme-base'],
            blankLoad: ['Neo.Global: src theme-base theme-neo', 'Neo.button.Base: theme-neo'],
            ssrBoot  : ['setThemeMap'],
            ssrLoad  : ['Neo.Global: theme-neo', 'Neo.component.Base: theme-neo']
        })
    });

    test('an SSR server delivered only the listed themes, so a class it rendered requests a theme loaded before it registered', async () => {
        const report = await runCase(`
            const {fileInfo} = Neo.cssMap;

            Neo.windowConfigs.cold = {themes: ['neo-theme-light'], useSSR: true};
            Neo.windowConfigs.warm = {themes: ['neo-theme-light'], useSSR: true};

            // Cold: the load starts before the theme map, and the rendered class registers as the map lands
            delete Neo.cssMap;
            Object.assign(Neo.config, {useSSR: true, cssMap: {cold: {Neo: {component: {Base: true}}}}});
            app.themedWindows.add('cold');
            app.insertThemeFiles('cold', null, 'Neo.component.Base');

            const cold = app.loadThemeFiles('cold', 'neo-theme-neo-dark');
            await tick();
            app.createThemeMap(fileInfo);
            await tick();
            report.cold = brief(calls.splice(0));
            await settle();
            await cold;

            // Warm: the map is present, and the rendered class registers after the load
            Neo.cssMap.warm = {Neo: {component: {Base: true}}};
            app.initWindowThemes('warm');

            const warm = app.loadThemeFiles('warm', 'neo-theme-neo-dark');
            await settle();
            await warm;
            app.insertThemeFiles('warm', null, 'Neo.component.Base');
            report.warm = brief(calls.splice(0))
        `);

        expect(report).toEqual({
            cold: ['setThemeMap', 'Neo.component.Base: theme-neo', 'Neo.Global: theme-neo'],
            warm: ['setThemeMap', 'Neo.Global: theme-neo', 'Neo.component.Base: theme-neo']
        })
    });

    test('a single component can name more sheets than its class, and its window requests them', async () => {
        const report = await runCase(`
            const {default: Component} = await import('./src/component/Base.mjs');

            app.initWindowThemes('main');
            Neo.create(Component, {additionalThemeFiles: ['Neo.button.Base'], windowId: 'main'});
            Neo.create(Component, {windowId: 'main'});
            report.calls = brief(calls)
        `);

        expect(report.calls).toEqual([
            'setThemeMap',
            'Neo.Global: src theme-base theme-classic',
            'Neo.component.Base: src theme-classic',
            'Neo.button.Base: src theme-base theme-classic'
        ])
    });

    test('a window waits for the sheets of what a component and its parts wear, and for no others', async () => {
        const report = await runCase(`
            // What the worker reads of a component: its parts, and their classes up to the last one with a name
            const
                classOf = (className, parent=Object.prototype, additionalThemeFiles) => Object.assign(Object.create(parent), {className, additionalThemeFiles}),
                wearing = (...prototypes) => ({getThemedParts: () => prototypes.map(prototype => Object.create(prototype))}),
                single  = Object.assign(Object.create(classOf('Neo.component.Base')), {additionalThemeFiles: ['Neo.button.Base']}),
                plain   = classOf('Neo.component.Base'),
                button  = classOf('Neo.button.Base', plain),
                cases   = {
                    plain     : [plain],
                    button    : [button],
                    child     : [classOf('Demo.view.Button', button)],
                    additional: [classOf('Demo.view.Label', plain, ['Neo.button.Base'])],
                    part      : [plain, classOf('Neo.plugin.Base', plain, ['Neo.button.Base'])],
                    app       : [classOf('Demo.Card', plain)],
                    nameless  : [plain, class Helper {}.prototype, null]
                },
                ask     = windowId => [
                    ...Object.keys(cases).filter(key => app.awaitsThemeFiles(windowId, [wearing(...cases[key])])),
                    ...app.awaitsThemeFiles(windowId, [{getThemedParts: () => [single]}]) ? ['single'] : []
                ].join(' ');

            app.initWindowThemes('main');
            report.boot = ask('main');
            await settle();
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            await settle();
            report.idle = ask('main');

            app.insertThemeFiles('main', null, 'Neo.button.Base');
            report.button = ask('main');
            report.other  = ask('blank');
            await settle();
            report.loaded = ask('main');

            app.insertThemeFiles('main', null, 'Demo.Card');
            report.app = ask('main')
        `);

        expect(report).toEqual({
            boot  : 'plain button child additional part app nameless single',
            idle  : '',
            button: 'button child additional part single',
            other : '',
            loaded: '',
            app   : 'app'
        })
    });

    test('a window can paint a theme it admits once every class it holds has the theme\'s sheets loaded or requested for its mount', async () => {
        const report = await runCase(`
            process.on('unhandledRejection', reason => {(report.unhandled ??= []).push(reason.message)});

            const paints = theme => app.canPaintTheme('main', theme);

            report.fresh = [paints('neo-theme-light'), paints('neo-theme-neo-dark')];

            app.initWindowThemes('main');
            report.booting = paints('neo-theme-light');
            await settle();
            report.booted = paints('neo-theme-light');

            app.insertThemeFiles('main', null, 'Neo.component.Base');
            report.mounting = paints('neo-theme-light');
            await settle();
            report.mounted = paints('neo-theme-light');

            const load = app.loadThemeFiles('main', 'neo-theme-neo-dark');
            report.loading = paints('neo-theme-neo-dark');
            app.insertThemeFiles('main', null, 'Neo.button.Base');
            report.mountingWhileLoading = paints('neo-theme-neo-dark');
            await settle();
            await load;
            report.runtime = paints('neo-theme-neo-dark');

            app.insertThemeFiles('main', null, 'Demo.Card');
            await settle(true);
            report.failedMount = paints('neo-theme-neo-dark')
        `);

        // A mount's request holds every paint until its sheets are in; a runtime load holds none
        expect(report).toEqual({
            fresh               : [true, false],
            booting             : true,
            booted              : true,
            mounting            : true,
            mounted             : true,
            loading             : false,
            mountingWhileLoading: false,
            runtime             : true,
            failedMount         : false,
            unhandled           : ['Stylesheet failed to load']
        })
    });

    test('a window admits each listed theme whose folders its admitted themes already load, so a pair\'s other scheme paints at once', async () => {
        const report = await runCase(`
            Object.assign(Neo.cssMap.fileInfo.themes, {'neo-theme-dark': ['theme-classic'], 'neo-theme-neo-light': ['theme-neo']});
            Neo.windowConfigs.main.themes = ['neo-theme-light', 'neo-theme-neo-dark', 'neo-theme-dark', 'neo-theme-missing'];

            report.admitted = app.getWindowThemes('main');

            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            report.boot = brief(calls.splice(0));
            await settle();

            report.paints = ['neo-theme-dark', 'neo-theme-neo-dark'].map(theme => app.canPaintTheme('main', theme))
        `);

        // Classic Dark shares Classic Light's folder; Neo Dark has a folder of its own and loads on first use
        expect(report).toEqual({
            admitted: ['neo-theme-light', 'neo-theme-dark'],
            boot    : ['setThemeMap', 'Neo.Global: src theme-base theme-classic', 'Neo.component.Base: src theme-classic'],
            paints  : [true, false]
        })
    });

    test('no window paints a theme, even one the app lists', async () => {
        const report = await runCase(`
            Neo.config.themes = ['neo-theme-light', 'neo-theme-neo-dark'];

            report.paints = [
                app.canPaintTheme(null, 'neo-theme-neo-dark'),
                app.canPaintTheme(undefined, 'neo-theme-light'),
                app.canPaintTheme('main', 'neo-theme-light')
            ]
        `);

        // A component without a window holds its theme for the window it gets (Neo.component.Base#holdTheme)
        expect(report).toEqual({paints: [false, false, true]})
    });

    test('a window without themes boots no sheet and loads a theme at runtime; a blank first theme boots as before', async () => {
        const report = await runCase(`
            app.initWindowThemes('bare');
            app.insertThemeFiles('bare', null, 'Neo.button.Base');
            report.boot       = calls.splice(0);
            report.registered = [...app.themeRegistry.get('bare').keys()];

            const load = app.loadThemeFiles('bare', 'neo-theme-neo-dark');
            report.load = calls.splice(0);
            await settle();
            await load;
            report.loading = app.countLoadingThemeFiles;

            app.initWindowThemes('blank');
            app.insertThemeFiles('blank', null, 'Neo.button.Base');
            report.blank = calls.splice(0)
        `);

        expect(report).toEqual({
            boot      : [{setThemeMap: 'bare'}],
            registered: ['Neo.Global', 'Neo.button.Base'],
            load      : [
                {className: 'Neo.Global',      folders: ['src', 'theme-base', 'theme-neo'], themes: ['neo-theme-neo-dark'], windowId: 'bare'},
                {className: 'Neo.button.Base', folders: ['src', 'theme-base', 'theme-neo'], themes: ['neo-theme-neo-dark'], windowId: 'bare'}
            ],
            loading: 0,
            blank  : [
                {setThemeMap: 'blank'},
                {className: 'Neo.button.Base', folders: ['src', 'theme-base'], themes: [''], windowId: 'blank'}
            ]
        })
    });

    test('entries are keyed by window, theme-map key and folder, and closing the window drops them', async () => {
        const report = await runCase(`
            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Demo.view.Card');
            report.keys     = [...app.themeRegistry.keys()];
            report.registry = registry('main');
            await settle();

            const load = app.loadThemeFiles('main', 'neo-theme-neo-dark');
            await settle();
            await load;

            app.reapWindow('main');
            report.reaped = {registry: app.themeRegistry.has('main'), runtimeThemes: app.runtimeThemes.has('main')}
        `);

        expect(report).toEqual({
            keys    : ['main'],
            registry: {
                'Neo.Global'       : {src: 'pending', 'theme-base': 'pending', 'theme-classic': 'pending'},
                'apps.palette.Card': {src: 'pending'}
            },
            reaped: {registry: false, runtimeThemes: false}
        })
    });

    test('setting a variable of a theme its window has not loaded loads the theme first, then asks Main with its folders', async () => {
        const report = await runCase(`
            const sets = [];

            app.windowAddons.main = {Stylesheet: true};
            Neo.main.addon.Stylesheet.setCssVariable = async data => {sets.push(data); return true};

            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            await settle();
            calls.splice(0);

            const set = app.setCssVariable({key: 'probe-color', theme: 'neo-theme-neo-dark', value: '#112233', windowId: 'main'});
            await tick();
            report.loading = {requests: brief(calls.splice(0)), sets: sets.length};

            await settle();
            report.result = await set;
            report.set    = sets.splice(0);

            await app.setCssVariable({key: 'probe-color', theme: 'neo-theme-neo-dark', value: '#445566', windowId: 'main'});
            report.loaded = {requests: calls.splice(0).length, sets: sets.length}
        `);

        // Main is asked once the theme's sheets are in; a theme already in asks Main at once
        expect(report).toEqual({
            loading: {requests: ['Neo.Global: theme-neo', 'Neo.component.Base: theme-neo'], sets: 0},
            result : true,
            set    : [{folders: ['theme-neo'], key: 'probe-color', theme: 'neo-theme-neo-dark', value: '#112233', windowId: 'main'}],
            loaded : {requests: 0, sets: 1}
        })
    });

    test('a failed load of its theme still asks Main, which answers for the sheets that are in', async () => {
        const report = await runCase(`
            const sets = [];

            app.windowAddons.main = {Stylesheet: true};
            Neo.main.addon.Stylesheet.setCssVariable = async data => {sets.push(data.key); return true};

            app.initWindowThemes('main');
            app.insertThemeFiles('main', null, 'Neo.component.Base');
            await settle();

            const set = app.setCssVariable({key: 'probe-color', theme: 'neo-theme-neo-dark', value: '#112233', windowId: 'main'}).then(
                result => ({result}), error => ({rejected: error.message}));
            await tick();
            await settle(true);
            report.outcome = await set;
            report.sets    = sets
        `);

        expect(report).toEqual({outcome: {result: true}, sets: ['probe-color']})
    })
});
