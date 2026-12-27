import {test, expect} from '../../fixtures.mjs';
import Operations     from '../../../../src/dashboard/dock/model/Operations.mjs';
import Persistence    from '../../../../src/dashboard/dock/model/Persistence.mjs';

/**
 * @summary Whitebox E2E witness: two Workstation roots under one SharedWorker are two logical topology
 * Groups; a root and the vessel it pops out share one; reloading a root moves its own generation and
 * touches nothing else.
 *
 * Both roots boot the same app under the same name in the same App Worker — the case in which the app
 * name cannot identify a topology, and the case the manager exists for. Root A is the full Workstation.
 * Root B boots the same document in its pane-host mode (`?popout=<item>`) with no opener and no carrier:
 * the same app, the same SharedWorker, its own window, admitted as a root of its own — nothing reserved
 * a slot for it, so it is not a vessel of A. It carries no dock, and that is deliberate: two FULL roots
 * in one headless harness process crash the shared worker on `dev` as on this branch (measured on both
 * trees; real Chrome runs them side by side), so the falsifier's second root is the lightest boot that is
 * still a second Workstation window.
 *
 * Every window's identity is read where the engine keeps it: the `sessionStorage` carrier the worker
 * writes back on admission, and the manager's bindings, read through root A's live Workspace over the
 * Neural Link. The vessel is a REAL popup the pop-out action opens; its carrier was written by the opener
 * before the child navigated, so nothing about the owner is in its URL.
 *
 * The reload is the falsifier: the reloaded root presents the carrier it kept, rebinds its own slot at
 * the next generation, and root B, the popup's binding and the number of Groups are unchanged; the
 * superseded generation holds nothing.
 *
 * Run off-socket: env -u NEO_AGENTOS_RUNTIME_ROOT \
 *      npx playwright test workstation/WorkstationTopologyGroupsNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 *
 * Both cold-context worker-id binding and popup operations use the off-socket adapter.
 */
const
    ACTION     = '.neo-toolbar-action',
    CARRIER    = 'neo-topology-identity',
    FEED_TITLE = 'Live Event Stream', // the Feed pane's tab title in the Workstation's boot document
    HEADER     = '.neo-tab-header-toolbar',
    PANE_HOST  = '.workstation-popout-host',
    POP_OUT    = 'window-restore',
    TAB        = '.neo-tab-header-button',
    WORKSPACE  = 'Workstation.view.Workspace';

/** The identity a window carries across its own reloads, as the worker wrote it. */
const readCarrier = page => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) || 'null'), CARRIER);

/** A window's runtime generation, read where `Main.mjs` reads it. */
const readWindowId = page => page.evaluate(() => Neo.worker.Manager.windowId);

/** Boots the full Workstation in a page and waits for its dock to project. */
const bootRoot = async (page, search = '') => {
    await page.goto(`/apps/workstation/index.html${search}`);
    await page.waitForSelector('.workstation-dock-host',               {timeout: 60000});
    await page.waitForSelector('.neo-tab-header-button.neo-draggable', {timeout: 60000})
};

/** Boots the Workstation's pane-host mode with no opener: a second root of the same app, carrying no dock. */
const bootPaneHost = async page => {
    await page.goto('/apps/workstation/index.html?popout=alerts');
    await page.waitForSelector(PANE_HOST, {timeout: 60000});
    await page.waitForFunction(() => Boolean(window.Neo?.worker?.Manager?.windowId), null, {timeout: 60000})
};

/**
 * The live Workspace projected for one window, or `null`. Warm reload moves its retained owner to the
 * successor window, so the lookup is by current window, never "the first".
 */
const workspaceFor = async (app, windowId) => {
    const records = await app.findInstances({className: WORKSPACE}, ['id', 'windowId']);

    return (Array.isArray(records) ? records : [records]).filter(Boolean)
        .map(record => ({...(record.properties ?? record), id: record.id ?? record.properties?.id}))
        .find(workspace => workspace.windowId === windowId)?.id ?? null
};

/** The manager's own record, read through a live Workspace's reference to the worker-wide singleton. */
const managerOf = (app, workspaceId) => ({
    binding   : windowId => app.callMethod(workspaceId, 'transactionManager.findByWindow', [windowId]),
    groupCount: async () => (await app.getComponent(workspaceId, ['transactionManager.items.length']))['transactionManager.items.length']
});

/**
 * Clicks a pane's tab by its title, which is how a user gives that pane focus, and returns the tab
 * header toolbar that carries it — the surface the focus-gated action set renders into.
 */
const focusPane = async (page, title) => {
    const header = page.locator(HEADER).filter({has: page.locator(TAB, {hasText: title})}).first();

    await expect(header, `${title} must have a projected tab header`).toBeVisible({timeout: 30000});
    await header.locator(TAB, {hasText: title}).first().click();

    return header
};

/** @summary Reads the worker's semantic boot receipt without inspecting projection internals. */
const topologyState = (app, workspaceId) => app.callMethod(workspaceId, 'controller.getTopologyState');

/** @summary Resolves the exact App Worker, including remotes which return a reply envelope. */
const readWorkerId = async page => {
    let workerId;
    await expect.poll(async () => {
        const reply = await page.evaluate(async () => {
            const appWorker = window.Neo?.worker?.App;
            return appWorker?.getWorkerId ? await appWorker.getWorkerId() : null
        });
        workerId = typeof reply === 'string' ? reply : reply?.data;
        return typeof workerId === 'string' && workerId.length > 0
    }, {message: 'the exact App Worker remote is ready', timeout: 30000}).toBe(true);

    return workerId
};

/** @summary Creates a page with its prior session carrier, leaving popup reservation carriers untouched. */
const carriedPage = async (context, carrier) => {
    const page = await context.newPage();

    await page.addInitScript(({key, identity}) => {
        if (location.protocol === 'http:' || location.protocol === 'https:') {
            if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify(identity))
        }
    }, {key: CARRIER, identity: carrier});
    return page
};

/**
 * @summary Saves two finite topologies through the live library's real IndexedDB adapter.
 * @description A retains the original composition; B moves the selected real pane records to keyed details.
 * B is explicitly active although A was inserted first. No live document is hand-constructed.
 */
