import {test, expect}                 from '@playwright/test';
import {execFile}                     from 'child_process';
import fs                             from 'fs';
import os                             from 'os';
import path                           from 'path';
import {promisify}                    from 'util';
import {fileURLToPath, pathToFileURL} from 'url';

const
    __dirname     = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT     = path.resolve(__dirname, '../../../..'),
    ADDON         = 'NoSuchWorkspaceAddon',
    execFileAsync = promisify(execFile);

/**
 * @summary The import specifier of a file below `root`, as a `file:` URL: the absolute form Node accepts on every
 * platform. A raw Windows path such as `G:\neo/src/Neo.mjs` reads as a URL with the scheme `g:`.
 * `pathToFileURL` resolves no symlinks, so a `--preserve-symlinks` engine path stays as given.
 * @param {String} root
 * @param {String} relativePath
 * @returns {String}
 */
const fileUrl = (root, relativePath) => pathToFileURL(path.join(root, relativePath)).href;

/**
 * @summary Loads `src/Main.mjs` in a stubbed main-thread context, asks it for one addon under one
 * environment, and reports where the import resolved.
 *
 * Missing addons report the absolute path attempted. A physical fixture addon instead reports its own
 * module URL and registration, so a successful import cannot hide a route to the wrong package.
 * @param {String} environment
 * @param {String} name
 * @param {String} [engine=REPO_ROOT] the directory the engine is loaded from; symlinks in it are preserved
 * @param {String|null} [addonClass=null] Fixture namespace to inspect after the real import and registration.
 * @returns {Promise<Object>}
 */
