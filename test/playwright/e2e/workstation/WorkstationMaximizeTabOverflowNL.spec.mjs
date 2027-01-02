import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Whitebox E2E witness: a maximized dock pane's tab overflow partitions for the size the pane settles
 * at, and so does the restored pane.
 *
 * Maximize and restore resize the pane through a DockFlip. The node takes its new layout box at once, and an
 * inverse transform plays it visually from the old rect. The resize-driven overflow pass lands inside that
 * window, and a settling transform fires no further resize. A pass that read the visual box therefore kept a
 * partition for a width the pane no longer had: two of twelve headers in a maximized pane with room for most.
 *
 * The oracle needs no expected count. Once the motion and the overflow are idle, a forced re-projection must
 * leave the hidden set unchanged, and no visible header may run under the action cluster. Idle alone proved
 * too little: a maximize resize delivered late leaves the previous partition idle and painted, so
 * the witness first waits for the applied split's provenance (`projectedOwnerSize`) to meet the pane's
 * current width, and only then samples.
 *
 * Run: NEO_AGENTOS_RUNTIME_ROOT=<abs path to neo-agent-brain> \
 *      npx playwright test workstation/WorkstationMaximizeTabOverflowNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
const
    NODE      = 'heavy-tabs', // the shipped layout's twelve-tab pane
    OVERFLOW  = 'Neo.tab.plugin.Overflow',
    WORKSPACE = 'Workstation.view.Workspace',
    asArray   = value => (Array.isArray(value) ? value : [value]).filter(Boolean);

/** Boots the Workstation and binds the Neural Link to its one Workspace. */
const boot = async (page, neuralLink) => {
    await page.goto('/apps/workstation/index.html');
    await page.waitForSelector('.workstation-workspace', {timeout: 30000});

    const app         = await neuralLink.connectToApp('Workstation'),
          workspaceId = asArray(await app.findInstances({className: WORKSPACE}, ['id']))[0]?.id;

    expect(workspaceId, 'the Workstation projects one Workspace').toBeTruthy();
    return {app, workspaceId}
};

/** The pane's live tab chrome, once its header buttons are projected. */
const tabChrome = async (app, workspaceId) => {
    let chrome;

    await expect.poll(async () => {
        chrome = await app.callMethod(workspaceId, 'getTabChromeIdentity', [NODE]);
        return Object.keys(chrome?.buttons ?? {}).length
    }, {message: `${NODE} projects its tab chrome`, timeout: 10000}).toBeGreaterThan(0);

    return chrome
};

/** The Overflow plugin owned by the pane's header toolbar. */
const overflowOf = async (app, page, containerId) => {
    const toolbarId = await page.locator(`#${containerId} .neo-tab-header-toolbar`).first().getAttribute('id'),
          plugins   = asArray(await app.findInstances({className: OVERFLOW}, ['id']));

    for (const {id} of plugins) {
        if ((await app.getComponent(id, ['owner.id']))['owner.id'] === toolbarId) return {pluginId: id, toolbarId}
    }

    throw new Error(`no ${OVERFLOW} is owned by ${toolbarId}`)
};

/** Resolves once the overflow plugin has measured every expected tab, has no pass in flight or queued, and returns its hidden set. */
const settledHiddenIds = async (app, pluginId, buttonIds) => {
    let state;

    await expect.poll(async () => {
        state = await app.getComponent(pluginId, ['measuring', 'projectQueued', 'naturalWidths', 'appliedHiddenIds']);
        return !state.measuring && !state.projectQueued && buttonIds.every(id => state.naturalWidths?.[id] > 0)
    }, {message: 'the overflow projection is idle with every tab width measured', timeout: 10000, intervals: [25, 50, 100]}).toBe(true);

    return [...state.appliedHiddenIds ?? []].sort()
};

/** Resolves once the pane's DockFlip has played out: no inline transform, no running animation. */
const flipSettled = (page, containerId) => page.waitForFunction(id => {
    const el = document.getElementById(id);
    return el && !el.style.transform && el.getAnimations().length === 0
}, containerId, {timeout: 15000});