const savedColdFixture = async (page, context, neuralLink, itemIds = ['feed']) => {
    await bootRoot(page);
    const app         = await neuralLink.connectToApp('Workstation'),
          workspaceId = await workspaceFor(app, await readWindowId(page)),
          carrier     = await readCarrier(page),
          document    = (await app.getComponent(workspaceId, ['dockModel'])).dockModel,
          empty       = {
              schema: 'neo.dock.zone.v1', root: 'details-root', items: {},
              nodes : {
                  'details-root': {type: 'edge-zone', zones: {center: {nodeId: 'details-tabs'}}},
                  'details-tabs': {type: 'tabs', items: [], activeItemId: null}
              }
          },
          moved = itemIds.reduce((previous, itemId) => {
              const next = Operations.transferItem(previous.sourceDocument, previous.targetDocument, {
                  itemId, sourceWorkspaceId: 'workstation-main', targetWorkspaceId: 'details',
                  target: {operation: 'addTab', tabsNodeId: 'details-tabs'}
              });
              expect(next.errors).toEqual([]);
              return next
          }, {sourceDocument: document, targetDocument: empty});

    moved.targetDocument = Operations.setActiveItem(moved.targetDocument, {
        tabsNodeId: 'details-tabs', itemId: itemIds[0]
    }).document;

    expect(moved.errors).toEqual([]);
    const a = Persistence.captureTopologyPerspective({'workstation-main': document}, {layoutId: 'layout-a'}),
          b = Persistence.captureTopologyPerspective({'workstation-main': moved.sourceDocument, details: moved.targetDocument}, {
              layoutId      : 'layout-b',
              placementHints: {details: {dx: 240, dy: 80, fallbackTarget: {workspaceKey: 'workstation-main', nodeId: 'root'}}}
          });
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    const saved = Persistence.createTopologyCollection([a.topology, b.topology], {activeLayoutId: 'layout-b'});
    expect(saved.errors).toEqual([]);

    // Wait for ViewportController's boot-time saveTopology() to settle before adopting the cold fixture.
    await expect.poll(async () => {
        const state = await app.getComponent(workspaceId, ['topologyLibrary.collection', 'topologyLibrary.dirty']);
        return state['topologyLibrary.collection']?.activeLayoutId === 'default' && state['topologyLibrary.dirty'] === false
    }, {message: 'boot-time topology persistence must settle before adopting the cold fixture', timeout: 15000}).toBe(true);

    expect(await app.callMethod(workspaceId, 'topologyLibrary.adoptCollection', [saved.collection])).toMatchObject({adopted: true, errors: []});
    expect(await app.callMethod(workspaceId, 'topologyLibrary.persist')).toMatchObject({persisted: true, current: true, errors: []});
    await expect.poll(async () => {
        const stored = await app.callMethod(workspaceId, 'topologyLibrary.persistenceAdapter.read');
        return stored?.activeLayoutId === 'layout-b' && Object.hasOwn(stored?.topologies?.['layout-b']?.workspaces || {}, 'details')
    }, {message: 'the persisted cold fixture must contain layout-b and its details workspace', timeout: 15000}).toBe(true);

    const popupCarrier = await app.callMethod(workspaceId, 'transactionManager.reserve', [{groupId: carrier.groupId, workspaceKey: 'details'}]);
    return {
        carrier, popupCarrier, sessionId: app.sessionId,
        storageState: await context.storageState({indexedDB: true}),
        records     : {a: a.topology, b: b.topology}
    }
};

/** @summary Boots a carried root and identity-binds NL after the original fixture page was closed. */
const coldRoot = async (context, neuralLink, carrier, search = '') => {
    const page = await carriedPage(context, carrier);
    await bootRoot(page, search);
    const app      = await neuralLink.connectToApp(await readWorkerId(page)),
          windowId = await readWindowId(page);
    await expect.poll(() => workspaceFor(app, windowId), {timeout: 15000}).toBeTruthy();
    return {page, app, workspaceId: await workspaceFor(app, windowId)}
};