async function resolveAddon(environment, name, engine=REPO_ROOT, addonClass=null) {
    const script = `
        import Neo from '${fileUrl(engine, 'src/Neo.mjs')}';
        import * as core from '${fileUrl(engine, 'src/core/_export.mjs')}';
        import {setup} from '${fileUrl(engine, 'test/playwright/setup.mjs')}';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});
        Neo.config.environment = '${environment}';

        globalThis.document = {
            readyState         : 'loading',
            hidden             : false,
            visibilityState    : 'visible',
            addEventListener   : () => {},
            removeEventListener: () => {},
            getElementById     : () => null,
            querySelector      : () => null,
            createElement      : () => ({addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}}),
            body               : {addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}},
            documentElement    : {classList: {add: () => {}, remove: () => {}}}
        };
        globalThis.window              = globalThis;
        globalThis.addEventListener    = () => {};
        globalThis.removeEventListener = () => {};
        globalThis.location            = {};
        globalThis.screen              = {orientation: {}};
        globalThis.matchMedia          = () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}});
        globalThis.Worker              = class {};
        globalThis.SharedWorker        = class {};

        Neo.insideWorker = true;
        delete Neo.main.DomAccess;
        delete Neo.main.DomEvents;
        delete Neo.worker.Manager;

        const {default: Main} = await import('${fileUrl(engine, 'src/Main.mjs')}');
        Main.addon = {};

        try {
            await Main.importAddon({name: '${name}'});
            const addon = ${addonClass ? `Neo.ns(${JSON.stringify(addonClass)})` : 'null'};
            console.log('PROBE ' + JSON.stringify({
                code: null,
                message: 'imported',
                ...(addon ? {addon: {
                    moduleUrl: addon.getModuleUrl(),
                    registered: Main.addon[addon.constructor.name] === addon
                }} : {})
            }));
            addon?.destroy()
        } catch (error) {
            console.log('PROBE ' + JSON.stringify({code: error.code, message: error.message}))
        }
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--preserve-symlinks', '--input-type=module', '-e', script], {cwd: REPO_ROOT});

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).substring(6))
}

/**
 * @summary Hands `Neo.Main` a real `main.addon.Base` whose remote registration is delayed and whose
 * library files never load, and reports what had happened when `importAddon` resolved.
 *
 * The two states this separates: registration, which is a round trip no fixed delay bounds and which the
 * caller's proxy depends on, and full readiness, which a lazily loading addon may never reach.
 * `main.addon.Base#initAsync` awaits `super.initAsync()` — resolving `remotesReady` — and only then its
 * `#loadFilesPromise`, so the correct gate answers with `registered: true` while `isReady` is still false.
 * @param {Number} delay how long the addon's `initRemote` takes, in ms
 * @returns {Promise<{registered: Boolean, isReady: Boolean, resolved: Boolean}>}
 */
async function importLazyAddon(delay) {
    const script = `
        import Neo from '${fileUrl(REPO_ROOT, 'src/Neo.mjs')}';
        import * as core from '${fileUrl(REPO_ROOT, 'src/core/_export.mjs')}';
        import {setup} from '${fileUrl(REPO_ROOT, 'test/playwright/setup.mjs')}';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});

        globalThis.document = {
            readyState         : 'loading',
            hidden             : false,
            visibilityState    : 'visible',
            addEventListener   : () => {},
            removeEventListener: () => {},
            getElementById     : () => null,
            querySelector      : () => null,
            createElement      : () => ({addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}}),
            body               : {addEventListener: () => {}, classList: {add: () => {}, remove: () => {}}},
            documentElement    : {classList: {add: () => {}, remove: () => {}}}
        };
        globalThis.window              = globalThis;
        globalThis.addEventListener    = () => {};
        globalThis.removeEventListener = () => {};
        globalThis.location            = {};
        globalThis.screen              = {orientation: {}};
        globalThis.matchMedia          = () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}});
        globalThis.Worker              = class {};
        globalThis.SharedWorker        = class {};

        Neo.insideWorker = true;
        delete Neo.main.DomAccess;
        delete Neo.main.DomEvents;
        delete Neo.worker.Manager;

        const {default: Main}    = await import('${fileUrl(REPO_ROOT, 'src/Main.mjs')}');
        const {default: AddonBase} = await import('${fileUrl(REPO_ROOT, 'src/main/addon/Base.mjs')}');

        let registered = false;

        class LazyAddon extends AddonBase {
            static config = {
                className     : 'Neo.main.addon.LazyProbe',
                // The files never load, so \`isReady\` never turns true: the readiness gate would hang here
                useLazyLoading: true
            }

            async initRemote() {
                await new Promise(resolve => setTimeout(resolve, ${delay}));
                registered = true;
                await super.initRemote()
            }
        }

        Neo.setupClass(LazyAddon);

        // onDomContentLoaded never fires in this stub, so its registry has to exist before an addon lands in it
        Main.addon             = {};
        Main.importAddonModule = async () => ({default: LazyAddon});

        const resolved = await Promise.race([
            Main.importAddon({name: 'LazyProbe'}).then(() => true),
            new Promise(resolve => setTimeout(() => resolve(false), ${delay} + 2000))
        ]);

        console.log('PROBE ' + JSON.stringify({registered, isReady: Neo.main.addon.LazyProbe?.isReady === true, resolved}))
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--preserve-symlinks', '--input-type=module', '-e', script], {cwd: REPO_ROOT});

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).substring(6))
}

test.describe('Neo.Main addon resolution', () => {
    for (const layout of ['installed', 'linked']) {
        for (const environment of ['development', 'dist/esm']) {
            for (const {packageName, root} of [
                {packageName: 'fixture-native-hooks', root: 'src/main/addon'},
                {packageName: '@fixture/native-hooks', root: 'browser/hooks'}
            ]) {
                test(`${environment} imports ${packageName} from its declared root with the ${layout} Engine layout`, async () => {
                    const workspace    = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-package-addon-'))),
                          engine       = path.join(workspace, 'node_modules/neo.mjs'),
                          engineTarget = layout === 'installed' ? engine :
                              path.join(workspace, 'node_modules/.pnpm/neo.mjs@1.0.0/node_modules/neo.mjs'),
                          addonClass = 'Test.MainPackageAddon.NativeHooks',
                          name = `node_modules/${packageName}/${root}/NativeHooks`,
                          modulePath = `${name}.mjs`,
                          packagePath = path.join(workspace, 'node_modules', packageName);

                    try {
                        // The scaffold loads workspace/node_modules/neo.mjs/src/Main.mjs. A server follows the
                        // link without changing that browser URL to .pnpm's physical path. Webpack's physical
                        // linked-package resolution and emitted-ESM layouts have separate build guards.
                        fs.mkdirSync(path.dirname(engineTarget), {recursive: true});
                        fs.symlinkSync(REPO_ROOT, engineTarget, 'dir');
                        if (layout === 'linked') fs.symlinkSync(engineTarget, engine, 'dir');

                        fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({
                            name        : 'main-package-addon-consumer', type: 'module',
                            dependencies: {[packageName]: '1.0.0'}
                        }));
                        fs.mkdirSync(path.join(packagePath, root), {recursive: true});
                        fs.writeFileSync(path.join(packagePath, 'package.json'), JSON.stringify({
                            name: packageName, version: '1.0.0', type: 'module', neo: {mainAddons: [root]}
                        }));
                        const addonSource = `
                            import Neo from '${fileUrl(engine, 'src/Neo.mjs')}';
                            import AddonBase from '${fileUrl(engine, 'src/main/addon/Base.mjs')}';

                            class NativeHooks extends AddonBase {
                                static config = {className: '${addonClass}', preloadFilesDelay: false}

                                getModuleUrl() {
                                    return import.meta.url
                                }
                            }

                            export default Neo.setupClass(NativeHooks);
                        `;
                        fs.writeFileSync(path.join(workspace, modulePath), addonSource);

                        if (layout === 'linked') {
                            const workspaceAddon = 'src/main/addon/NativeHooks.mjs';

                            fs.mkdirSync(path.dirname(path.join(workspace, workspaceAddon)), {recursive: true});
                            fs.writeFileSync(path.join(workspace, workspaceAddon), addonSource);

                            const control = await resolveAddon(environment, 'WS/NativeHooks', engine, addonClass);

                            expect(control, 'the existing WS route loads through the same logical linked Main URL').toEqual({
                                code   : null,
                                message: 'imported',
                                addon  : {moduleUrl: fileUrl(workspace, workspaceAddon), registered: true}
                            })
                        }

                        const result = await resolveAddon(environment, name, engine, addonClass);

                        expect(result).toEqual({
                            code   : null,
                            message: 'imported',
                            addon  : {moduleUrl: fileUrl(workspace, modulePath), registered: true}
                        })
                    } finally {
                        fs.rmSync(workspace, {recursive: true, force: true})
                    }
                })
            }
        }
    }

    test('dist/esm resolves a WS/ addon inside its own tree, where the build emitted it beside the engine addons', async () => {
        const {code, message} = await resolveAddon('dist/esm', `WS/${ADDON}`);

        expect(code).toBe('ERR_MODULE_NOT_FOUND');
        expect(message).toContain(path.join(REPO_ROOT, 'src/main/addon', `${ADDON}.mjs`))
    });

    test('development resolves a WS/ addon from the workspace root, three levels above the engine source', async () => {
        const {code, message} = await resolveAddon('development', `WS/${ADDON}`);

        expect(code).toBe('ERR_MODULE_NOT_FOUND');
        expect(message).toContain(path.resolve(REPO_ROOT, '../../src/main/addon', `${ADDON}.mjs`))
    });

    test('dist/esm keeps a WS/ addon at the workspace root while the engine runs from its installed package', async () => {
        const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ws-addon-'))),
              engine    = path.join(workspace, 'node_modules/neo.mjs');

        fs.mkdirSync(path.dirname(engine));
        fs.symlinkSync(REPO_ROOT, engine, 'dir');

        try {
            const {code, message} = await resolveAddon('dist/esm', `WS/${ADDON}`, engine);

            expect(code).toBe('ERR_MODULE_NOT_FOUND');
            expect(message).toContain(path.join(workspace, 'src/main/addon', `${ADDON}.mjs`))
        } finally {
            fs.rmSync(workspace, {recursive: true, force: true})
        }
    });

    test('an engine addon resolves beside Main in both environments', async () => {
        for (const environment of ['development', 'dist/esm']) {
            const {message} = await resolveAddon(environment, ADDON);

            expect(message, environment).toContain(path.join(REPO_ROOT, 'src/main/addon', `${ADDON}.mjs`))
        }
    });

    test('importAddon waits for the addon to register its remotes, and not for it to be ready', async () => {
        // 60 ms outlasts the 20 ms sleep this replaced, so registration and elapsed time are distinguishable
        const slow = await importLazyAddon(60);

        expect(slow.resolved,   'the import resolves, though this addon is never ready').toBe(true);
        expect(slow.registered, 'and only once the addon has registered its remotes').toBe(true);
        expect(slow.isReady,    'which is a weaker gate than readiness: its files never load').toBe(false);

        // The control: an addon registering instantly reports the same three, so the arm reads state, not a delay
        const instant = await importLazyAddon(0);

        expect(instant, 'an instantly registering addon reports the same').toEqual(slow)
    })
});