/**
 * The applied split's provenance (`projectedOwnerSize`) meets the pane's current width: the partition the
 * plugin holds was computed FOR the extent the pane shows now, not for the one a still-running DockFlip left
 * behind. A maximize resize delivered late leaves the previous split idle and painted, which idle alone
 * cannot tell apart. This waits for the observable result instead of forcing a projection: a
 * production update that never arrives keeps this poll red until the caller's timeout.
 */
const splitForCurrentWidth = async (app, page, pluginId, toolbarId) => {
    await expect.poll(async () => {
        const {projectedOwnerSize} = await app.getComponent(pluginId, ['projectedOwnerSize']),
              currentWidth         = await page.evaluate(id => document.getElementById(id)?.offsetWidth ?? 0, toolbarId);

        return projectedOwnerSize == null ? Infinity : Math.abs(currentWidth - projectedOwnerSize)
    }, {message: 'the applied split was computed for the pane\'s current width', timeout: 15000}).toBeLessThanOrEqual(1);
};

/**
 * Holds the browser's delivery of EVERY resize `domEvent` to the App Worker (the dispatches
 * `src/main/addon/ResizeObserver.mjs` sends over the worker port) until {@link #releaseToolbarResize}
 * replays them in order and hands the transports back. Holding every resize — the viewport's, the pane's
 * and the toolbar's — starves every projection trigger at once: the pane takes its new layout box through
 * CSS alone while the plugin keeps computing for the old extent, the controlled regression the ticket
 * asks for, without touching production code.
 */
const holdToolbarResize = page => page.evaluate(() => {
    const originalWorker = Worker.prototype.postMessage,
          originalPort   = typeof SharedWorker !== 'undefined' ? MessagePort.prototype.postMessage : null;

    globalThis.__neoHeldToolbarResizes = [];
    globalThis.__neoOriginalWorkerPost = originalWorker;
    globalThis.__neoOriginalPortPost   = originalPort;

    // Manager.sendMessage hands the message to `worker.port` (SharedWorker) or the Worker itself,
    // so both transports are held. Each held message records its own transport, because the replay
    // must hand every dispatch back on the channel it arrived on.
    const holds = message => message?.action === 'domEvent' && message?.eventName === 'resize';

    Worker.prototype.postMessage = function(message, transfer) {
        if (holds(message)) {
            globalThis.__neoHeldToolbarResizes.push({message, original: originalWorker, target: this});
            return
        }

        return originalWorker.call(this, message, transfer)
    };

    if (originalPort) {
        MessagePort.prototype.postMessage = function(message, transfer) {
            if (holds(message)) {
                globalThis.__neoHeldToolbarResizes.push({message, original: originalPort, target: this});
                return
            }

            return originalPort.call(this, message, transfer)
        }
    }
});

/** Delivers everything {@link #holdToolbarResize} held, in order, and hands the transports back. */
const releaseToolbarResize = page => page.evaluate(() => {
    const held = globalThis.__neoHeldToolbarResizes ?? [];

    // Restore the transports first: the held messages then drain through the untouched originals.
    if (globalThis.__neoOriginalWorkerPost) Worker.prototype.postMessage = globalThis.__neoOriginalWorkerPost;
    if (globalThis.__neoOriginalPortPost) MessagePort.prototype.postMessage = globalThis.__neoOriginalPortPost;

    for (const {message, original, target} of held) {
        original.call(target, message)
    }

    globalThis.__neoHeldToolbarResizes = [];

    return held.length
});

/** Visible header ids, and how far the last one runs past the first action or toolbar trailing edge (0 = clear). */
const readStrip = (page, toolbarId) => page.evaluate(id => {
    const toolbar = document.getElementById(id),
          visible = [...toolbar.querySelectorAll('.neo-tab-header-button')]
              .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'),
          action   = [...toolbar.querySelectorAll('.neo-toolbar-action')].find(el => el.getBoundingClientRect().width > 0),
          right    = toolbar.getBoundingClientRect().right,
          boundary = action ? Math.min(action.getBoundingClientRect().left, right) : right,
          end      = visible.length ? Math.max(...visible.map(el => el.getBoundingClientRect().right)) : 0;

    return {ids: visible.map(el => el.id).sort(), overlap: visible.length ? Math.max(0, Math.round(end - boundary)) : 0}
}, toolbarId);

