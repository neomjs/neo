import {test, expect}  from '@playwright/test';
import {execFile}      from 'child_process';
import path            from 'path';
import {promisify}     from 'util';
import {fileURLToPath} from 'url';

const
    __dirname     = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT     = path.resolve(__dirname, '../../../..'),
    execFileAsync = promisify(execFile);

/**
 * @summary Loads `src/Main.mjs` in a stubbed main-thread context whose `window.open` returns one fake
 * popup with the given geometry, opens a window through `Main#windowOpen`, and reports what the
 * popup was opened with, where it navigated and every `resizeTo` call it received.
 *
 * The geometry is what the opener can read synchronously after `window.open()`: an unemulated
 * Chrome answers `outerWidth`/`outerHeight` 0 for a popup that has no frame yet, an emulated page
 * answers the requested extent at once.
 * @param {Object} geometry `{innerWidth, innerHeight, outerWidth, outerHeight}`
 * @param {String} windowFeatures
 * @param {Object} [page] The opener page. `baseURI` defaults to `href`, as on a page without `<base>`.
 * @param {String} [page.baseURI]
 * @param {String} [page.href='http://localhost:8080/apps/workstation/index.html']
 * @param {String} [page.url='./index.html?popout=metrics'] The URL passed to `windowOpen`.
 * @param {String} [page.launchPage] Optional same-origin page a browser can open after consent
 * @param {String} [page.replay] Action on a blocked request
 * @returns {Promise<{navigations: String[], opened: Boolean, opens: String[], resizes: Number[][]}>}
 */
async function openWith(geometry, windowFeatures, {baseURI, href='http://localhost:8080/apps/workstation/index.html', url='./index.html?popout=metrics', launchPage, replay}={}) {
    const script = `
        import Neo from '${REPO_ROOT}/src/Neo.mjs';
        import * as core from '${REPO_ROOT}/src/core/_export.mjs';
        import {setup} from '${REPO_ROOT}/test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});

        globalThis.document = {
            baseURI            : ${JSON.stringify(baseURI ?? href)},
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
        globalThis.location            = {href: ${JSON.stringify(href)}, origin: 'http://localhost:8080'};
        globalThis.screen              = {orientation: {}};
        globalThis.matchMedia          = () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}});
        globalThis.Worker              = class {};
        globalThis.SharedWorker        = class {};

        Neo.insideWorker = true;
        delete Neo.main.DomAccess;
        delete Neo.main.DomEvents;
        delete Neo.worker.Manager;

        const navigations = [], opens = [], resizes = [], storage = new Map();

        const replay = ${JSON.stringify(replay)};
        let popup;
        globalThis.open = target => {
            opens.push(target);

            popup = {
                opener        : window,
                ...${JSON.stringify(geometry)},
                closed        : false,
                document      : {createElement: () => ({}), head: {append() {}}},
                location      : {href: target, replace(next) {navigations.push(next)}},
                sessionStorage: storage,
                close() {},
                resizeTo(width, height) {
                    if (replay === 'fixed') throw new Error('Window size is fixed');
                    resizes.push([width, height])
                }
            };
            return replay ? null : popup
        };

        const {default: Main} = await import('${REPO_ROOT}/src/Main.mjs');

        const {canvasGroupStorageKey} = await import('${REPO_ROOT}/src/worker/CanvasGroups.mjs');
        const stage = Main.stageWindowOpen, staged = [];
        Main.stageWindowOpen = function(win, request) {
            staged.push(request.windowName);
            return stage.call(this, win, request)
        };
        Neo.worker.Manager.canvasGroup = 'shared-sky';
        storage.setItem = storage.set.bind(storage);
        storage.removeItem = storage.delete.bind(storage);
        const opened = Main.windowOpen({
            launchPage    : ${JSON.stringify(launchPage)},
            url           : ${JSON.stringify(url)},
            windowFeatures: ${JSON.stringify(windowFeatures)},
            windowName    : 'tearout-metrics'
        });

        if (replay === 'cancel') Main.windowCloseAll();
        if (replay === 'wrong') popup.location.href += '-wrong';
        if (replay === 'closed') popup.closed = true;
        if (replay === 'navigated') Object.defineProperty(popup, 'location', {get() {throw new Error('Window left the origin')}});
        if (replay === 'detached') popup.opener = null;
        if (replay === 'retry') Main.windowOpen({url: './retry.html', windowName: 'tearout-metrics'});
        const resumed   = replay && Main.resumeWindowOpen(popup),
              duplicate = replay && Main.resumeWindowOpen(popup);
        const lifetime = [];
        let loading;
        if (replay === 'lifetime') {
            const events = new EventTarget();
            globalThis.addEventListener = events.addEventListener.bind(events);
            const {default: ClosePopups} = await import('${REPO_ROOT}/src/main/addon/ClosePopups.mjs');
            const addon = Neo.create(ClosePopups);
            loading = addon.isLoading;
            let closes = 0;
            popup.close = () => closes++;
            const hide = persisted => events.dispatchEvent(Object.assign(new Event('pagehide'), {persisted}));
            hide(true);
            lifetime.push(closes);
            hide(false);
            hide(false);
            lifetime.push(closes);
            addon.destroy();
            Main.openWindows.second = {win: {close() {closes++}}};
            hide(false);
            lifetime.push(closes)
        }
        const canvasGroup = storage.get(canvasGroupStorageKey);
        console.log('PROBE ' + JSON.stringify({lifetime, loading, canvasGroup, navigations, opened, opens, resizes, resumed, duplicate, staged}));
        process.exit(0)
    `;

    const {stdout} = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {cwd: REPO_ROOT});

    return JSON.parse(stdout.split('\n').find(line => line.startsWith('PROBE ')).substring(6))
}