/** @summary Verifies semantic cold materialization and the atomic writer's empty-history baseline. */
const expectColdTopology = async (root, record) => {
    const state      = await topologyState(root.app, root.workspaceId),
          collection = (await root.app.getComponent(root.workspaceId, ['topologyLibrary.collection']))['topologyLibrary.collection'];
    expect(state.workspaceKeys.slice().sort()).toEqual(Object.keys(record.workspaces).sort());
    expect(state.snapshot?.participants, 'cold truth includes the auxiliary placement participant and the declared perspective identity').toEqual({
        ...record.workspaces, placementHints: record.placementHints, '$perspective:workstation-main': {name: 'shipped'}
    });
    expect(await root.app.callMethod(root.workspaceId, 'getPlacementHints')).toEqual(record.placementHints);
    expect(state.historyCount).toBe(0);
    expect(state.historyCursor).toBe(-1);
    expect(collection.activeLayoutId).toBe(record.layoutId);
    expect(Object.keys(collection.topologies).sort()).toEqual(['layout-a', 'layout-b']);
    expect(await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces')).toEqual(record.workspaces);
    return state
};

/**
 * @summary Selects two native popup positions that fit the display and avoid every live target.
 * @param {Object} origin Observed native popup bounds.
 * @param {Object} screen Observed available display bounds.
 * @param {Object[]} targets Live target window inner rectangles.
 * @returns {Object|null} Initial placement and a distinct free move, or no available space.
 */
const freePopupPlacement = (origin, screen, targets) => {
    const overlaps = (bounds, target) => bounds.left < target.x + target.width + 16 &&
          bounds.left + bounds.width + 16 > target.x && bounds.top < target.y + target.height + 16 &&
          bounds.top + bounds.height + 16 > target.y,
          fits = bounds => bounds.left >= screen.left && bounds.top >= screen.top &&
              bounds.left + bounds.width + 20 <= screen.left + screen.width &&
              bounds.top + bounds.height + 20 <= screen.top + screen.height,
          corners = [
              [screen.left + 24, screen.top + 24],
              [screen.left + screen.width - origin.width - 48, screen.top + 24],
              [screen.left + 24, screen.top + screen.height - origin.height - 48],
              [screen.left + screen.width - origin.width - 48, screen.top + screen.height - origin.height - 48]
          ];

    for (const [left, top] of corners) {
        const initial = {left, top, width: origin.width, height: origin.height},
              moved   = {...initial, left: left + 20, top: top + 20};
        if ((left !== origin.left || top !== origin.top) && [initial, moved].every(bounds =>
            fits(bounds) && targets.every(target => !overlaps(bounds, target)))) {
            return {initial, moved}
        }
    }
    return null
};

test.describe('Workstation topology Groups — two roots under one SharedWorker (Neural Link)', () => {
    test.setTimeout(180000);
    test.use({viewport: {width: 1600, height: 900}});

    test('two native popups leave exactly three toolbar controls at the original height', async ({page, context, neuralLink}) => {
        await bootRoot(page);
        const app         = await neuralLink.connectToApp('Workstation'),
              workspaceId = await workspaceFor(app, await readWindowId(page)),
              controlsRow = page.locator('.workstation-controls'),
              toolbar     = controlsRow.locator('.workstation-topologybar'),
              buttons     = toolbar.getByRole('button'),
              labels      = toolbar.locator('.neo-button-text'),
              height      = (await controlsRow.boundingBox()).height,
              popups      = [];

        await expect(labels).toHaveText(['Reset to default', 'Undo', 'Redo']);
        await page.screenshot({path: test.info().outputPath('toolbar-before-popups.png'), fullPage: true});

        try {
            for (const title of ['Metrics', 'Commits']) {
                const header  = await focusPane(page, title),
                      opening = context.waitForEvent('page');
                await header.locator('.neo-button:has([class*="fa-window-restore"])').click();
                const popup = await opening;
                popups.push(popup);
                await expect(popup.locator(TAB, {hasText: title})).toBeVisible({timeout: 60000});
                await expect(buttons).toHaveCount(3);
                await expect(labels).toHaveText(['Reset to default', 'Undo', 'Redo']);
                await expect.poll(async () => (await controlsRow.boundingBox()).height).toBe(height)
            }

            const state = await topologyState(app, workspaceId);
            expect(Object.values(state.workspaceHosts).filter(host => host.windowId)).toHaveLength(2);
            await expect(toolbar.getByRole('button', {name: /^Undo/}).locator('.neo-button-badge'))
                .toHaveText(String(state.historyCursor + 1));
            await page.screenshot({path: test.info().outputPath('toolbar-two-popups.png'), fullPage: true});
            for (const [index, popup] of popups.entries()) {
                await popup.screenshot({path: test.info().outputPath(`popup-${index + 1}.png`), fullPage: true})
            }
            await page.getByRole('button', {name: 'Light mode', exact: true}).click();
            await expect(page.getByRole('button', {name: 'Dark mode', exact: true})).toBeVisible();
            await page.evaluate(() => Promise.all(document.getAnimations()
                .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
                .map(animation => animation.finished.catch(() => {}))));
            await expect.poll(async () => (await controlsRow.boundingBox()).height).toBe(height);
            await page.screenshot({path: test.info().outputPath('toolbar-two-popups-light.png'), fullPage: true})
        } finally {
            await Promise.all(popups.map(popup => popup.close()))
        }
    });


    test('topology restore presents the captured active pane in the real sibling window', async ({page, context, baseURL, neuralLink}) => {
        const seed = await savedColdFixture(page, context, neuralLink, ['feed', 'alerts']);
        await context.close();
        const coldContext = await neuralLink.newContext({baseURL, storageState: seed.storageState, viewport: {width: 1600, height: 900}});

        try {
            const root         = await coldRoot(coldContext, neuralLink, seed.carrier);
            const popupPromise = coldContext.waitForEvent('page', {timeout: 45000});
            expect(await root.app.callMethod(root.workspaceId, 'controller.openTopologyWorkspace', ['details'])).toMatchObject({opened: true, errors: []});
            const popup = await popupPromise;
            await expect(popup.locator(TAB, {hasText: FEED_TITLE})).toBeVisible({timeout: 60000});
            const feedId   = await root.app.callMethod(root.workspaceId, 'getPaneIdentity', ['feed']);
            const alertsId = await root.app.callMethod(root.workspaceId, 'getPaneIdentity', ['alerts']);
            await expect(popup.locator(`[id="${feedId}"]`)).toBeVisible();

            expect(await root.app.callMethod(root.workspaceId, 'dockService.capturePerspective', [{
                captureScope: 'topology', componentId: root.workspaceId, layoutId: 'sibling-capture', title: 'Sibling capture'
            }])).toMatchObject({captured: true, stored: true, errors: []});
            // Capture selects its new record; resume the working layout before its automatic saves.
            expect(await root.app.callMethod(root.workspaceId, 'saveTopology', ['layout-b']))
                .toMatchObject({persisted: true, current: true, errors: []});

            await popup.locator(TAB, {hasText: 'Priority Alert Observatory'}).click();
            await expect(popup.locator(`[id="${alertsId}"]`)).toBeVisible();
            await expect(popup.locator(`[id="${feedId}"]`)).toBeHidden();
            await expect.poll(async () => (await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces')).details.nodes['details-tabs'].activeItemId).toBe('alerts');
            expect((await root.app.getComponent(root.workspaceId, ['topologyCollection'])).topologyCollection.topologies['sibling-capture'].workspaces.details)
                .toEqual(seed.records.b.workspaces.details);

            const restored = await root.app.callMethod(root.workspaceId, 'dockService.restorePerspective', [{
                componentId: root.workspaceId, name: 'sibling-capture'
            }]);
            expect(restored).toMatchObject({switched: true, errors: []});
            expect((await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces')).details).toEqual(seed.records.b.workspaces.details);
            await expect(popup.locator(`[id="${feedId}"]`), 'the saved pane must be visible in the sibling, not only restored in its document').toBeVisible({timeout: 10000});
            await expect(popup.locator(`[id="${alertsId}"]`)).toBeHidden();
            expect(await root.app.callMethod(root.workspaceId, 'getPaneIdentity', ['feed'])).toBe(feedId)
        } finally {
            await coldContext.close()
        }
    });

    // The re-opened window holds no tear-out record; its Group binding is the identity that closes it.
    test('a sibling window re-opened for its workspace closes once its stack returns home', async ({page, context, baseURL, neuralLink}) => {
        const seed = await savedColdFixture(page, context, neuralLink, ['feed', 'alerts']);
        await context.close();
        const coldContext = await neuralLink.newContext({baseURL, storageState: seed.storageState, viewport: {width: 1600, height: 900}});

        try {
            const root         = await coldRoot(coldContext, neuralLink, seed.carrier);
            const popupPromise = coldContext.waitForEvent('page', {timeout: 45000});
            expect(await root.app.callMethod(root.workspaceId, 'controller.openTopologyWorkspace', ['details'])).toMatchObject({opened: true, errors: []});
            const popup = await popupPromise;
            await expect(popup.locator(TAB, {hasText: FEED_TITLE})).toBeVisible({timeout: 60000});

            const workspaces = await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces'),
                  target     = Object.entries(workspaces['workstation-main'].nodes).find(([, node]) => node.type === 'tabs')[0];

            expect(await root.app.callMethod(root.workspaceId, 'commitCrossWindowTransfer', [{
                sourceWorkspaceId: 'details', targetWorkspaceId: 'workstation-main',
                descriptor       : {
                    operation        : 'transferNode', nodeId: 'details-tabs', sourceWorkspaceId: 'details',
                    targetWorkspaceId: 'workstation-main', target: {targetNodeId: target, placement: {kind: 'tab-into'}}
                }
            }]), 'the whole stack transfers home').toBe(true);
            await expect.poll(() => popup.isClosed(), {message: 'the emptied re-opened window must close', timeout: 15000}).toBe(true);

            const after = await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces');
            expect(after.details.items).toEqual({});
            expect(after['workstation-main'].nodes[target].items).toEqual(expect.arrayContaining(['feed', 'alerts']))
        } finally {
            await coldContext.close()
        }
    });

    test('a canceled beforeunload leaves the same Workspace connected to the same Group', async ({page, context, neuralLink}) => {
        await bootRoot(page);
        await bootPaneHost(await context.newPage());

        const app       = await neuralLink.connectToApp('Workstation'),
              windowId  = await readWindowId(page),
              workspace = await workspaceFor(app, windowId),
              manager   = managerOf(app, workspace),
              binding   = await manager.binding(windowId),
              workerId  = await readWorkerId(page);

        expect(binding).toMatchObject({generation: 1, workspaceKey: 'main'});

        // Drive the event order directly. Native confirmation dialogs can be suppressed by headless Chrome.
        const canceled = await page.evaluate(() => {
            window.addEventListener('beforeunload', event => event.preventDefault(), {once: true});
            return !window.dispatchEvent(new Event('beforeunload', {cancelable: true}))
        });

        expect(canceled).toBe(true);
        expect(await readWindowId(page)).toBe(windowId);
        expect(await manager.binding(windowId)).toEqual(binding);
        expect(await workspaceFor(app, windowId)).toBe(workspace);
        expect(await readWorkerId(page)).toBe(workerId)
    });

    test('warm F5 preserves the Workspace and its live panes while the Group rebinds', async ({page, context, neuralLink}) => {
        const keeper = await context.newPage();

        await bootRoot(page);
        await bootPaneHost(keeper);

        const app      = await neuralLink.connectToApp('Workstation'),
              windowId = await readWindowId(page),
              carrier  = await readCarrier(page),
              before   = await workspaceFor(app, windowId);

        expect(before, 'the first root has a live Workspace').toBeTruthy();

        const initial = (await app.getComponent(before, ['dockModel'])).dockModel,
              first   = structuredClone(initial), second = structuredClone(initial);
        first.items.feed.title = 'Retained history first';
        second.items.feed.title = 'Retained history second';
        expect(await app.callMethod(before, 'transactionManager.setHistoryDepth', [{groupId: carrier.groupId, depth: 5}])).toBe(true);
        for (const candidate of [first, second]) {
            await app.callMethod(before, 'workspaceSet.write', [{'workstation-main': candidate}, {
                cause: 'warm-reload-witness', provenance: {source: 'test'}, descriptor: {operation: 'applyDocument'}
            }])
        }
        await app.callMethod(before, 'transactionManager.undo', [{groupId: carrier.groupId}]);

        const paneId     = await app.callMethod(before, 'getPaneIdentity', ['feed']),
              pane       = await app.getComponent(paneId, ['cls']),
              document   = (await app.getComponent(before, ['dockModel'])).dockModel,
              groupState = await topologyState(app, before);
        expect(groupState.historyCount).toBe(2);
        expect(groupState.historyCursor, 'one retained row is undone, so redo remains available').toBe(0);
        expect(groupState.snapshot.participants['workstation-main']).toEqual(first);
        expect(document).toEqual(first);

        // Instance state distinguishes reuse from recreating a component under the same id.
        await app.setProperties(paneId, {cls: [...(pane.cls ?? []), 'reload-retained-witness']});
        await expect(page.locator('.reload-retained-witness')).toBeVisible();

        // A projection that straddles the reload addresses parents the new document does not have yet
        const droppedDeltas = [];
        page.on('console', message => message.type() === 'error' && /Parent not found/.test(message.text()) && droppedDeltas.push(message.text()));

        await page.reload();
        await page.waitForSelector('.workstation-dock-host', {timeout: 60000});

        const nextWindowId = await readWindowId(page);

        expect(nextWindowId).not.toBe(windowId);
        expect(await readCarrier(page), 'the Group carrier is the unchanged positive control').toEqual(carrier);
        await expect.poll(() => workspaceFor(app, nextWindowId), {timeout: 15000}).toBeTruthy();

        const after = await workspaceFor(app, nextWindowId);

        expect(after, 'warm reload reuses the worker-owned Workspace').toBe(before);
        expect(await app.callMethod(after, 'getPaneIdentity', ['feed']), 'the live pane is not recreated').toBe(paneId);
        expect((await app.getComponent(paneId, ['cls'])).cls).toContain('reload-retained-witness');
        expect((await app.getComponent(after, ['dockModel'])).dockModel).toEqual(document);
        expect(await topologyState(app, after), 'warm rebind changes neither library version nor Group history/snapshot').toEqual(groupState);
        expect(droppedDeltas, 'the reloaded page applies every delta it receives').toEqual([]);
        await expect(page.locator('.reload-retained-witness')).toBeVisible();

        await app.callMethod(after, 'transactionManager.redo', [{groupId: carrier.groupId}]);
        expect((await app.getComponent(after, ['dockModel'])).dockModel).toEqual(second);
        expect((await topologyState(app, after)).historyCursor).toBe(1);
        expect(await app.callMethod(after, 'getPaneIdentity', ['feed'])).toBe(paneId);

        await keeper.close()
    });

    test('cold active selection retains the compact toolbar and programmatic window recovery across refusal, F5 and persistence', async ({page, context, baseURL, neuralLink}) => {
        test.setTimeout(300000);
        const seed = await savedColdFixture(page, context, neuralLink), contexts = [];
        await context.close();

        try {
            const coldContext = await neuralLink.newContext({baseURL, storageState: seed.storageState, viewport: {width: 1600, height: 900}});
            contexts.push(coldContext);
            const root = await coldRoot(coldContext, neuralLink, seed.carrier);
            expect(root.app.sessionId, 'cold restore has a new App Worker').not.toBe(seed.sessionId);
            const hydrated = await expectColdTopology(root, seed.records.b);
            expect(coldContext.pages(), 'semantic hydrate opens no popup').toHaveLength(1);
            expect(hydrated.workspaceHosts.details.hostId).toEqual(expect.any(String));
            expect(hydrated.workspaceHosts.details.windowId).toBeNull();
            expect(hydrated.workspaceHosts.details.disconnected).toBe(true);

            await root.page.setViewportSize({width: 800, height: 900});
            const topologyToolbar = root.page.locator('.workstation-topologybar'),
                  controls        = topologyToolbar.getByRole('button'),
                  dock            = root.page.locator('.workstation-dock-host');
            await expect(controls).toHaveText(['Reset to default', 'Undo', 'Redo']);
            await expect.poll(async () => (await topologyToolbar.boundingBox())?.height, {
                message: 'the topology toolbar stays compact at 800px'
            }).toBeLessThanOrEqual(48);
            await expect.poll(async () => (await dock.boundingBox())?.height, {
                message: 'the dock retains at least 600px of usable height in a 900px viewport'
            }).toBeGreaterThanOrEqual(600);
            await root.page.screenshot({path: test.info().outputPath('cold-topology.png'), fullPage: true});
            await root.page.setViewportSize({width: 1600, height: 900});

            await root.page.evaluate(() => {
                window.__topologyPopupControl = {calls: 0, open: window.open};
                window.open = () => { window.__topologyPopupControl.calls++; return null }
            });
            expect(await root.app.callMethod(root.workspaceId, 'controller.openTopologyWorkspace', ['details'])).toMatchObject({opened: false});
            await root.page.waitForFunction(() => window.__topologyPopupControl.calls === 1);
            expect(coldContext.pages()).toHaveLength(1);
            expect(await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces'), 'native refusal keeps both keyed documents').toEqual(seed.records.b.workspaces);

            const paneId = await root.app.callMethod(root.workspaceId, 'getPaneIdentity', ['feed']);
            await root.page.evaluate(() => { window.open = window.__topologyPopupControl.open });

            const popupPromise = coldContext.waitForEvent('page', {timeout: 45000});
            expect(await root.app.callMethod(root.workspaceId, 'controller.openTopologyWorkspace', ['details'])).toMatchObject({opened: true, errors: []});
            const popup = await popupPromise;
            await expect(popup.locator(`[id="${paneId}"]`)).toBeVisible({timeout: 60000});
            const beforePopup = await topologyState(root.app, root.workspaceId), popupCarrier = await readCarrier(popup);
            expect(beforePopup.workspaceHosts.details.hostId).toBe(hydrated.workspaceHosts.details.hostId);
            expect(beforePopup.snapshot).toEqual(hydrated.snapshot);

            await popup.reload();
            await expect(popup.locator(`[id="${paneId}"]`)).toBeVisible({timeout: 60000});
            const afterPopup = await topologyState(root.app, root.workspaceId);
            expect(await readCarrier(popup)).toEqual(popupCarrier);
            expect(await root.app.callMethod(root.workspaceId, 'getPaneIdentity', ['feed'])).toBe(paneId);
            expect(afterPopup.workspaceHosts.details.hostId).toBe(beforePopup.workspaceHosts.details.hostId);
            expect(afterPopup.workspaceHosts.details.windowId).not.toBe(beforePopup.workspaceHosts.details.windowId);
            expect(afterPopup.libraryVersion).toBe(beforePopup.libraryVersion);
            expect(afterPopup.snapshot).toEqual(beforePopup.snapshot);
            expect(afterPopup.historyCount).toBe(beforePopup.historyCount);
            expect(afterPopup.historyCursor).toBe(beforePopup.historyCursor);

            const mainRect    = await root.page.evaluate(() => ({x: screenX, y: screenY, width: outerWidth})),
                  popupCdp    = await coldContext.newCDPSession(popup),
                  popupWindow = await popupCdp.send('Browser.getWindowForTarget'),
                  movedLeft   = mainRect.x + mainRect.width + 60;
            await popupCdp.send('Browser.setWindowBounds', {
                windowId: popupWindow.windowId, bounds: {left: movedLeft, top: mainRect.y + 60}
            });
            await popupCdp.detach();
            await expect.poll(async () => (await root.app.callMethod(root.workspaceId, 'getPlacementHints')).details.dx).toBe(movedLeft - mainRect.x).catch(async error => {
                const native    = await popup.evaluate(() => ({x: screenX, y: screenY, observed: Neo.main.addon.WindowPosition.observeMovement})),
                      placement = await root.app.getComponent(root.workspaceId, ['dockPlacement.receipts']);
                throw new Error(`${error.message}; native=${JSON.stringify(native)}; placement=${JSON.stringify(placement)}`)
            });
            const observedHints = await root.app.callMethod(root.workspaceId, 'getPlacementHints');
            expect(observedHints).not.toEqual(seed.records.b.placementHints);

            expect(await root.app.executeDockOperation(root.workspaceId, {operation: 'setActiveItem', tabsNodeId: 'heavy-tabs', itemId: 'activity'})).toMatchObject({applied: true, errors: []});
            const changed = await root.app.callMethod(root.workspaceId, 'getDockTopologyWorkspaces');
            expect(changed['workstation-main'].nodes['heavy-tabs'].activeItemId).toBe('activity');
            // The committed change persists automatically; no manual Save action is needed.
            await expect.poll(async () => (await root.app.callMethod(root.workspaceId, 'topologyLibrary.persistenceAdapter.read')).topologies['layout-b'].workspaces, {timeout: 15000}).toEqual(changed);
            expect((await root.app.callMethod(root.workspaceId, 'topologyLibrary.persistenceAdapter.read')).topologies['layout-b'].placementHints).toEqual(observedHints);
            const savedAgain = await coldContext.storageState({indexedDB: true}), carrierAgain = await readCarrier(root.page);

            const beforeRootReload = await topologyState(root.app, root.workspaceId);
            await root.page.reload();
            await root.page.waitForSelector('.workstation-dock-host', {timeout: 60000});
            expect(await workspaceFor(root.app, await readWindowId(root.page))).toBe(root.workspaceId);
            expect(await topologyState(root.app, root.workspaceId), 'root F5 preserves truth after losing its opener registry').toEqual(beforeRootReload);

            const keeper = await coldContext.newPage();
            await bootPaneHost(keeper);
            const keeperCarrier  = await readCarrier(keeper), keeperWindowId = await readWindowId(keeper),
                  managerId      = (await root.app.getComponent(root.workspaceId, ['transactionManager.id']))['transactionManager.id'],
                  carriersAtExit = {};
            expect(keeperCarrier.groupId).not.toBe(carrierAgain.groupId);
            for (const [label, target] of [['root', root.page], ['popup', popup]]) {
                const marker = `topology-carrier-at-exit:${label}:`;
                target.on('console', message => {
                    if (message.text().startsWith(marker)) carriersAtExit[label] = JSON.parse(message.text().slice(marker.length))
                });
                await target.evaluate(({key, marker}) => {
                    window.addEventListener('beforeunload', () => console.log(marker + String(sessionStorage.getItem(key))), {once: true})
                }, {key: CARRIER, marker})
            }
            await root.app.callMethod(root.workspaceId, 'controller.closeTopology');
            await expect.poll(() => popup.isClosed(), {message: 'close-all reaches the retained popup through its own realm', timeout: 15000}).toBe(true);
            await expect.poll(() => root.page.isClosed() || root.page.url() === 'about:blank', {message: 'close-all ends the root document', timeout: 15000}).toBe(true);
            expect(carriersAtExit, 'every Group carrier cleared before its document left').toEqual({root: null, popup: null});
            await expect.poll(async () => (await root.app.getComponent(managerId, ['items.length']))['items.length'], {
                message: 'durable retirement after the reconnect lease leaves only the independent keeper Group', timeout: 45000
            }).toBe(1);
            expect(await root.app.findInstances({className: WORKSPACE}, ['id']), 'the retired Group disposes its retained Workspace').toEqual([]);
            expect(await readCarrier(keeper)).toEqual(keeperCarrier);
            expect(await root.app.callMethod(managerId, 'findByWindow', [keeperWindowId])).toMatchObject({groupId: keeperCarrier.groupId});
            await coldContext.close();

            const secondContext = await neuralLink.newContext({baseURL, storageState: savedAgain, viewport: {width: 1600, height: 900}});
            contexts.push(secondContext);
            const second = await coldRoot(secondContext, neuralLink, carrierAgain);
            expect(second.app.sessionId).not.toBe(root.app.sessionId);
            await expectColdTopology(second, {...seed.records.b, workspaces: changed, placementHints: observedHints});
            expect(secondContext.pages()).toHaveLength(1);

            // A cold boot restores composition, NOT history: the hydrate writes with a preserving
            // cursor and appends nothing. A boot that replayed its saved transactions would let undo
            // walk backwards out of the restored layout into states this session never showed.
            // Read twice from independent ends — the controller's projected state and the Group
            // itself — so neither reading alone carries the claim.
            const secondManagerId = (await second.app.getComponent(second.workspaceId, ['transactionManager.id']))['transactionManager.id'],
                  secondGroupId   = (await second.app.getComponent(second.workspaceId, ['topologyGroupId'])).topologyGroupId,
                  coldState       = await second.app.callMethod(second.workspaceId, 'controller.getTopologyState');

            expect(coldState.historyCount, 'the cold hydrate preserved the cursor instead of appending').toBe(0);
            expect(coldState.historyCursor).toBe(-1);
            expect((await second.app.callMethod(secondManagerId, 'get', [secondGroupId]))?.history?.count ?? 0,
                'and the Group itself agrees, read straight off the manager').toBe(0)
        } finally {
            await Promise.allSettled(contexts.map(current => current.close()))
        }
    });

    test('a stale popup arriving first cannot choose a cold topology and the root can explicitly select the other saved layout', async ({page, context, baseURL, neuralLink}) => {
        test.setTimeout(240000);
        const seed = await savedColdFixture(page, context, neuralLink);
        await context.close();
        const coldContext = await neuralLink.newContext({baseURL, storageState: seed.storageState, viewport: {width: 1600, height: 900}});

        try {
            const stale = await carriedPage(coldContext, seed.popupCarrier);
            await stale.goto('/apps/workstation/index.html?workspace=details');
            await stale.waitForFunction(() => Boolean(window.Neo?.worker?.Manager?.windowId), null, {timeout: 60000});
            const popupApp = await neuralLink.connectToApp(await readWorkerId(stale));
            expect(popupApp.sessionId).not.toBe(seed.sessionId);
            expect(await popupApp.findInstances({className: WORKSPACE}, ['id']), 'a stale popup does not hydrate a root').toEqual([]);
            expect(await popupApp.findInstances({className: 'Neo.dashboard.dock.persistence.TopologyLibrary'}, ['id']), 'a stale popup never reads saved topology storage').toEqual([]);

            const root = await coldRoot(coldContext, neuralLink, seed.carrier, '?layout=layout-a');
            expect(root.app.sessionId, 'popup-first and root use the same fresh worker').toBe(popupApp.sessionId);
            expect(await readCarrier(root.page)).toEqual(seed.carrier);
            await expectColdTopology(root, seed.records.a);
            expect(coldContext.pages(), 'no replacement popup was opened').toHaveLength(2)
        } finally {
            await coldContext.close()
        }
    });

    test('A and its pop-out share one Group, B shares only the app name, and reloading A moves one generation and touches nothing else', async ({page, context, neuralLink}) => {
        const pageA = page,
              pageB = await context.newPage();

        await bootRoot(pageA);
        await bootPaneHost(pageB);

        const app = await neuralLink.connectToApp('Workstation'),
              aId = await readWindowId(pageA),
              bId = await readWindowId(pageB);

        expect(aId, 'root A knows its own window id').toBeTruthy();
        expect(bId, 'root B is its own window').not.toBe(aId);

        // Admission writes the minted identity back into each root's carrier.
        await expect.poll(async () => (await readCarrier(pageA))?.groupId, {message: 'root A carries a Group', timeout: 15000}).toBeTruthy();
        await expect.poll(async () => (await readCarrier(pageB))?.groupId, {message: 'root B carries a Group', timeout: 15000}).toBeTruthy();

        const carrierA = await readCarrier(pageA),
              carrierB = await readCarrier(pageB);

        expect(carrierA).toEqual({generationToken: expect.any(String), groupId: expect.any(String), workspaceKey: 'main'});
        expect(carrierB).toEqual({generationToken: expect.any(String), groupId: expect.any(String), workspaceKey: 'main'});
        expect(carrierA.groupId, 'two roots of one app are two Groups').not.toBe(carrierB.groupId);

        const workspaceA = await workspaceFor(app, aId);

        expect(workspaceA, 'root A projects a Workspace').toBeTruthy();

        let manager = managerOf(app, workspaceA);

        await expect(manager.binding(aId)).resolves.toEqual({generation: 1, groupId: carrierA.groupId, workspaceKey: 'main'});
        await expect(manager.binding(bId)).resolves.toEqual({generation: 1, groupId: carrierB.groupId, workspaceKey: 'main'});
        await expect(manager.groupCount(), 'exactly the two roots').resolves.toBe(2);

        // A pops a pane out: the reserved slot rides the opener's `windowOpen` into the child's carrier.
        const header = await focusPane(pageA, FEED_TITLE),
              popOut = header.locator(`${ACTION}:has(span[class*="${POP_OUT}"])`).first();

        await expect(popOut, 'the Feed pane offers the pop-out action').toBeVisible({timeout: 10000});

        // Subscribed before the click: the vessel can open faster than the next await.
        const vesselPromise = context.waitForEvent('page', {timeout: 45000});

        await popOut.click();

        const vessel = await vesselPromise;

        await vessel.waitForLoadState('domcontentloaded');
        await vessel.waitForFunction(() => Boolean(window.Neo?.worker?.Manager?.windowId), null, {timeout: 45000});

        const vesselId      = await readWindowId(vessel),
              vesselCarrier = await readCarrier(vessel);

        expect(vesselId, 'the vessel is its own window').not.toBe(aId);
        expect(vesselCarrier, 'the vessel carries a slot of A\'s Group, never the URL').toEqual({
            generationToken: expect.any(String),
            groupId        : carrierA.groupId,
            workspaceKey   : 'workstation-vessel:feed'
        });
        expect([...new URL(vessel.url()).searchParams.keys()].sort(), 'the vessel URL names content and theme, never an owner').toEqual(['popout', 'theme']);

        await expect.poll(() => manager.binding(vesselId), {message: 'the vessel binds the slot A reserved', timeout: 15000})
            .toEqual({generation: 1, groupId: carrierA.groupId, workspaceKey: vesselCarrier.workspaceKey});
        await expect(manager.groupCount(), 'the vessel joined A\'s Group; nothing was minted').resolves.toBe(2);

        // The falsifier: reload A. The kept carrier rebinds A's own slot one generation on.
        const droppedDeltas = [];
        pageA.on('console', message => message.type() === 'error' && /Parent not found/.test(message.text()) && droppedDeltas.push(message.text()));

        await pageA.reload();
        await pageA.waitForSelector('.workstation-dock-host',               {timeout: 60000});
        await pageA.waitForSelector('.neo-tab-header-button.neo-draggable', {timeout: 60000});
        expect(droppedDeltas, 'the reloaded page applies every delta it receives').toEqual([]);

        const aId2 = await readWindowId(pageA);

        expect(aId2, 'a reload is a new runtime generation').not.toBe(aId);
        expect(await readCarrier(pageA), 'the identity survived the reload unchanged').toEqual(carrierA);

        // The reloaded root reuses its Workspace; the manager behind it is the same singleton.
        await expect.poll(() => workspaceFor(app, aId2), {message: 'the reloaded root projects a Workspace', timeout: 15000}).toBeTruthy();
        manager = managerOf(app, await workspaceFor(app, aId2));

        await expect.poll(() => manager.binding(aId2), {message: 'A rebinds its own slot at the next generation', timeout: 15000})
            .toEqual({generation: 2, groupId: carrierA.groupId, workspaceKey: 'main'});
        await expect(manager.binding(aId), 'the superseded generation holds nothing').resolves.toBeNull();
        await expect(manager.binding(bId), 'B was not touched').resolves.toEqual({generation: 1, groupId: carrierB.groupId, workspaceKey: 'main'});
        expect(await readCarrier(pageB), 'B\'s carrier was not touched').toEqual(carrierB);
        await expect(manager.binding(vesselId), 'A\'s vessel keeps its binding').resolves.toEqual({generation: 1, groupId: carrierA.groupId, workspaceKey: vesselCarrier.workspaceKey});
        expect(vessel.isClosed(), 'A\'s vessel is still open').toBe(false);
        await expect(manager.groupCount(), 'reloading A minted no Group').resolves.toBe(2);

        await vessel.close({runBeforeUnload: true});
        await pageB.close()
    });

    test.describe(() => {
        test.use({viewport: null});

        test('a human dock action then a popup move append ordered rows, and undo reverses them newest-first', async ({page, context, neuralLink}) => {
            await bootRoot(page);

            const app   = await neuralLink.connectToApp('Workstation'),
                  wsId  = await workspaceFor(app, await readWindowId(page)),
                  state = () => app.callMethod(wsId, 'controller.getTopologyState'),
                  items = async () => (await state()).snapshot.participants['workstation-main'].items;

            // 1 — the older human dock action must survive undoing the later native move.
            expect(await app.callMethod(wsId, 'dockService.executeDockOperation',
                [{componentId: wsId, descriptor: {itemId: 'alerts', locked: true, operation: 'setItemLocked'}}]
            ), 'the human dock action committed').toMatchObject({applied: true});
            await expect.poll(async () => (await state()).historyCount, {message: 'the dock action appended one row'}).toBe(1);

            // A right-column pane: a header pop-out opens at the pane's footprint, and the full-width
            // Feed strip's popup has no two free positions beside the main window.
            const paneTitle = 'Commits',
                  header    = await focusPane(page, paneTitle),
                  popOut    = header.locator(`${ACTION}:has(span[class*="${POP_OUT}"])`).first();
            await expect(popOut).toBeVisible({timeout: 10000});

            const vesselPromise = context.waitForEvent('page', {timeout: 45000});
            await popOut.click();
            const vessel = await vesselPromise;
            await expect(vessel.locator(TAB, {hasText: paneTitle})).toBeVisible({timeout: 60000});
            await vessel.waitForFunction(() => {
                const observer = window.Neo?.main?.addon?.WindowPosition;
                return Boolean(observer?.observeMovement && observer.intervalId && Neo.worker.Manager.windowId)
            }, null, {timeout: 45000});

            const popupId       = await readWindowId(vessel),
                  [manager]     = await app.findInstances({className: 'Neo.manager.Window'}, ['id']),
                  [coordinator] = await app.findInstances({className: 'Neo.manager.DragCoordinator'}, ['id']),
                  readBinding   = () => app.callMethod(wsId, 'transactionManager.findByWindow', [popupId]),
                  rows          = async () => (await app.callMethod(wsId, 'transactionManager.get', [(await state()).groupId]))?.history?.rows ?? [];
            expect(manager?.id, 'the native window manager is live').toBeTruthy();
            expect(coordinator?.id, 'the native drop coordinator is live').toBeTruthy();
            await expect.poll(readBinding, {message: 'the popup has a live Group binding'}).toBeTruthy();

            const binding    = await readBinding(),
                  generation = await app.callMethod(wsId, 'dockPlacement.generation'),
                  windowData = await app.callMethod(manager.id, 'toJSON'),
                  targets    = windowData.windows.filter(window => window.id !== popupId && window.innerRect)
                      .map(window => window.innerRect),
                  screen     = await vessel.evaluate(() => ({
                      left: screen.availLeft, top: screen.availTop, width: screen.availWidth, height: screen.availHeight
                  })),
                  cdp        = await context.newCDPSession(vessel),
                  handle     = await cdp.send('Browser.getWindowForTarget'),
                  origin     = (await cdp.send('Browser.getWindowBounds', {windowId: handle.windowId})).bounds;

            const mainId = await readWindowId(page);
            expect(windowData.windows.find(window => window.id === mainId)?.innerRect,
                'the exact root must publish its native target hitbox').toBeTruthy();
            expect(targets.length, 'empty-space selection must exclude live targets').toBeGreaterThan(0);
            expect(binding.groupId).toBe((await state()).groupId);

            const placement = freePopupPlacement(origin, screen, targets);
            expect(placement, `two free native positions must fit the display: ${JSON.stringify({origin, screen, targets})}`).toBeTruthy();

            const beforeStage = await rows(),
                  nativeMoves = beforeStage.filter(row => row.cause === 'native-popup-move').length;

            let candidateSeen = false;

            const waitForMove = async count => {
                await expect.poll(async () => {
                    candidateSeen = candidateSeen || await app.callMethod(coordinator.id, 'nativeWindowDropCandidates.has', [popupId]);
                    return {candidateSeen, nativeMoves: (await rows()).filter(row => row.cause === 'native-popup-move').length}
                }, {message: 'an observed free move appends without admitting native docking', timeout: 30000})
                    .toEqual({candidateSeen: false, nativeMoves: count})
            };

            // Stage and move through CDP only; the product's movement poll owns publication.
            await cdp.send('Browser.setWindowBounds', {windowId: handle.windowId, bounds: {...placement.initial, windowState: 'normal'}});
            await waitForMove(nativeMoves + 1);
            expect((await cdp.send('Browser.getWindowBounds', {windowId: handle.windowId})).bounds).toMatchObject(placement.initial);
            const beforeMove = await rows();
            expect(beforeMove).toHaveLength(beforeStage.length + 1);

            await cdp.send('Browser.setWindowBounds', {windowId: handle.windowId, bounds: {...placement.moved, windowState: 'normal'}});
            await waitForMove(nativeMoves + 2);
            const observed  = (await cdp.send('Browser.getWindowBounds', {windowId: handle.windowId})).bounds,
                  afterMove = await rows(),
                  main      = await page.evaluate(() => ({x: screenX, y: screenY})),
                  hints     = await app.callMethod(wsId, 'getPlacementHints');
            expect(observed).toMatchObject(placement.moved);
            expect(afterMove).toHaveLength(beforeMove.length + 1);
            expect(afterMove.slice(0, -1)).toEqual(beforeMove);
            expect(afterMove.at(-1).cause).toBe('native-popup-move');
            expect(await readBinding()).toEqual(binding);
            expect(await app.callMethod(wsId, 'dockPlacement.generation')).toBe(generation);
            expect(hints[binding.workspaceKey]).toMatchObject({dx: observed.left - main.x, dy: observed.top - main.y});
            await test.info().attach('native-free-move.json', {
                body       : Buffer.from(JSON.stringify({screen, targets, placement, observed, binding, generation, hints}, null, 2)),
                contentType: 'application/json'
            });
            await cdp.detach();

            const causes = afterMove.map(row => row.cause);
            expect(causes.indexOf('dock'), 'the human dock action is recorded').toBeGreaterThanOrEqual(0);
            expect(causes.indexOf('dock')).toBeLessThan(causes.lastIndexOf('native-popup-move'));

            const ordered = await state();
            expect(ordered.historyCursor, 'the cursor sits on the newest row').toBe(ordered.historyCount - 1);

            const undo = () => app.callMethod(wsId, 'transactionManager.undo', [{groupId: ordered.groupId}]),
                  redo = () => app.callMethod(wsId, 'transactionManager.redo', [{groupId: ordered.groupId}]);

            await undo();
            expect((await state()).historyCursor, 'the cursor stepped back exactly one').toBe(ordered.historyCursor - 1);
            expect((await items()).alerts.locked, 'the older dock action survives the first undo').toBe(true);

            while ((await state()).historyCursor > -1) await undo();
            expect((await items()).alerts.locked, 'emptying the cursor reverses the dock action too').not.toBe(true);

            while ((await state()).historyCursor < ordered.historyCount - 1) await redo();

            const restored = await state();
            expect(restored.historyCount, 'redo reapplied rather than appended').toBe(ordered.historyCount);
            expect((await items()).alerts.locked, 'the dock action is reapplied on the way forward').toBe(true);

            await vessel.close({runBeforeUnload: true})
        });
    });

    test('an agent dock command and a human dock action share ONE cursor, and undo reverses the human one first', async ({page, neuralLink}) => {
        await bootRoot(page);

        const app  = await neuralLink.connectToApp('Workstation'),
              wsId = await workspaceFor(app, await readWindowId(page)),
              // The agent path is the Neural Link tool the fixture exposes — it carries a sessionId,
              // so the commit records `{agentId, sessionId}`. The human path is the same command
              // reached without an agent context, which records `{origin: 'human'}`. One command
              // surface, one Group, two origins.
              agentLock = itemId => app.executeDockOperation(wsId, {itemId, locked: true, operation: 'setItemLocked'}),
              humanLock = itemId => app.callMethod(wsId, 'dockService.executeDockOperation',
                  [{componentId: wsId, descriptor: {itemId, locked: true, operation: 'setItemLocked'}}]),
              items = async () => (await app.callMethod(wsId, 'controller.getTopologyState'))
                  .snapshot.participants['workstation-main'].items;

        // The agent writes FIRST and the human SECOND. That order is the whole point: a
        // writer-private cursor reverses the agent's row on the undo below, because it is that
        // writer's latest. One shared cursor reverses the human's, because it is the newest.
        expect(await agentLock('feed'), 'the agent command committed').toMatchObject({applied: true, errors: []});
        expect(await humanLock('alerts'), 'the human action committed').toMatchObject({applied: true});

        const both = await app.callMethod(wsId, 'controller.getTopologyState');

        // One history, not one per writer.
        expect(both.historyCount, 'both origins land in ONE history').toBe(2);
        expect(both.historyCursor).toBe(1);

        await app.callMethod(wsId, 'transactionManager.undo', [{groupId: both.groupId}]);

        const after = await app.callMethod(wsId, 'controller.getTopologyState'),
              locks = await items();

        expect(after.historyCursor).toBe(0);

        // Asserted on the DOCUMENTS, not the cursor number. A cursor of 0 is equally true of two
        // separate histories; only the documents distinguish which row was actually reversed.
        expect(locks.alerts.locked, 'the newest row — the human one — is reversed').not.toBe(true);
        expect(locks.feed.locked, "the agent's earlier row survives its own writer not being newest").toBe(true)
    })
});