/**
 * The strip once the page shows exactly the headers a split left visible. The App Worker decides a split
 * before its DOM update reaches the page, so an idle plugin alone can still be read against the unsplit strip.
 */
const paintedStrip = async (page, toolbarId, buttonIds, hidden) => {
    const shown = buttonIds.filter(id => !hidden.includes(id)).sort();
    let strip;

    await expect.poll(async () => (strip = await readStrip(page, toolbarId)).ids,
        {message: 'the page shows the settled split', timeout: 10000}).toEqual(shown);

    return strip
};

/**
 * Asserts the settled partition is the one the CURRENT pane width computes: the applied split's provenance
 * meets the pane's width, the page shows that split, forcing `project(false)` changes no hidden id, and the
 * visible headers stop short of the action cluster.
 */
const expectSettledPartition = async ({app, buttonIds, page, pluginId, toolbarId, phase}) => {
    await splitForCurrentWidth(app, page, pluginId, toolbarId);

    const hidden = await settledHiddenIds(app, pluginId, buttonIds),
          strip  = await paintedStrip(page, toolbarId, buttonIds, hidden);

    await app.callMethod(pluginId, 'project', [false]);

    expect(await settledHiddenIds(app, pluginId, buttonIds), `after ${phase} settles, a fresh projection hides the same tabs`).toEqual(hidden);
    expect((await readStrip(page, toolbarId)).ids, `after ${phase}, the visible headers stay the same`).toEqual(strip.ids);
    expect(strip.overlap, `after ${phase}, no visible header runs under the action cluster`).toBe(0);

    return strip
};