/**
 * @summary `Main#windowOpen` makes the requested height the popup's total height. The request is
 * the authority for that resize: a newborn popup has no frame to read yet, and on an unemulated
 * Chrome its outer geometry answers 0 until it is laid out, so a resize built from that reading
 * lands on the platform's minimum width instead of the request.
 */
test.describe('Neo.Main#windowOpen — the requested size is the popup\'s total size', () => {
    test('a newborn popup that reports no frame yet is resized to the request, not to its unlaid geometry', async () => {
        const result = await openWith(
            {innerHeight: 239, innerWidth: 320, outerHeight: 0, outerWidth: 0},
            'height=240,left=3956,top=687,width=320'
        );

        expect(result.opened).toBe(true);
        expect(result.resizes).toEqual([[320, 240]])
    });

    test('a popup whose frame is readable at once gets the same total size', async () => {
        const result = await openWith(
            {innerHeight: 240, innerWidth: 320, outerHeight: 306, outerWidth: 320},
            'height=240,left=3956,top=687,width=320'
        );

        expect(result.resizes).toEqual([[320, 240]])
    });

    test('a request that names no size leaves the popup as the platform made it', async () => {
        const result = await openWith(
            {innerHeight: 239, innerWidth: 320, outerHeight: 0, outerWidth: 0},
            'left=3956,top=687'
        );

        expect(result.opened).toBe(true);
        expect(result.resizes).toEqual([])
    })
});

/**
 * @summary `Main#windowOpen` resolves a relative URL against the document's base URL, as
 * `window.open()` itself does. Under a pathname router the location names a route, not a
 * directory: the released Portal runs at `/home`, while its `<base href>` names the build
 * directory that holds `childapps/`.
 */
test.describe('Neo.Main#windowOpen — a relative URL resolves against the document base', () => {
    test('a routed page with a <base> opens its child app under the base, not under the route', async () => {
        const result = await openWith(
            {innerHeight: 240, innerWidth: 320, outerHeight: 306, outerWidth: 320},
            'height=240,left=0,top=0,width=320',
            {
                baseURI: 'http://localhost:8080/dist/production/apps/portal/',
                href   : 'http://localhost:8080/home',
                url    : './childapps/preview/index.html?id=neo-live-preview-1'
            }
        );

        expect(result.navigations).toEqual(['http://localhost:8080/dist/production/apps/portal/childapps/preview/index.html?id=neo-live-preview-1']);
        expect(result.opens).toEqual(['about:blank']);
        expect(result.staged).toEqual(['tearout-metrics'])
    })
});

test.describe('Neo.Main#windowOpen — delayed popup approval', () => {
    const launchPage = './launch.html',
          features   = 'width=410,height=410';

    test('a browser can finish one blocked launch after approval and preserve the requested dimensions', async () => {
        const result = await openWith({}, features, {launchPage, replay: 'allow'});

        expect(result.opened).toBe(false);
        expect(result.opens[0]).toMatch(/^http:\/\/localhost:8080\/apps\/workstation\/launch\.html#/);
        expect(result.resumed).toBe(true);
        expect(result.canvasGroup).toBe('shared-sky');
        expect(result.duplicate).toBe(false);
        expect(result.staged).toEqual(['tearout-metrics']);
        expect(result.navigations).toEqual(['http://localhost:8080/apps/workstation/index.html?popout=metrics']);
        expect(result.resizes).toEqual([[410, 410]])
    });

    test('cancelled or mismatched launch pages cannot resume a popup', async () => {
        for (const replay of ['cancel', 'closed', 'wrong', 'detached', 'navigated', 'retry']) {
            const result = await openWith({}, features, {launchPage, replay});

            expect(result.resumed).toBe(false);
            expect(result.staged).toEqual([]);
            expect(result.canvasGroup).toBeUndefined();
            expect(result.navigations).toEqual([])
        }
    });

    test('the opt-in opener addon preserves cached pages, closes once and detaches on destroy', async () => {
        const result = await openWith({}, features, {launchPage, replay: 'lifetime'});

        expect(result.loading).toBe(false);
        expect(result.resumed).toBe(true);
        expect(result.lifetime).toEqual([0, 1, 1])
    });

    test('a fixed-size popup can still navigate after approval', async () => {
        const result = await openWith({}, features, {launchPage, replay: 'fixed'});

        expect(result.resumed).toBe(true);
        expect(result.navigations).toHaveLength(1)
    });

    test('invalid or cross-origin staging pages leave the default staging behavior intact', async () => {
        for (const launchPage of ['https://example.org/launch.html', 'https://[']) {
            const result = await openWith({}, features, {launchPage});

            expect(result.opens).toEqual(['about:blank'])
        }
    })
});