test.describe('Workstation maximized tab overflow (Neural Link)', () => {
    test.setTimeout(120000);
    test.use({viewport: {width: 1440, height: 900}});

    test('maximize and restore leave the overflow partitioned for the settled pane', async ({page, neuralLink}) => {
        const {app, workspaceId}    = await boot(page, neuralLink),
              chrome                = await tabChrome(app, workspaceId),
              buttonIds             = Object.values(chrome.buttons),
              {pluginId, toolbarId} = await overflowOf(app, page, chrome.containerId),
              maximizePluginId      = (await app.callMethod(workspaceId, 'getPlugin', ['dock-maximize']))?.id,
              activeItemId          = (await app.getComponent(workspaceId, ['dockModel'])).dockModel.nodes[NODE].activeItemId;

        expect(maximizePluginId, 'the workspace installed its maximize plugin').toBeTruthy();

        const before = await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'boot'});
        expect(before.ids.length, 'the default pane is narrow enough to overflow').toBeLessThan(buttonIds.length);

        // Focus reveals the focus-gated header actions, maximize among them.
        await page.locator(`#${chrome.buttons[activeItemId]}`).click();
        const action = await app.callMethod(chrome.containerId, 'getAction', ['maximize']);
        await expect(page.locator(`#${action.id}`), 'maximize is reachable after focus').toBeVisible({timeout: 10000});

        await page.locator(`#${action.id}`).click();
        await expect.poll(async () => (await app.getComponent(maximizePluginId, ['maximizedNodeId'])).maximizedNodeId,
            {message: 'the pane is maximized', timeout: 10000}).toBe(NODE);
        // The class lands with the FLIP's invert, so the play can only be awaited after it.
        await expect(page.locator(`#${chrome.containerId}`)).toHaveClass(/neo-dock-maximized/);
        await flipSettled(page, chrome.containerId);

        const maximized = await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'maximize'});
        expect(maximized.ids.length, 'the maximized pane shows more headers than the default one').toBeGreaterThan(before.ids.length);

        await page.locator(`#${action.id}`).click();
        await expect.poll(async () => (await app.getComponent(maximizePluginId, ['maximizedNodeId'])).maximizedNodeId,
            {message: 'the pane is restored', timeout: 10000}).toBeNull();
        await expect(page.locator(`#${chrome.containerId}`)).not.toHaveClass(/neo-dock-maximized|neo-dock-maximize-restoring/, {timeout: 10000});
        await flipSettled(page, chrome.containerId);

        await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'restore'})
    })

    test('a late-delivered toolbar resize leaves no stale partition behind', async ({page, neuralLink}) => {
        const {app, workspaceId}    = await boot(page, neuralLink),
              chrome                = await tabChrome(app, workspaceId),
              buttonIds             = Object.values(chrome.buttons),
              {pluginId, toolbarId} = await overflowOf(app, page, chrome.containerId);

        const before      = await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'boot'}),
              widthBefore = await page.evaluate(id => document.getElementById(id)?.offsetWidth ?? 0, toolbarId);

        // The controlled regression the ticket asks for: hold the browser's delivery of THIS toolbar's
        // resize events, then grow the pane. The page takes its new layout box at once, while the
        // overflow plugin still computes for the old extent — keeping the old partition visible, as
        // the reported CI attempts caught it (a changed hidden set after a maximize there, the same
        // order here in its single-cause form).
        await holdToolbarResize(page);
        await page.setViewportSize({width: 2100, height: 900});

        // Wait for the pane to actually take a wider box, without asking the plugin anything.
        await expect.poll(async () => page.evaluate(id => document.getElementById(id)?.offsetWidth ?? 0, toolbarId),
            {message: 'the pane takes its new layout box', timeout: 10000}).toBeGreaterThan(widthBefore);

        const widthNow = await page.evaluate(id => document.getElementById(id)?.offsetWidth ?? 0, toolbarId);
        expect(widthNow, 'the pane has grown while the resize delivery is held').toBeGreaterThan(widthBefore);

        // The captured failing order: the plugin is idle with every width measured, the page paints a
        // consistent strip, and BOTH still describe the pre-resize partition. The first point where
        // expected and observed behavior differ is the applied split's provenance against the pane's
        // current width — the gap the old witness could not see.
        const stale = await settledHiddenIds(app, pluginId, buttonIds);

        expect((await readStrip(page, toolbarId)).ids, 'the held delivery keeps the boot partition painted').toEqual(before.ids);
        expect(buttonIds.length - stale.length, 'the held delivery keeps the boot split applied').toBe(before.ids.length);

        const {projectedOwnerSize} = await app.getComponent(pluginId, ['projectedOwnerSize']);

        expect(Math.abs(widthNow - projectedOwnerSize), 'the applied split keeps its pre-resize provenance while the pane has grown')
            .toBeGreaterThan(1);

        // Layout can change before the next ResizeObserver delivery. Other resizes share this queue.
        await expect.poll(() => page.evaluate(({id, width}) =>
            globalThis.__neoHeldToolbarResizes.some(({message: {data}}) =>
                data?.id === id && Math.abs(data.borderBoxSize?.inlineSize - width) <= 1
            ), {id: toolbarId, width: widthNow}
        ), {message: 'the wide toolbar resize is held', timeout: 10000}).toBe(true);

        // Handing the held resize back — no forced projection anywhere — must bring the partition of
        // the new width on its own: the hardened oracle waits for exactly that observable result.
        expect(await releaseToolbarResize(page), 'the held resize was captured').toBeGreaterThan(0);

        const widened = await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'resize'});
        expect(widened.ids.length, 'the widened pane shows more headers than the default one').toBeGreaterThan(before.ids.length)
    })

    test('a toolbar resize that is never delivered is rejected', async ({page, neuralLink}) => {
        const {app, workspaceId}    = await boot(page, neuralLink),
              chrome                = await tabChrome(app, workspaceId),
              buttonIds             = Object.values(chrome.buttons),
              {pluginId, toolbarId} = await overflowOf(app, page, chrome.containerId);

        await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'boot'});
        await holdToolbarResize(page);
        await page.setViewportSize({width: 2100, height: 900});

        // A permanently missing automatic update must still fail: the provenance gate can never meet
        // the grown pane, so the witness refuses the stale partition instead of blessing it.
        let rejection = null;

        try {
            await expectSettledPartition({app, buttonIds, page, pluginId, toolbarId, phase: 'resize'})
        } catch (error) {
            rejection = error
        }

        expect(rejection, 'the hardened oracle rejects the stale partition').toBeTruthy();
        expect(String(rejection?.message ?? rejection), 'the rejection names the provenance gate').toContain('current width')
    })
});
