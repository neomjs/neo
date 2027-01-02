import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'NeoTabOverflowPluginTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Component      from '../../../../../src/component/Base.mjs';

/**
 * @summary Reactive ancestor fixture for the inherited-theme overflow contract.
 */
class ThemeAncestor extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Tab.Plugin.Overflow.ThemeAncestor',
        theme_   : null
    }
}
ThemeAncestor = Neo.setupClass(ThemeAncestor);

/**
 * @summary Theme-less toolbar fixture whose nearest active theme is owned by its ancestor.
 */
class ThemeOwner extends ThemeAncestor {
    static config = {
        className: 'Test.Unit.Tab.Plugin.Overflow.ThemeOwner'
    }

    ancestor = null
    appName  = 'test-app'
    mounted  = false
    windowId = 1

    /**
     * Mirrors the component parent-chain seam observed by the overflow plugin.
     * @returns {ThemeAncestor[]}
     */
    getParents() {
        return [this.ancestor]
    }

    /**
     * Resolves the fixture's nearest active theme without declaring one on the owner.
     * @returns {String|null}
     */
    getTheme() {
        return this.theme || this.ancestor.theme
    }

    /**
     * Minimal event seam required by plugin.Base while this owner remains unmounted.
     */
    on() {}
}
ThemeOwner = Neo.setupClass(ThemeOwner);

/**
 * @summary Mountable control fixture: a real config-system instance, so the plugin's
 * `observeConfig('mounted')` render-truth projection edge fires exactly as it would on a
 * component embodiment, without needing the full button.Base construction unit mode lacks.
 */
class MountableControl extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Tab.Plugin.Overflow.MountableControl',
        mounted_ : false
    }

    isVnodeInitializing = false
    menuList = null

    /**
     * Alignment seam consumed by syncControl on mounted controls.
     */
    alignTo() {}

    /**
     * Re-arm seam; unused in these tests but part of the control contract.
     * @returns {Promise<void>}
     */
    initVnode() {
        return Promise.resolve()
    }
}
MountableControl = Neo.setupClass(MountableControl);

/**
 * @summary Reactive menu fixture for proving that an open Overflow menu keeps its record store
 * stable until the floating list unmounts.
 */
class MountableMenuList extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Tab.Plugin.Overflow.MountableMenuList',
        // Starts hidden, like the menu button.Base creates
        hidden_  : true,
        items_   : null,
        mounted_ : false
    }
}
MountableMenuList = Neo.setupClass(MountableMenuList);

/**
 * @summary A tab-button stand-in that is a real config-system instance, so the plugin's label observers
 * attach to its configs exactly as they do on a rendered `tab.header.Button`.
 */
class ReactiveTabButton extends Neo.core.Base {
    static config = {
        className : 'Test.Unit.Tab.Plugin.Overflow.ReactiveTabButton',
        badgeText_: null,
        closable_ : false,
        iconCls_  : null,
        text_     : null
    }
}
ReactiveTabButton = Neo.setupClass(ReactiveTabButton);

/**
 * @summary A tab-button stand-in for the withheld-tab lifecycle: a real config-system instance whose
 * `promiseUpdate()` parks while it is unmounted, like `VdomLifecycle#updateVdom` parks an unmounted
 * update on `mountedPromise` — the deadlock shape a label observer must not wait on. Carries the DOM
 * seams `applySplit` and the measure window write through (`show`, `setSilent`, `vdom`, cap classes).
 */
class WithheldTabButton extends Neo.core.Base {
    static config = {
        className : 'Test.Unit.Tab.Plugin.Overflow.WithheldTabButton',
        badgeText_: null,
        closable_ : false,
        hidden_   : false,
        iconCls_  : null,
        mounted_  : false,
        text_     : null
    }

    cls  = []
    vdom = {}

    addCls(value) {
        !this.cls.includes(value) && this.cls.push(value)
    }

    removeCls(value) {
        this.cls = this.cls.filter(item => item !== value)
    }

    /**
     * Reactive reveal through the exact surface `applySplit` restores with.
     */
    show() {
        this.hidden = false;
        delete this.vdom.removeDom
    }

    /**
     * A silent batch write, like `component.Abstract#setSilent` on the real button.
     * @param {Object} values
     */
    setSilent(values) {
        Object.assign(this, values)
    }

    /**
     * Parks until the button mounts, like the real component's unmounted update.
     * @returns {Promise}
     */
    promiseUpdate() {
        return this.mounted ? Promise.resolve() : new Promise(() => {})
    }
}
WithheldTabButton = Neo.setupClass(WithheldTabButton);

/**
 * @summary A toolbar-owner stub whose `mounted` is a reactive config, as on a real toolbar, so the plugin
 * observes it. Like `component.Base`, a later transition to mounted fires `mounted`. Tests replace `getLayoutRect`.
 */
class MountableToolbarOwner extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Tab.Plugin.Overflow.MountableToolbarOwner',
        mounted_ : true,
        theme_   : 'neo-theme-neo-dark'
    }

    appName          = 'test-app'
    dock             = 'top'
    items            = [{id: 'b1'}, {id: 'b2'}]
    mountedListeners = []
    parent           = {activeIndex: 0, on() {}, un() {}}
    windowId         = 1

    add() {return {}}
    addDomListeners() {}
    afterSetMounted(value, oldValue) {
        oldValue !== undefined && value && this.mountedListeners.forEach(({fn, scope}) => fn.call(scope))
    }
    getActionItems() {return []}
    async getLayoutRect() {return []}
    getParents() {return []}
    getTabButtons() {return this.items}
    getTheme() {return this.theme}
    on(name, fn, scope) {name === 'mounted' && this.mountedListeners.push({fn, scope})}
    remove() {}
    removeDomListeners() {}
    un() {}
    up() {return {activeIndex: 0}}
}
MountableToolbarOwner = Neo.setupClass(MountableToolbarOwner);

/**
 * @summary Focused tests for the Neo.tab.plugin.Overflow re-entrancy contract — the part of
 * the runtime overflow plugin that must survive a resize / activation storm without stranding state.
 *
 * These pin the two failure modes a naked latch produced: a thrown measure freezing every future pass,
 * and a concurrent pass being silently dropped (leaving a stale split). The full measure/apply path is
 * exercised by the example + e2e; here the owner is a lean stub so the guard logic is isolated.
 */
test.describe('Neo.tab.plugin.Overflow (re-entrancy contract)', () => {
    let Overflow;

    test.beforeAll(async () => {
        // The plugin owns computeOverflow as its own static — no adapter import needed (the adapter chain
        // exits the test path with the tab-native re-home).
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default
    });

    /**
     * A lean toolbar-owner stub: two header buttons, a controllable getLayoutRect, and an optional event
     * collector standing in for the owner's `fire` — attached before construction, because the plugin
     * runs its first projection pass while constructing against a mounted owner.
     */
    const createPlugin = (getLayoutRect, fire) => {
        const items = [{id: 'b1'}, {id: 'b2'}];

        const plugin = Neo.create(Overflow, {
            owner: {
                id            : 'tab-overflow-test-owner',
                appName       : 'test-app',
                dock          : 'top',
                mounted       : true,
                parent        : {activeIndex: 0, on() {}, un() {}},
                theme         : 'neo-theme-neo-dark',
                windowId      : 1,
                items,
                getActionItems: () => [],
                getTabButtons() { return this.items },
                getTheme          : function () { return this.theme },
                getLayoutRect,
                add               : () => ({}),
                addDomListeners   : () => {},
                removeDomListeners: () => {},
                fire,
                on                : () => {},
                un                : () => {},
                remove            : () => {},
                up                : () => ({activeIndex: 0})
            }
        });

        plugin.control = null;

        return plugin
    };

    test('a projection measures layout boxes, never the visual box a presentation transform distorts', async () => {
        const visualReads = [],
              plugin      = createPlugin(async ids => ids.map(() => ({height: 20, width: 50, x: 0, y: 0})));

        plugin.owner.getDomRect = async ids => { visualReads.push(ids); return [] };
        plugin.syncControl      = () => {}; // no live overflow menu: its store would outlive this test
        await plugin.project(true);

        expect(visualReads, 'neither the natural widths nor the strip extent come from the visual box').toEqual([]);
        plugin.destroy()
    });

    test('a getLayoutRect throw against a LIVE owner surfaces the defect (console.error) and still releases the latch', async () => {
        const plugin = createPlugin(async () => { throw new Error('live-owner programming defect') }),
              errors = [],
              orig   = console.error;

        console.error = (...args) => { errors.push(args) };

        try {
            await plugin.project(true).catch(() => {})
        } finally {
            console.error = orig
        }

        // owner.mounted stays true → the throw is a real defect: surfaced, not hidden behind a teardown-race assumption
        expect(errors.length, 'a throw against a mounted owner is surfaced via console.error').toBeGreaterThan(0);
        expect(plugin.measuring, 'the latch must reset in finally so the header keeps responding').toBe(false)
    });

    test('a measure without layout (getLayoutRect answers one object, not a list) skips the pass quietly', async () => {
        // A server-side render has no layout: its DomAccess stand-in answers every call with an empty object,
        // which Neo.component.Base#getLayoutRect hands back as a single Rectangle. The plugin projects while it
        // is constructed, so console.error is captured before createPlugin.
        const errors  = [],
              idle    = [],
              orig    = console.error,
              measure = [],
              syncs   = [];

        console.error = (...args) => { errors.push(args) };

        let plugin;

        try {
            plugin = createPlugin(async ids => { measure.push(ids); return {} }, name => { idle.push(name) });
            plugin.syncControl = () => { syncs.push(true) }; // no live overflow menu: its store would outlive this test
            await plugin.whenProjectionIdle();
            await plugin.project(true);
            await plugin.project(false);
            await plugin.whenProjectionIdle()
        } finally {
            console.error = orig
        }

        expect(errors, 'a measure without layout is not a defect').toEqual([]);
        expect(measure.every(ids => ids[0] === 'b1'), 'every pass leaves at the natural-width measure').toBe(true);
        expect(plugin.measuring, 'the finally still releases the latch').toBe(false);
        expect(idle.at(-1), 'the pass settles: the idle event still fires').toBe('overflowProjectionIdle');
        expect(plugin.owner.items.map(button => button.hidden), 'no tab button is withheld').toEqual([undefined, undefined]);
        expect(syncs, 'no split is applied (applySplit always ends in syncControl)').toEqual([]);
        plugin.destroy()
    });

    test('a measure without layout still switches the withheld-action measure reveal off before it skips', async () => {
        const reveals = [],
              errors  = [],
              orig    = console.error;

        console.error = (...args) => { errors.push(args) };

        let plugin;

        try {
            // The natural-width measure answers a list, so the pass reaches the strip measure, which has no layout.
            plugin = createPlugin(async ids => ids[0] === 'b1' ? ids.map(() => ({height: 20, width: 50, x: 0, y: 0})) : {});
            plugin.syncControl = () => {};
            await plugin.whenProjectionIdle();

            Object.assign(plugin.owner, {
                showOnHover                     : true,
                getActionItems                  : () => [{id: 'a1', cls: ['neo-toolbar-action-context-inactive']}],
                setContextualActionMeasureReveal: async value => { reveals.push(value) }
            });

            await plugin.project(true);
            await plugin.whenProjectionIdle()
        } finally {
            console.error = orig
        }

        expect(errors).toEqual([]);
        expect(reveals, 'the reveal is switched on for the measure and off again').toEqual([true, false]);
        expect(plugin.measuringWithheldActions).toBe(false);
        expect(plugin.measuring).toBe(false);
        plugin.destroy()
    });

    test('a getLayoutRect throw during a mid-measure TEARDOWN (owner unmounts) is swallowed — the expected race, no defect noise', async () => {
        // getLayoutRect is invoked as `owner.getLayoutRect(...)`, so `this` is the exact owner object project()
        // holds — flip its `mounted` there (a regular function, not an arrow) to simulate an unmount landing
        // mid-measure, just before the throw.
        const plugin = createPlugin(async function () { this.mounted = false; throw new Error('teardown race') });

        const errors = [],
              orig   = console.error;

        console.error = (...args) => { errors.push(args) };

        try {
            await plugin.project(true).catch(() => {})
        } finally {
            console.error = orig
        }

        // owner unmounted mid-measure → the throw is the ONE expected race: swallowed, and the latch still resets
        expect(errors.length, 'a teardown race is swallowed, not logged as a defect').toBe(0);
        expect(plugin.measuring, 'the latch still resets so future passes are not frozen').toBe(false)
    });

    test('a throw after the owner or the plugin is destroyed is teardown, even while mounted still reads true', async () => {
        // Destruction does not reset `mounted`: a destroyed owner still reads mounted, so destruction is asked for itself.
        // The plugin projects while constructing, so the destroying measure is armed only after both exist.
        let armed = false;

        const rects          = ids => [ids].flat().map(() => ({bottom: 20, height: 20, left: 0, right: 100, top: 0, width: 100, x: 0, y: 0})),
              ownerDestroyed = createPlugin(async function (ids) {
                  if (!armed) return rects(ids);
                  this.isDestroyed = true;
                  throw Neo.isDestroyed
              }),
              pluginDestroyed = createPlugin(async ids => {
                  if (!armed) return rects(ids);
                  pluginDestroyed.isDestroyed = true;
                  throw Neo.isDestroyed
              }),
              errors          = [],
              orig            = console.error;

        console.error = (...args) => { errors.push(args) };
        armed = true;

        try {
            await ownerDestroyed.project(true).catch(() => {});
            await pluginDestroyed.project(true).catch(() => {})
        } finally {
            console.error = orig
        }

        expect(ownerDestroyed.owner.mounted, 'control: the destroyed owner still reads mounted').toBe(true);
        expect(errors.length, 'a destroyed owner or plugin is torn down, not a live-owner defect').toBe(0);
        expect(ownerDestroyed.measuring || pluginDestroyed.measuring, 'both latches still reset').toBe(false)
    });

    test('a project() arriving during an in-flight pass is coalesced, then drained once — never dropped, so the last state wins', async () => {
        let release,
            gate       = new Promise(resolve => { release = resolve }),
            callCount  = 0;

        // first pass gates on getLayoutRect; the second project() call must queue rather than drop.
        // A wide extent (button-id calls → per-button rects; the extent call — an array led by the
        // owner id, optionally trailing the mounted control id — → one wide rect) keeps nothing
        // overflowing, so the pass completes cleanly through applySplit.
        const plugin = createPlugin(async ids => {
            callCount++;
            if (callCount === 1) { await gate }
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]
        });

        const first = plugin.project(false); // enters, latches, awaits the gate

        await new Promise(resolve => setTimeout(resolve, 0));
        expect(plugin.measuring, 'the first pass holds the latch while measuring').toBe(true);

        plugin.project(true); // arrives mid-pass → must be remembered, not dropped

        expect(plugin.projectQueued, 'a concurrent pass is queued, not discarded').toBe(true);
        expect(plugin.queuedRecapture, 'the queued recapture is sticky-true').toBe(true);

        release();
        await first;

        // the drain re-ran; give the async re-run a tick to settle its own pass
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(plugin.projectQueued, 'the queued flag is consumed by the drain').toBe(false);
        expect(plugin.measuring, 'no pass is left latched').toBe(false)
    });

    /**
     * @summary A pass held on a read that never answers, over a strip whose last split withheld `b2` and
     * capped `b1` at 72 below its caller's 192.
     * @returns {Promise<Object>} {buttons, controller, pass, plugin}
     */
    const holdCappedPass = async () => {
        const
            makeButton = (id, hidden) => ({
                hidden,
                id,
                setSilent(values) { Object.assign(this, values) },
                show() {
                    this.hidden = false;
                    delete this.vdom.removeDom
                },
                vdom: hidden ? {removeDom: true} : {}
            }),
            buttons    = [makeButton('b1', false), makeButton('b2', true)],
            plugin     = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]),
            controller = new AbortController();

        await new Promise(resolve => setTimeout(resolve, 0)); // the constructor's own pass

        plugin.owner.items         = buttons;
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        plugin.owner.getLayoutRect = () => new Promise(() => {}); // a read that never answers
        plugin.appliedHiddenIds    = ['b2'];                      // the last committed split withheld b2
        plugin.naturalWidths       = null;                        // uncached, so the measure restores it
        buttons[0].maxWidth        = 72;                          // the split capped b1 below its caller's 192
        plugin.appliedCaps         = new Map([['b1', {maxSize: 'maxWidth', value: 192}]]);
        plugin.appliedCapButtons   = new Map([['b1', new WeakRef(buttons[0])]]);
        Overflow.buttonCaps.set(buttons[0], {cap: plugin.appliedCaps.get('b1'), plugin});

        const pass = plugin.project(true, {signal: controller.signal});

        await new Promise(resolve => setTimeout(resolve, 0));

        return {buttons, controller, pass, plugin}
    };

    test('a superseded caller releases a pass whose read never answers: the latch clears and the strip is handed back', async () => {
        const {buttons, controller, pass, plugin} = await holdCappedPass();

        expect(plugin.measuring, 'the pass waits on the read').toBe(true);
        expect(buttons[1].hidden, 'the measure restored the withheld header').toBe(false);
        expect(buttons[0].maxWidth, 'the measure lifted the cap to the caller\'s width').toBe(192);

        controller.abort();
        await pass;

        expect(plugin.measuring, 'the latch clears although the read never answered').toBe(false);
        expect(buttons[1].hidden, 'the strip is handed back as the last split left it').toBe(true);
        expect(buttons[1].vdom.removeDom).toBe(true);
        expect(buttons[0].maxWidth, 'and so is the cap').toBe(72);
        plugin.destroy()
    });

    test('an aborted pass hands back no cap that another strip\'s plugin owns by then', async () => {
        const {buttons, controller, pass, plugin} = await holdCappedPass(),
              successor                           = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);

        expect(buttons[0].maxWidth, 'the measure lifted the cap').toBe(192);

        // The header moved to another strip mid-pass, whose split capped it at 54 and took the ledger entry
        Overflow.buttonCaps.set(buttons[0], {cap: {maxSize: 'maxWidth', value: 192}, plugin: successor});
        buttons[0].maxWidth = 54;

        controller.abort();
        await pass;

        expect(buttons[0].maxWidth, 'the successor\'s cap stands').toBe(54);
        expect(buttons[1].hidden, 'the strip is still handed back').toBe(true);
        successor.destroy();
        plugin.destroy()
    });

    test('a read that answers after its caller was superseded writes no cache and no split', async () => {
        let answer;

        const
            plugin     = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]),
            controller = new AbortController(),
            splits     = [];

        await new Promise(resolve => setTimeout(resolve, 0)); // the constructor's own pass

        const cache = plugin.naturalWidths;

        plugin.applySplit          = (...args) => {splits.push(args)};
        plugin.owner.getLayoutRect = ids => new Promise(resolve => {
            // A narrow strip and wide headers: applied, this answer would withhold a header
            answer = () => resolve(ids[0] === 'tab-overflow-test-owner' ? [{width: 5}] : [{width: 100}, {width: 100}])
        });

        const pass = plugin.project(true, {signal: controller.signal});

        await new Promise(resolve => setTimeout(resolve, 0));
        controller.abort();
        await pass;

        answer();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(splits, 'the late answer applies no split').toEqual([]);
        expect(plugin.naturalWidths, 'the late answer writes no cache').toBe(cache);
        expect(plugin.measuring).toBe(false);
        plugin.destroy()
    });

    test('a superseded pass hands its queued re-run to its successor instead of starting it', async () => {
        let reads = 0;

        const
            plugin     = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]),
            controller = new AbortController();

        await new Promise(resolve => setTimeout(resolve, 0)); // the constructor's own pass

        plugin.owner.getLayoutRect = () => {reads++; return new Promise(() => {})}; // no read answers

        const pass = plugin.project(true, {signal: controller.signal});

        await new Promise(resolve => setTimeout(resolve, 0));
        plugin.project(false); // a resize while the read is held

        expect(plugin.projectQueued, 'the resize queues behind the held read').toBe(true);

        controller.abort();
        await pass;
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(reads, 'no detached re-run starts a read of its own').toBe(1);
        expect(plugin.projectQueued).toBe(false);
        expect(plugin.measuring).toBe(false);
        plugin.destroy()
    });

    test('a caller superseded before its recapture starts measures nothing', async () => {
        const
            reads      = [],
            plugin     = createPlugin(async ids => {reads.push(ids); return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]}),
            controller = new AbortController();

        await new Promise(resolve => setTimeout(resolve, 0)); // the constructor's own pass

        reads.length = 0;
        controller.abort();
        await plugin.project(true, {signal: controller.signal});

        expect(reads, 'no read starts for a superseded caller').toEqual([]);
        expect(plugin.measuring).toBe(false);
        plugin.destroy()
    });

    test('the repartition lifecycle is published on the owner as one start/idle pair per transaction — a coalesced rerun keeps it open, a thrown measure still closes it', async () => {
        let release,
            callCount = 0;

        const
            gate   = new Promise(resolve => {release = resolve}),
            events = [];

        const plugin = createPlugin(async ids => {
            callCount++;
            if (callCount === 1) { await gate }
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]
        }, (name, data) => events.push([name, data.owner === data.plugin.owner]));

        // Construction against a mounted owner runs the first pass; its measure blocks on the gate, so
        // the start edge is observable in flight, with the owner and plugin in its payload.
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(plugin.measuring, 'the construct-time pass holds the latch').toBe(true);
        expect(plugin.projectionBusy).toBe(true);
        expect(events, 'the start edge fired when the latch armed').toEqual([['overflowProjectionStart', true]]);

        // A pass requested mid-flight is the same transaction: no second start, no premature idle.
        plugin.project(true);

        expect(plugin.projectQueued).toBe(true);
        expect(events).toHaveLength(1);

        release();
        await plugin.whenProjectionIdle();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(plugin.measuring).toBe(false);
        expect(plugin.projectQueued).toBe(false);
        expect(events.map(([name]) => name), 'one pair for the pass and its coalesced rerun').toEqual(['overflowProjectionStart', 'overflowProjectionIdle']);
        expect(plugin.projectionBusy).toBe(false);

        // A later pass is a second transaction: a second pair, never an unbalanced edge.
        await plugin.project(false);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(events.map(([name]) => name)).toEqual(['overflowProjectionStart', 'overflowProjectionIdle', 'overflowProjectionStart', 'overflowProjectionIdle']);

        // A measure that throws against a live owner is caught, the latch releases, and the idle edge
        // still publishes — the pair never stays open on an error.
        const thrown = [],
              error  = console.error;

        let throwing;

        console.error = () => {};

        try {
            // the construct-time pass is the throwing one: caught, latch released, pair closed
            throwing = createPlugin(async () => { throw new Error('measure failed') }, name => thrown.push(name));
            await throwing.whenProjectionIdle();
            await new Promise(resolve => setTimeout(resolve, 0))
        } finally {
            console.error = error
        }

        expect(thrown).toEqual(['overflowProjectionStart', 'overflowProjectionIdle']);
        expect(throwing.measuring).toBe(false);
        expect(throwing.projectionBusy).toBe(false);

        // Idle paths that never armed a pass publish nothing: a destroying plugin resolves its waiters
        // silently, with no edge.
        const seen  = [],
              quiet = createPlugin(async () => [], name => seen.push(name));

        await new Promise(resolve => setTimeout(resolve, 0));

        const before = seen.length;

        quiet.isDestroying = true;
        await quiet.project(false);

        expect(seen.length, 'no pass, no edge').toBe(before)
    });

    test('a menu opening during an active measure parks the pass and closes its pair while the drag-start waiter keeps waiting; the pass that resumes after the drain opens a fresh pair', async () => {
        let release,
            callCount = 0,
            settled   = false;

        const
            gate   = new Promise(resolve => {release = resolve}),
            events = [];

        const plugin = createPlugin(async ids => {
            callCount++;
            if (callCount === 1) { await gate }
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]
        }, name => events.push(name));

        await new Promise(resolve => setTimeout(resolve, 0));

        expect(events, 'the construct-time pass armed').toEqual(['overflowProjectionStart']);

        // A rerun requested mid-flight is queued behind the active pass, and a drag-start waiter registers
        // against the same transaction; both must survive the parking below.
        plugin.project(true);
        plugin.whenProjectionIdle().then(() => {settled = true});

        // The menu opens while the measure is awaited: the mutation boundary parks the active pass, and the
        // drained rerun finds the menu open and returns before arming.
        const menuList = Neo.create(MountableMenuList, {items: [], mounted: true});

        plugin.control = {alignTo() {}, destroy() {}, iconCls: 'fa fa-ellipsis', menuList, mounted: true};

        release();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(plugin.measuring).toBe(false);
        expect(plugin.projectQueued).toBe(false);
        expect(plugin.menuProjectionQueued, 'the projection is parked behind the menu').toBe(true);
        expect(events, 'parking closes the pair: nothing is moving header nodes').toEqual(['overflowProjectionStart', 'overflowProjectionIdle']);
        expect(plugin.projectionBusy).toBe(false);
        expect(settled, 'the drag-start waiter still waits for the menu to drain').toBe(false);

        // The menu closes: the drain resumes the pass as a fresh transaction — a new start, the split runs,
        // and the waiter resolves with its idle.
        menuList.mounted = false;

        await plugin.whenProjectionIdle();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(settled).toBe(true);
        expect(plugin.menuProjectionQueued).toBe(false);
        expect(events, 'the resumed pass is its own pair').toEqual(['overflowProjectionStart', 'overflowProjectionIdle', 'overflowProjectionStart', 'overflowProjectionIdle']);
        expect(plugin.projectionBusy).toBe(false);

        menuList.destroy();
        plugin.destroy()
    });

    test('action mode excludes its own geometry and visibility feedback, but not other actions', () => {
        const plugin = createPlugin(async () => []),
              own    = {hidden: false, id: 'overflow-action'},
              host   = {action: 'host', hidden: false, id: 'host-action'};
        let projections = 0;

        plugin.control              = own;
        plugin.owner.getActionItems = () => [own, host];
        plugin.project              = () => { projections++ };

        expect(plugin.getActionItems(), 'only the plugin contribution self-excludes').toEqual([host]);

        plugin.onActionVisibilityChange({component: own});
        expect(projections, 'the contribution hidden flip cannot re-enter its own partition').toBe(0);

        plugin.onActionVisibilityChange({component: host});
        plugin.onActionGeometryChange({component: own});
        expect(projections, 'host visibility and rendered contribution width remain live inputs').toBe(2);

        plugin.control = null
    });

    test('contribution retirement cannot start a projection after the destroy boundary', async () => {
        let geometryReads = 0;

        const plugin = createPlugin(async () => {
            geometryReads++;
            return []
        });

        await new Promise(resolve => setTimeout(resolve, 0));
        geometryReads = 0;
        plugin.isDestroying = true;

        await plugin.project(false);

        expect(geometryReads, 'the synchronous actionsChange from retirement performs no DOM round-trip').toBe(0)
    });

    test('a recapture restores hidden-button config and VDOM removal state atomically', async () => {
        const
            makeButton = id => ({
                hidden: id === 'b2',
                id,
                setSilent(values) { Object.assign(this, values) },
                show() {
                    this.hidden = false;
                    delete this.vdom.removeDom
                },
                vdom: {removeDom: true}
            }),
            buttons = [makeButton('b1'), makeButton('b2')],
            plugin  = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = buttons;
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};

        await plugin.project(true);

        buttons.forEach(button => {
            expect(button.hidden).toBe(false);
            expect(button.vdom.removeDom,
                'silent visibility restoration must not strand a removeDom marker').toBeUndefined()
        })
    });

    test('all-fit teardown: syncControl destroys and nulls the control when the overflow set empties (so a later overflow recreates a fresh one, not a dead instance)', async () => {
        // A wide extent keeps nothing overflowing, so the create-time auto-project (onOwnerMounted) settles
        // cleanly with no control; await a tick so it does not race the direct syncControl call below.
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        let destroyed = false;
        plugin.control = {destroy: () => { destroyed = true }};

        plugin.syncControl([], {activeIndex: 0}); // empty hiddenMeta → nothing overflows → teardown

        expect(destroyed, 'the control is destroyed when the overflow set empties').toBe(true);
        expect(plugin.control, 'the reference is cleared, so the next overflow builds a fresh control').toBe(null)
    });

    test('an open menu queues the latest complete projection until its clickable partition unmounts', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        const
            originalItems = [{text: 'Agents', handler() {}}],
            menuList      = Neo.create(MountableMenuList, {items: originalItems, mounted: true}),
            projections   = [];

        plugin.control = {
            alignTo() {},
            destroy() {},
            iconCls: 'fa fa-ellipsis',
            menuList,
            mounted: true
        };
        plugin.hiddenSignature = '0:Agents:fa fa-users';
        plugin.project = recapture => projections.push(recapture);

        expect(plugin.queueOpenMenuProjection(false)).toBe(true);
        expect(plugin.queueOpenMenuProjection(true)).toBe(true);

        expect(menuList.items.map(item => item.text),
            'a mounted menu keeps the records its rendered nodes address').toEqual(['Agents']);
        expect(plugin.menuProjectionQueued).toBe(true);
        expect(plugin.menuRecaptureQueued).toBe(true);
        expect(projections).toEqual([]);

        menuList.mounted = false;

        expect(projections).toEqual([true]);
        expect(plugin.menuProjectionQueued).toBe(false);
        expect(plugin.menuRecaptureQueued).toBe(false);

        menuList.destroy();
        plugin.destroy()
    });

    test('a projection that lands while the menu is shown but not yet mounted parks instead of rewriting the opening menu', async () => {
        let release,
            callCount = 0;

        const
            gate   = new Promise(resolve => {release = resolve}),
            splits = [];

        const plugin = createPlugin(async ids => {
            callCount++;
            if (callCount === 1) { await gate }
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]
        });

        plugin.applySplit = (...args) => splits.push(args);

        await new Promise(resolve => setTimeout(resolve, 0));

        // button.Base#toggleMenu shows the menu synchronously while the construct-time measure is awaited;
        // its mount lands only after the insert, so the menu is open but not yet mounted
        const menuList = Neo.create(MountableMenuList, {items: [{text: 'Agents', handler() {}}]});

        plugin.control  = {alignTo() {}, destroy() {}, iconCls: 'fa fa-ellipsis', menuList, mounted: true};
        menuList.hidden = false;

        release();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(plugin.menuProjectionQueued, 'the measured pass parks behind the opening menu').toBe(true);
        expect(splits, 'the parked pass touches neither the header partition nor the menu').toEqual([]);

        // The menu mounts, then closes: toggleMenu hides it before its unmount lands
        menuList.mounted = true;
        menuList.hidden  = true;
        menuList.mounted = false;

        await plugin.whenProjectionIdle();

        expect(splits.length, 'the drained pass applies once the menu is gone').toBe(1);
        expect(plugin.menuProjectionQueued).toBe(false);

        menuList.destroy();
        plugin.destroy()
    });

    test('opening a menu restores the last committed header partition after recapture visibility', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        const
            makeButton = id => ({
                hidden: false,
                id,
                setSilent(values) { Object.assign(this, values) },
                vdom: {}
            }),
            buttons = [makeButton('b1'), makeButton('b2')];

        let updates = 0;

        plugin.appliedHiddenIds       = ['b2'];
        plugin.owner.getTabButtons    = () => buttons;
        plugin.owner.update           = () => updates++;
        plugin.restoreOpenMenuPartition();

        expect(buttons[0].hidden).toBe(false);
        expect(buttons[0].vdom.removeDom).toBeUndefined();
        expect(buttons[1].hidden).toBe(true);
        expect(buttons[1].vdom.removeDom).toBe(true);
        expect(updates).toBe(1);
        expect(plugin.owner.updateDepth).toBe(-1);

        plugin.destroy()
    });

    test('an owner theme change is carried onto the live out-of-tree control', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        // The theme-change handler re-projects (render-truth edge); the all-fit stub extents then
        // reach syncControl's teardown, which destroys the control — the stub honors that contract.
        plugin.control = {destroy() {}, theme: 'neo-theme-neo-dark'};
        plugin.owner.theme = 'neo-theme-neo-light';
        plugin.onOwnerThemeChange();

        expect(plugin.control.theme, 'the floating control follows the source toolbar theme')
            .toBe('neo-theme-neo-light')
    });

    test('a body-mounted embodiment keeps a local theme carrier when its logical parent owns the same theme', () => {
        const
            parent = Neo.create(Component, {
                appName : 'test-app',
                id      : 'overflow-theme-logical-parent',
                theme   : 'neo-theme-neo-dark',
                windowId: 1
            }),
            control = Neo.create(Component, {
                appName        : 'test-app',
                parentComponent: parent,
                parentId       : 'document.body',
                theme          : 'neo-theme-neo-dark',
                windowId       : 1
            });

        try {
            expect(control.parent, 'focus ancestry still resolves through the logical owner').toBe(parent);
            expect(control.cls, 'CSS inheritance cannot cross the distinct document.body edge')
                .toContain('neo-theme-neo-dark');

            control.theme = 'neo-theme-neo-light';

            expect(control.cls).toContain('neo-theme-neo-light');
            expect(control.cls).not.toContain('neo-theme-neo-dark')
        } finally {
            control.destroy();
            parent.destroy()
        }
    });

    test('a toolbar with no declared theme carries its ancestor theme at creation and follows ancestor switches', async () => {
        const
            ancestor   = Neo.create(ThemeAncestor, {theme: 'neo-theme-neo-dark'}),
            owner      = Neo.create(ThemeOwner, {ancestor}),
            plugin     = Neo.create(Overflow, {owner}),
            origCreate = Neo.create;
        let createdConfig;

        Neo.create = config => {
            createdConfig = config;
            return {destroy: () => {}, theme: config.theme}
        };

        try {
            plugin.syncControl([{text: 'Agents', iconCls: 'fa fa-users', index: 0}], {activeIndex: 0});

            expect(owner.theme, 'the toolbar fixture deliberately declares no own theme').toBe(null);
            expect(createdConfig.theme, 'the floating control resolves the nearest active ancestor theme')
                .toBe('neo-theme-neo-dark');

            ancestor.theme = 'neo-theme-neo-light';
            await Promise.resolve();

            expect(plugin.control.theme, 'an ancestor theme switch reaches the out-of-tree control')
                .toBe('neo-theme-neo-light')
        } finally {
            Neo.create = origCreate;
            plugin.destroy();
            owner.destroy();
            ancestor.destroy()
        }
    });

    test('a hidden tab\'s menu item keeps its header\'s route policy: replace, merge, or none', () => {
        const
            ancestor     = Neo.create(ThemeAncestor, {theme: 'neo-theme-neo-dark'}),
            owner        = Neo.create(ThemeOwner, {ancestor}),
            plugin       = Neo.create(Overflow, {owner}),
            tabContainer = {activeIndex: 0},
            edited       = [],
            origCreate   = Neo.create,
            origEdit     = Neo.Main.editRoute;
        let createdConfig;

        Neo.create = config => {
            createdConfig = config;
            return {destroy: () => {}, theme: config.theme}
        };
        Neo.Main.editRoute = route => edited.push(route);

        try {
            plugin.syncControl([
                {text: 'Videos', iconCls: 'fab fa-youtube', index: 6, route: '/news/videos'},
                {text: 'Table',  iconCls: 'fa fa-table',    index: 5, route: 'mainview=table', editRoute: true},
                {text: 'Agents', iconCls: 'fa fa-users',    index: 4}
            ], tabContainer);

            const [routed, merged, plain] = createdConfig.menu.items;

            expect(routed.route, 'Neo.menu.List replaces the hash with a record route after its handler').toBe('/news/videos');
            expect(merged.route, 'an editRoute item hands menu.List no route, so nothing overwrites the hash').toBe(null);
            expect(plain.route, 'a tab without a route keeps the activeIndex-only selection').toBeUndefined();

            merged.handler();
            expect(tabContainer.activeIndex).toBe(5);
            expect(edited, 'the editRoute item merges its fields like its header').toEqual(['mainview=table']);

            routed.handler();
            plain.handler();
            expect(edited, 'neither the replacing nor the unrouted item edits the hash').toHaveLength(1);
            expect(tabContainer.activeIndex).toBe(4)
        } finally {
            Neo.create         = origCreate;
            Neo.Main.editRoute = origEdit;
            plugin.destroy();
            owner.destroy();
            ancestor.destroy()
        }
    });

    test('error → success: a failed measure pass releases the latch so the very next pass measures cleanly (no freeze)', async () => {
        // A `shouldThrow` latch controls WHICH pass fails, so the create-time auto-project (onOwnerMounted)
        // settles cleanly first and only the pass we choose throws.
        let   shouldThrow = false;
        const plugin      = createPlugin(async ids => {
            if (shouldThrow) { shouldThrow = false; throw new Error('transient measure failure') }
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]
        });
        await new Promise(resolve => setTimeout(resolve, 0)); // auto-project settles (no throw)

        // Pass 1 surfaces the defect via console.error against the live owner — silence it; the point
        // of THIS test is that the failure does not freeze future passes.
        const orig = console.error;
        console.error = () => {};

        try {
            shouldThrow = true;
            await plugin.project(true).catch(() => {}); // pass 1: getLayoutRect throws → caught, latch released
            expect(plugin.measuring, 'the latch is released after the failed pass').toBe(false);
            await plugin.project(true);                 // pass 2: measures + applies cleanly
        } finally {
            console.error = orig
        }

        expect(plugin.measuring, 'the recovered pass also releases the latch — nothing is frozen').toBe(false)
    });

    test('recreation: after an all-fit teardown, a subsequent overflow enters the CREATE branch (fresh instance, not a reused reference)', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0)); // settle the create-time auto-project

        plugin.control = {destroy: () => {}};
        plugin.syncControl([], {activeIndex: 0}); // all-fit → teardown
        expect(plugin.control, 'torn down on all-fit').toBe(null);

        // A subsequent overflow must BUILD a fresh instance (the create branch), not reuse a reference. In
        // unit mode the real button.Base + menu.List construction needs `Neo.get` (unavailable here), so spy
        // `Neo.create` to assert the create is invoked + assigned rather than exercise full construction.
        const origCreate = Neo.create;
        let   createdConfig;
        Neo.create = config => {
            createdConfig = config;
            return {ntype: 'button', destroy: () => {}}
        };
        try {
            plugin.syncControl([{text: 'Agents', iconCls: 'fa fa-users', index: 0}], {activeIndex: 0})
        } finally {
            Neo.create = origCreate
        }

        expect(createdConfig, 'a subsequent overflow builds a fresh control via Neo.create').toBeTruthy();
        expect(createdConfig.theme, 'the body-mounted control owns the source toolbar theme')
            .toBe('neo-theme-neo-dark');
        expect(createdConfig.menu.cls, 'the generated menu exposes one app-neutral skin hook')
            .toEqual(['neo-tab-overflow-menu']);
        expect(createdConfig.menu.items, 'the menu config retains the exact hidden-tab projection')
            .toHaveLength(1);
        expect(createdConfig.parentComponent, 'the floating control keeps logical toolbar ancestry')
            .toBe(plugin.owner);
        expect(createdConfig.vdom['aria-label']).toBe('More tabs');
        expect(plugin.control, 'and assigns the fresh instance as the new control').not.toBeNull()
    });

    test('an action without a box (not mounted yet, or collapsed) never moves the rail to the owner edge (#19544)', async () => {
        // After a header drag, the drain pass runs while the focus-returned contextual actions have items but no
        // DOM yet: their rects are all zeros. Read as the rail's start, x=0 withheld every unprotected tab for a pass.
        const pending = {hidden: false, id: 'action-pending'},
              mounted = {hidden: false, id: 'action-mounted'};
        let   pendingRect = {height: 0, left: 0, top: 0, width: 0, x: 0, y: 0};

        const plugin = createPlugin(async ids => ids.map(id => id === 'tab-overflow-test-owner'
            ? {height: 30, left: 0, top: 0, width: 772, x: 0, y: 0}
            : id === pending.id
                ? pendingRect
                : id === mounted.id
                    ? {height: 20, left: 692, top: 0, width: 20, x: 692, y: 0}
                    : {height: 30, width: 70}));

        await new Promise(resolve => setTimeout(resolve, 0));

        let split;
        plugin.applySplit = (hidden, buttons, tabContainer, activeCap) => {
            split = {activeCap, hidden}
        };

        plugin.owner.getActionItems = () => [pending, mounted];
        plugin.naturalWidths         = {b1: 110, b2: 110};
        await plugin.project(false);

        expect(split.hidden, 'the mounted action at x=692 names the rail: both tabs fit').toEqual([]);

        plugin.owner.getActionItems = () => [pending];
        await plugin.project(false);

        expect(split.hidden, 'with no laid-out action the owner width is the extent').toEqual([]);

        // Control: once the same action has its box at the owner's edge, the rail really does start there.
        pendingRect                 = {height: 20, left: 0, top: 0, width: 20, x: 0, y: 0};
        plugin.owner.getActionItems = () => [pending, mounted];
        await plugin.project(false);

        expect(split.hidden, 'a laid-out action at x=0 is a real zero extent: only the active tab survives').toEqual(['b2']);
    });

    test('main-axis geometry reserves actions and maps all four toolbar orientations', async () => {
        const action  = {hidden: false, id: 'action-1'};
        let   actionX = 200,
            actionY  = 240;

        const plugin = createPlugin(async ids => ids.map(id => id === 'tab-overflow-test-owner'
            ? {height: 300, left: 0, top: 0, width: 240, x: 0, y: 0}
            : id === action.id
                ? {height: 20, left: actionX, top: actionY, width: 20, x: actionX, y: actionY}
                : {height: 130, width: 110}));

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.getActionItems = () => [action];

        const geometry = {
            bottom: {actionAlign: 'r0-l0', dimension: 'width',  maxSize: 'maxWidth',  ownerAlign: 'r0-r0'},
            left  : {actionAlign: 'b0-t0', dimension: 'height', maxSize: 'maxHeight', ownerAlign: 'b0-b0'},
            right : {actionAlign: 'b0-t0', dimension: 'height', maxSize: 'maxHeight', ownerAlign: 'b0-b0'},
            top   : {actionAlign: 'r0-l0', dimension: 'width',  maxSize: 'maxWidth',  ownerAlign: 'r0-r0'}
        };

        Object.entries(geometry).forEach(([dock, expected]) => {
            plugin.owner.dock = dock;
            expect(plugin.getMainAxisConfig()).toEqual(expected);
            expect(plugin.getControlAlign()).toEqual({edgeAlign: expected.actionAlign, target: action.id})
        });

        let split;
        plugin.applySplit = (hidden, buttons, tabContainer, activeCap) => {
            split = {activeCap, hidden}
        };

        plugin.owner.dock = 'top';
        plugin.naturalWidths = {b1: 110, b2: 110};
        await plugin.project(false);

        expect(split.hidden, 'the first action starts at x=200 despite its 20px width').toEqual(['b2']);
        expect(split.activeCap).toMatchObject({maxSize: 'maxWidth', usable: 160});

        actionX             = 300;
        plugin.naturalWidths = {b1: 120, b2: 120};
        await plugin.project(false);

        expect(split.hidden, 'a tab-pushed action rail cannot enlarge the toolbar extent').toEqual(['b2']);
        expect(split.activeCap, 'the rendered action width bounds the pushed coordinate to the owner')
            .toMatchObject({maxSize: 'maxWidth', usable: 180});

        actionX              = 200;
        plugin.naturalWidths = {b1: 110, b2: 110};

        const bothButtons = plugin.owner.items;
        plugin.owner.items = [bothButtons[0]];
        plugin.naturalWidths = {b1: 230};
        await plugin.project(false);

        expect(split.hidden, 'one over-wide active tab stays visible without creating a menu').toEqual([]);
        expect(split.activeCap, 'the action boundary still caps that sole tab')
            .toMatchObject({maxSize: 'maxWidth', usable: 200});

        plugin.owner.items = bothButtons;

        plugin.owner.dock = 'right';
        plugin.naturalWidths = {b1: 130, b2: 130};
        await plugin.project(false);

        expect(split.hidden, 'the first action starts at y=240 despite its 20px height').toEqual(['b2']);
        expect(split.activeCap).toMatchObject({maxSize: 'maxHeight', usable: 200});

        action.hidden = true;
        expect(plugin.getControlAlign(), 'consumer-hidden actions do not reserve or anchor the control')
            .toEqual({edgeAlign: 'b0-b0', target: plugin.owner.id});

        action.hideMode = 'visibility';
        expect(plugin.getControlAlign(), 'visibility-hidden actions keep their reserved boundary')
            .toEqual({edgeAlign: 'b0-t0', target: action.id})
    });

    // ---- the projection must not remove the node that holds focus ----

    /**
     * A tab button fixture with the DOM seams `applySplit` writes through.
     * @param {String} id
     * @returns {Object}
     */
    const focusableTab = id => ({
        addedCls: [],
        hidden  : false,
        id,
        addCls(cls) { this.addedCls.push(cls) },
        removeCls(cls) { this.addedCls = this.addedCls.filter(entry => entry !== cls) },
        show() { this.hidden = false }
    });

    const threeTabPlugin = async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 300, left: 0, top: 0, width: 300, x: 0, y: 0}]
            : ids.slice(1).map(() => ({height: 20, width: 110})));

        await new Promise(resolve => setTimeout(resolve, 0));

        // 3 x 110 against a 300 extent with the historic 40px control reservation → usable 260, so a and
        // b pack (220) and c is the first non-fit. activeIndex 0 → b1 is active, so the tab under test is
        // never the active one.
        plugin.owner.items = [focusableTab('b1'), focusableTab('b2'), focusableTab('b3')];

        // The control itself is not what these arms are about, and instantiating the real floating Button
        // leaks async theme/vdom work that reaches `Neo.get` — a namespace seam this spec never loads (every
        // arm that runs a real projection here stubs applySplit for the same reason). The partition, the hide
        // pass and the cap ledger all stay real; only the embodiment is stubbed.
        plugin.syncControl = () => {};

        return plugin
    };

    test('a FOCUSED non-active tab keeps its DOM node through the projection', async () => {
        const plugin = await threeTabPlugin();

        plugin.naturalWidths = {b1: 110, b2: 110, b3: 110};

        // The defect: withholding b3 sets hidden → removeDom, the browser moves focus to the body, and
        // the tab container's containsFocus drops — which withdraws the header's gated actions.
        plugin.owner.items[2].containsFocus = true;

        await plugin.project(false);

        expect(plugin.owner.items[2].hidden, 'the node that holds focus must survive the projection')
            .toBeFalsy();
        expect(plugin.owner.items[1].hidden, 'and the protection is real: a tab is withheld to make room')
            .toBe(true)
    });

    test('the same projection WITHOUT focus still withholds the trailing tab', async () => {
        const plugin = await threeTabPlugin();

        plugin.naturalWidths = {b1: 110, b2: 110, b3: 110};

        await plugin.project(false);

        // The control: nothing is focused, so the partition must be the ordinary one. Without this the
        // arm above could pass for a projection that simply stopped withholding anything.
        expect(plugin.owner.items[2].hidden, 'an unfocused trailing tab is withheld as before').toBe(true);
        expect(plugin.owner.items[1].hidden).toBeFalsy()
    });

    test('a protected FOCUSED tab wider than the usable extent is capped, not underlapped', async () => {
        const plugin = await threeTabPlugin();

        // b3 is surfaced by the focus protection and is wider than the whole strip. The degenerate cap
        // exists so every geometry derived from a surfaced button (the per-button indicator, the strip's
        // crossfade indicator, the label) ends where the control begins — it used to gate on the ACTIVE
        // button alone, so a protected focused tab would have underlapped the control.
        plugin.naturalWidths = {b1: 110, b2: 110, b3: 300};
        plugin.owner.items[2].containsFocus = true;

        await plugin.project(false);

        const capped = plugin.owner.items[2];

        expect(capped.hidden, 'the over-wide focused tab is surfaced, not withheld').toBeFalsy();
        expect(capped.addedCls, 'a protected button takes the cap ownership class').toContain('neo-tab-overflow-capped');
        expect(capped.maxWidth, 'and its box is bounded by the usable extent').toBeGreaterThan(0);
        expect(capped.maxWidth).toBeLessThan(300)
    });

    test('the cap is RETIRED when the focused tab is no longer protected', async () => {
        const plugin = await threeTabPlugin();

        plugin.naturalWidths = {b1: 110, b2: 110, b3: 300};
        plugin.owner.items[2].containsFocus = true;

        await plugin.project(false);

        const capped = plugin.owner.items[2];

        expect(capped.addedCls).toContain('neo-tab-overflow-capped');

        // Focus moves to the active tab: b3 is no longer protected, so the cap ownership must be handed
        // back — a ledger entry left behind would authorize a maxWidth write nothing can restore.
        plugin.owner.items[2].containsFocus = false;
        plugin.owner.items[0].containsFocus = true;
        plugin.naturalWidths                        = {b1: 110, b2: 110, b3: 60};

        await plugin.project(false);

        expect(plugin.owner.items[2].addedCls, 'the cap ownership is retired, not leaked').not.toContain('neo-tab-overflow-capped')
    });

    test('a dock-axis change defers recapture to the post-render owner resize', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
            : [{height: 20, width: 20}, {height: 20, width: 20}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        let recapture;
        plugin.project = value => {recapture = value};
        plugin.dockRecapturePending = true;

        plugin.onResize();

        expect(recapture, 'the rendered resize recaptures the new main-axis tab extents').toBe(true);
        expect(plugin.dockRecapturePending).toBe(false);

        plugin.onResize();
        expect(recapture, 'later ordinary resizes return to extent-only projection').toBe(false);

        plugin.destroy()
    });

    test('a projection requested during tab sorting queues until the stable snapshot is released', async () => {
        let measureCalls = 0,
            releaseDrag;

        const plugin = createPlugin(async ids => {
            measureCalls++;
            return ids[0] === 'tab-overflow-test-owner'
                ? [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
                : [{height: 20, width: 20}, {height: 20, width: 20}]
        });

        await new Promise(resolve => setTimeout(resolve, 0));

        const beforeDragMeasures = measureCalls;

        plugin.owner.sortZone = {
            dragEndActive: false,
            startIndex   : 1,
            on(eventName, fn, scope) {
                eventName === 'dragEnd' && (releaseDrag = () => fn.call(scope))
            },
            un() {}
        };

        await plugin.project(false);

        expect(measureCalls, 'held geometry performs no new DOM measurement').toBe(beforeDragMeasures);
        expect(plugin.sortDragProjectionQueued).toBe(true);
        expect(plugin.sortDragRecaptureQueued).toBe(false);

        plugin.owner.sortZone.dragEndActive = true;
        plugin.owner.sortZone.startIndex    = -1;
        releaseDrag();

        // A tab mutation arrives in the terminal gap. Its recapture intent must join the already
        // scheduled drain rather than being stranded behind the consumed dragEnd event.
        await plugin.project(true);
        expect(plugin.sortDragRecaptureQueued, 'the terminal-gap recapture remains sticky').toBe(true);

        // Dock post-cleanup can keep the latch beyond the first timer task.
        setTimeout(() => {plugin.owner.sortZone.dragEndActive = false}, 25);
        await new Promise(resolve => setTimeout(resolve, 60));

        expect(measureCalls, 'one projection drains after the terminal').toBeGreaterThan(beforeDragMeasures);
        expect(plugin.sortDragProjectionQueued).toBe(false);
        expect(plugin.sortDragRecaptureQueued).toBe(false);

        plugin.destroy()
    });

    test('a leftover position:absolute residue caps its deferral retries and completes projection instead of wedging the strip (#20081)', async () => {
        let measureCalls = 0;

        const plugin = createPlugin(async ids => {
            measureCalls++;
            return ids[0] === 'tab-overflow-test-owner'
                ? [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
                : [{height: 20, width: 20}, {height: 20, width: 20}]
        });

        await new Promise(resolve => setTimeout(resolve, 0));

        const beforeFrozenMeasures = measureCalls;

        // Simulate a leaked `wrapperStyle.position === 'absolute'` residue with no active local SortZone latch.
        plugin.owner.items[0].wrapperStyle = {position: 'absolute'};
        plugin.owner.sortZone = {
            dragEndActive      : false,
            sortSnapshotPending: false,
            startIndex         : -1,
            on() {},
            un() {}
        };

        await plugin.project(false);

        expect(plugin.sortDragProjectionQueued, 'initial call defers briefly in case a cross-zone drop is settling').toBe(true);
        expect(measureCalls, 'deferred while within the retry budget').toBe(beforeFrozenMeasures);

        // Wait past maxSortDragFrozenRetries (5 * 10ms = 50ms): the retry cap must release the projection.
        await new Promise(resolve => setTimeout(resolve, 90));

        expect(plugin.sortDragFrozenRetries, 'retry counter reached the cap').toBe(plugin.maxSortDragFrozenRetries);
        expect(plugin.sortDragProjectionQueued, 'queued projection drained once the retry cap was reached').toBe(false);
        expect(measureCalls, 'the strip projected instead of wedging forever').toBe(beforeFrozenMeasures + 1);

        // A subsequent projection while the residue remains must proceed immediately without re-deferring.
        await plugin.project(false);
        expect(plugin.sortDragProjectionQueued, 'exhausted budget does not re-queue on stale residue').toBe(false);
        expect(measureCalls, 'subsequent projection runs immediately').toBe(beforeFrozenMeasures + 2);

        // Once the style residue clears, the retry budget resets for future gestures.
        plugin.owner.items[0].wrapperStyle = {};
        expect(plugin.hasFrozenDragButton()).toBe(false);
        expect(plugin.sortDragFrozenRetries, 'clearing position:absolute resets the retry counter').toBe(0);

        plugin.destroy()
    });

    test('an in-flight measurement hands off when a sort snapshot begins before applySplit', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
            : [{height: 20, width: 20}, {height: 20, width: 20}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        let applyCalls = 0,
            releaseDrag,
            releaseMeasure,
            signalMeasure;

        const measureStarted = new Promise(resolve => {signalMeasure = resolve}),
              measureGate    = new Promise(resolve => {releaseMeasure = resolve});

        plugin.naturalWidths = {b1: 20, b2: 20};
        plugin.applySplit = () => {applyCalls++};
        plugin.owner.sortZone = {
            dragEndActive: false,
            startIndex   : -1,
            on(eventName, fn, scope) {
                eventName === 'dragEnd' && (releaseDrag = () => fn.call(scope))
            },
            un() {}
        };
        plugin.owner.getLayoutRect = async () => {
            signalMeasure();
            await measureGate;
            return [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
        };

        const projection = plugin.project(false);

        await measureStarted;
        plugin.owner.sortZone.startIndex = 1;
        releaseMeasure();
        await projection;

        expect(applyCalls, 'a pre-drag measurement cannot mutate beneath the new snapshot').toBe(0);
        expect(plugin.sortDragProjectionQueued).toBe(true);

        plugin.owner.sortZone.dragEndActive = true;
        plugin.owner.sortZone.startIndex    = -1;
        releaseDrag();
        setTimeout(() => {plugin.owner.sortZone.dragEndActive = false}, 15);
        await new Promise(resolve => setTimeout(resolve, 40));

        expect(applyCalls, 'the handed-off projection drains once after the terminal').toBe(1);

        plugin.destroy()
    });

    test('snapshot preparation waits for an in-flight recapture to restore its final split', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 25, left: 0, top: 0, width: 1000, x: 0, y: 0}]
            : [{height: 20, width: 50}, {height: 20, width: 50}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        let releaseUpdate,
            signalUpdate;

        const updateStarted = new Promise(resolve => {signalUpdate = resolve}),
              updateGate    = new Promise(resolve => {releaseUpdate = resolve}),
              makeButton    = (id, hidden=false) => ({
                  cls     : [],
                  hidden,
                  id,
                  maxWidth: null,
                  vdom    : hidden ? {removeDom: true} : {},
                  addCls(value) { !this.cls.includes(value) && this.cls.push(value) },
                  removeCls(value) { this.cls = this.cls.filter(item => item !== value) },
                  setSilent(values) { Object.assign(this, values) },
                  show() {
                      this.hidden = false;
                      delete this.vdom.removeDom
                  }
              }),
              buttons = [makeButton('b1'), makeButton('b2', true)];

        plugin.owner.items = buttons;
        plugin.owner.getLayoutRect = async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 25, left: 0, top: 0, width: 70, x: 0, y: 0}]
            : [{height: 20, width: 50}, {height: 20, width: 50}];
        plugin.owner.promiseUpdate = async () => {
            signalUpdate();
            await updateGate
        };
        plugin.owner.update = () => {};
        // b2 has no cached width, so the recapture has to restore it for its measure window.
        plugin.naturalWidths = {b1: 50};
        plugin.syncControl = () => {};

        const recapture = plugin.project(true);

        await updateStarted;
        expect(buttons[1].hidden, 'recapture temporarily restores the uncached hidden tab').toBe(false);

        plugin.owner.sortZone = {
            dragEndActive      : false,
            sortSnapshotPending: true,
            startIndex         : -1,
            on() {},
            un() {}
        };

        const idle = plugin.whenProjectionIdle();

        releaseUpdate();
        await recapture;
        await idle;

        expect(buttons[1].hidden,
            'the restoring split commits before snapshot preparation is released').toBe(true);
        expect(plugin.sortDragProjectionQueued).toBe(false);

        plugin.owner.sortZone.sortSnapshotPending = false;
        plugin.destroy()
    });

    test('a recapture keeps a withheld tab with a cached width out of the strip and keeps its width', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 70, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 0, width: 0}]),
              updates = [],
              b2      = {cls: [], hidden: true, id: 'b2', maxWidth: null, vdom: {removeDom: true},
                  addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }};

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [{cls: [], hidden: false, id: 'b1', maxWidth: null, vdom: {},
            addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }}, b2];
        plugin.owner.promiseUpdate = async () => { updates.push(b2.hidden) };
        plugin.owner.update        = () => {};
        plugin.naturalWidths       = {b1: 50, b2: 80};
        plugin.naturalWidthLabels  = {b1: Overflow.labelOf(plugin.owner.items[0]), b2: Overflow.labelOf(b2)};
        plugin.syncControl         = () => {};

        await plugin.project(true);

        expect(updates, 'no update ever showed the withheld tab').not.toContain(false);
        expect(b2.vdom.removeDom, 'the withheld tab never left its removed state').toBe(true);
        expect(plugin.naturalWidths.b2, 'its cached width survives the recapture').toBe(80);
        plugin.destroy()
    });

    test('a recapture measures a withheld tab again once its label changed', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 70, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 20, width: 120}]),
              updates = [],
              b2      = {cls: [], hidden: true, id: 'b2', maxWidth: null, text: 'renamed', vdom: {removeDom: true},
                  addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }};

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [{cls: [], hidden: false, id: 'b1', maxWidth: null, vdom: {},
            addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }}, b2];
        plugin.owner.promiseUpdate = async () => { updates.push(b2.hidden) };
        plugin.owner.update        = () => {};
        plugin.naturalWidths       = {b1: 50, b2: 80};
        plugin.naturalWidthLabels  = {b1: Overflow.labelOf(plugin.owner.items[0]), b2: Overflow.labelOf({text: 'original'})};
        plugin.syncControl         = () => {};

        await plugin.project(true);

        expect(updates, 'the renamed withheld tab was restored for its measure window').toContain(false);
        expect(plugin.naturalWidths.b2, 'its width is measured under the new label').toBe(120);
        plugin.destroy()
    });

    test('a recapture measures a withheld tab again once it got a badge', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 70, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 20, width: 120}]),
              b2      = {badgeText: '3', cls: [], hidden: true, id: 'b2', maxWidth: null, text: 'same', vdom: {removeDom: true},
                  addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }};

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [{cls: [], hidden: false, id: 'b1', maxWidth: null, vdom: {},
            addCls() {}, removeCls() {}, setSilent(values) { Object.assign(this, values) }}, b2];
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        plugin.naturalWidths       = {b1: 50, b2: 80};
        plugin.naturalWidthLabels  = {b1: Overflow.labelOf(plugin.owner.items[0]), b2: Overflow.labelOf({text: 'same'})};
        plugin.syncControl         = () => {};

        await plugin.project(true);

        expect(plugin.naturalWidths.b2, 'its width is measured with the badge in its row').toBe(120);
        plugin.destroy()
    });

    test('an extent-only pass returns a withheld tab whose label got shorter to the bar', async () => {
        const makeButton = (id, hidden) => ({
            cls     : [],
            hidden,
            id,
            maxWidth: null,
            vdom    : hidden ? {removeDom: true} : {},
            addCls(value) { !this.cls.includes(value) && this.cls.push(value) },
            removeCls(value) { this.cls = this.cls.filter(item => item !== value) },
            setSilent(values) { Object.assign(this, values) },
            show() {
                this.hidden = false;
                delete this.vdom.removeDom
            }
        });

        // Everything fits while the plugin mounts, so the construct pass caches an all-fit split
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 25, left: 0, top: 0, width: 1000, x: 0, y: 0}]
            : [{height: 20, width: 50}, {height: 20, width: 50}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [makeButton('b1', false), makeButton('b2', true)];
        plugin.owner.getLayoutRect = async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 25, left: 0, top: 0, width: 110, x: 0, y: 0}]
            : [{height: 20, width: 50}, {height: 20, width: 50}];
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        // The cache was measured under the tab's LONG label; its text since got shorter
        plugin.naturalWidths      = {b1: 50, b2: 120};
        plugin.naturalWidthLabels = {b1: Overflow.labelOf({text: 'Orders'}), b2: Overflow.labelOf({text: 'long name'})};
        plugin.syncControl        = () => {};

        plugin.owner.items[0].text = 'Orders';
        plugin.owner.items[1].text = 'Invoices';

        await plugin.project(false); // onResize() semantics: no recapture flag, no tab-set change

        expect(plugin.naturalWidths.b2, 'the stale width is replaced by the measured one').toBe(50);
        expect(plugin.owner.items[1].hidden, 'the tab that fits again returns to the bar').toBe(false);
        plugin.destroy()
    });

    test('labelOf includes the close mark of a closable tab', () => {
        expect(Overflow.labelOf({text: 'Account'}))
            .not.toBe(Overflow.labelOf({closable: true, text: 'Account'}))
    });

    test('a tab label config change starts a pass, and a departed tab releases its observers', async () => {
        const b1     = Neo.create(ReactiveTabButton, {id: 'label-b1', text: 'Orders'}),
              b2     = Neo.create(ReactiveTabButton, {id: 'label-b2', text: 'Invoices'}),
              plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 1000, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 20, width: 50}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items = [b1, b2];
        plugin.syncControl = () => {};
        plugin.observeTabButtons();
        await plugin.whenProjectionIdle();

        b2.badgeText = '7';
        await expect.poll(() => plugin.naturalWidthLabels?.[b2.id],
            'the badge change re-measured the tab under its new label, without a resize or a tab-set change')
            .toBe(Overflow.labelOf({badgeText: '7', text: 'Invoices'}));

        plugin.owner.items = [b1];
        plugin.observeTabButtons(); // the tab-set change that removes b2 releases its observers

        const passes = [];
        plugin.project = recapture => passes.push(recapture);

        b2.badgeText = '9';
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(passes, 'a departed tab no longer starts passes').toEqual([]);
        plugin.destroy()
    });

    test('a withheld tab whose label shortens still returns to the bar although its promiseUpdate parks while unmounted', async () => {
        const b1     = Neo.create(ReactiveTabButton, {id: 'b1', text: 'Orders'}),
              b2     = Neo.create(WithheldTabButton, {hidden: true, id: 'b2', text: 'long name', vdom: {removeDom: true}}),
              plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 200, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 20, width: 50}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [b1, b2];
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        plugin.syncControl         = () => {};
        // The cached split withheld b2 under its LONG label; the label since got shorter
        plugin.naturalWidths       = {b1: 50, b2: 120};
        plugin.naturalWidthLabels  = {b1: Overflow.labelOf(b1), b2: Overflow.labelOf({text: 'long name'})};

        plugin.observeTabButtons();

        b2.text = 'Invoices'; // withheld + unmounted: a real component's promiseUpdate parks on mountedPromise

        await expect.poll(() => plugin.naturalWidths?.b2,
            'the shortened tab is measured under its new label').toBe(50);
        await expect.poll(() => b2.hidden,
            'and it returns to the bar without an unrelated resize').toBe(false);
        plugin.destroy()
    });

    test('a visible tab growing its label pushes an overflowing sibling into hidden without a resize or a tab-set change', async () => {
        const b1     = Neo.create(WithheldTabButton, {id: 'b1', text: 'Orders'}),
              b2     = Neo.create(WithheldTabButton, {id: 'b2', text: 'Invoices'}),
              plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 110, x: 0, y: 0}]
                  : ids.map(id => id === 'b1' && b1.text === 'Quarterly invoices overview'
                      ? {height: 20, width: 150}
                      : {height: 20, width: 30}));

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [b1, b2];
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        plugin.syncControl         = () => {};
        plugin.observeTabButtons();

        await plugin.whenProjectionIdle();

        expect(b2.hidden, 'control: both tabs fit before the label grows').toBe(false);

        b1.text = 'Quarterly invoices overview'; // grows without a resize or a tab-set change

        await expect.poll(() => b2.hidden, 'the grown tab pushes its sibling behind the control').toBe(true);
        plugin.destroy()
    });

    test('an activation pass re-measures a withheld tab under the badge it received while hidden', async () => {
        const b1     = Neo.create(ReactiveTabButton, {id: 'b1', text: 'Orders'}),
              b2     = Neo.create(WithheldTabButton, {hidden: true, id: 'b2', text: 'Invoices', vdom: {removeDom: true}}),
              plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
                  ? [{height: 25, left: 0, top: 0, width: 110, x: 0, y: 0}]
                  : [{height: 20, width: 50}, {height: 20, width: 120}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.owner.items         = [b1, b2];
        plugin.owner.promiseUpdate = async () => {};
        plugin.owner.update        = () => {};
        plugin.syncControl         = () => {};
        plugin.naturalWidths       = {b1: 50, b2: 80};
        plugin.naturalWidthLabels  = {b1: Overflow.labelOf(b1), b2: Overflow.labelOf({text: 'Invoices'})};

        // While withheld, the tab receives a badge — no resize, no tab-set change
        b2.badgeText = '12';

        // The user activates the withheld tab from the overflow menu: an extent-only pass
        plugin.owner.parent.activeIndex = 1;
        plugin.onActiveIndexChange();

        await expect.poll(() => plugin.naturalWidthLabels?.b2,
            'the activation pass measured the tab under its new badged label').toBe(
            Overflow.labelOf({badgeText: '12', text: 'Invoices'}));
        expect(plugin.naturalWidths.b2, 'and the measurement carries the badge\'s width').toBe(120);
        await expect.poll(() => b2.hidden,
            'active-never-hidden surfaces the newly active tab').toBe(false);
        expect(b2.cls, 'the over-wide active tab takes the cap ownership class')
            .toContain('neo-tab-overflow-capped');
        plugin.destroy()
    });

    test('destroy releases projection-idle waiters without a dead-owner snapshot callback', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner'
            ? [{height: 300, left: 0, top: 0, width: 1000, x: 0, y: 0}]
            : [{height: 20, width: 20}, {height: 20, width: 20}]);

        await new Promise(resolve => setTimeout(resolve, 0));

        plugin.measuring = true;
        const waiter = plugin.whenProjectionIdle();

        plugin.destroy();
        await waiter;

        expect(plugin.isDestroyed).toBe(true);
        expect(() => plugin.onSortSnapshotReady()).not.toThrow()
    });

    test('re-arm: a transiently unmounted control re-mounts on the next sync — once, latched, aligned after the mount lands (#16434)', async () => {
        // A floating control mounts once at create. A transient unmount (a re-projection wave,
        // a tour reset) previously ratcheted into a permanent wedge: the update branch only
        // mutated menu items on the unmounted instance, and no path ever re-attempted the
        // mount. The re-arm makes the surface self-healing; this pins its full lifecycle.
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        const hiddenMeta = [{text: 'Agents', iconCls: 'fa fa-users', index: 0}];

        let aligned     = 0,
            initCalls   = 0,
            initArg     = null,
            resolveInit = null;

        plugin.control = {
            isDestroyed        : false,
            isVnodeInitializing: false,
            menuList           : {items: []},
            mounted            : false,
            alignTo() {
                aligned++
            },
            initVnode(mount) {
                initCalls++;
                initArg = mount;
                return new Promise(resolve => {
                    resolveInit = resolve
                })
            }
        };

        plugin.syncControl(hiddenMeta, {activeIndex: 0});

        expect(initCalls, 'the unmounted control gets exactly one re-mount attempt').toBe(1);
        expect(initArg, 'the re-attempt is a mounting initVnode').toBe(true);
        expect(plugin.remountArming, 'the latch holds while the attempt is in flight').toBe(true);
        expect(aligned, 'no align before the mount lands').toBe(0);

        // A second sync during the in-flight attempt must not double-arm.
        plugin.syncControl(hiddenMeta, {activeIndex: 0});
        expect(initCalls, 'the latch bounds the re-arm to one in-flight attempt').toBe(1);

        // The mount lands: the chained align fires once, the latch releases.
        plugin.control.mounted = true;
        resolveInit();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(aligned, 'the re-mounted control is re-pinned to the owner edge').toBe(1);
        expect(plugin.remountArming, 'the latch releases after settlement').toBe(false);

        // A mounted control takes the ordinary update path: no re-arm churn, sync-time re-align only.
        plugin.syncControl(hiddenMeta, {activeIndex: 0});
        expect(initCalls, 'a mounted control is never re-armed').toBe(1);
        expect(aligned, 'the ordinary sync-time re-align fires for the mounted control').toBe(2)
    });

    test('re-arm skips a control whose own initVnode is still in flight (#16434)', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        let initCalls = 0;

        plugin.control = {
            isDestroyed        : false,
            isVnodeInitializing: true,
            menuList           : {items: []},
            mounted            : false,
            alignTo() {},
            initVnode() {
                initCalls++;
                return Promise.resolve()
            }
        };

        plugin.syncControl([{text: 'Agents', iconCls: 'fa fa-users', index: 0}], {activeIndex: 0});

        expect(initCalls, 'a first mount already in flight is never doubled').toBe(0);
        expect(plugin.remountArming, 'the latch stays untouched').toBe(false)
    });

    test('initial floating mount remains single while themes are loading and a retired control cannot displace its replacement', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        const worker   = Neo.currentWorker, callbacks = [], controls = [], originalCreate = Neo.create,
            originalOn = worker.on, originalCount = worker.countLoadingThemeFiles, originalMode = Neo.config.unitTestMode,
            hidden     = [{text: 'Agents', index: 0}], tab = {activeIndex: 0};
        worker.countLoadingThemeFiles = 1;
        worker.awaitsThemeFiles = () => true;
        worker.on = (event, callback) => {
            if (event === 'themeFilesArrived') callbacks.push(callback)
        };
        Neo.create = (config, ...args) => {
            if (!config?.cls?.includes('neo-tab-overflow-control')) return originalCreate(config, ...args);
            const control = originalCreate(Component, {appName: 'test-app', parentId: 'document.body', windowId: 1,
                autoMount: true});
            controls.push(control);
            if (config.autoInitVnode) control.initVnode();
            return control
        };

        try {
            Neo.config.unitTestMode = false;
            plugin.syncControl(hidden, tab);
            plugin.syncControl(hidden, tab);
            expect(callbacks, 'initial creation and repeated projection share one mount attempt').toHaveLength(1);

            const retired = plugin.control;
            plugin.syncControl([], tab);
            plugin.syncControl(hidden, tab);
            const replacement = plugin.control;
            expect(replacement).not.toBe(retired);
            expect(callbacks, 'replacement has its own one attempt').toHaveLength(2);
            Neo.config.unitTestMode = originalMode;
            worker.countLoadingThemeFiles = 0;
            callbacks[0]();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(plugin.control, 'settling the retired mount keeps the replacement').toBe(replacement);
            expect(retired.isDestroyed, 'the retired control is released after its mount settles').toBe(true)
        } finally {
            Neo.config.unitTestMode = originalMode;
            Neo.create = originalCreate;
            worker.on = originalOn;
            worker.countLoadingThemeFiles = originalCount;
            delete worker.awaitsThemeFiles;
            plugin.destroy();
            controls.forEach(control => !control.isDestroyed && control.destroy())
        }
    });

    test('retiring a floating control during insertion removes its late node without affecting its replacement', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));
        const originalCreate = Neo.create, controls = [], live = new Set(), hidden = [{text: 'Agents', index: 0}],
            tab              = {activeIndex: 0};
        Neo.create = (config, ...args) => {
            if (!config?.cls?.includes('neo-tab-overflow-control')) return originalCreate(config, ...args);
            const control = {
                id: `control-${controls.length}`, mounted: false, isVnodeInitializing: false, isDestroyed: false,
                addDomListeners() {}, alignTo() {},
                initVnode() {
                    this.attempts = (this.attempts || 0) + 1;
                    return new Promise(resolve => { this.land = () => { live.add(this.id); this.mounted = true; resolve() } })
                },
                destroy() { this.isDestroyed = true; live.delete(this.id) }
            };
            controls.push(control);
            if (config.autoInitVnode) control.initVnode();
            return control
        };

        try {
            plugin.syncControl(hidden, tab);
            const retired = plugin.control;
            plugin.syncControl(hidden, tab);
            expect(retired.attempts, 'a held initial insertion is not repeated').toBe(1);
            plugin.syncControl([], tab);
            plugin.syncControl(hidden, tab);
            const replacement = plugin.control;
            expect(replacement).not.toBe(retired);
            expect(replacement.attempts).toBe(1);
            retired.land();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(retired.isDestroyed).toBe(true);
            expect(live.has(retired.id), 'a retired insert leaves no orphan').toBe(false);
            expect(plugin.control).toBe(replacement);
            replacement.land();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect([...live]).toEqual([replacement.id])
        } finally {
            Neo.create = originalCreate;
            plugin.destroy()
        }
    });

    /**
     * @summary Replaces the floating control with a probe whose insert lands on demand, and records the
     * inserts that are live in the page.
     * @returns {{live: Set<String>, restore: Function}}
     */
    const mockFloatingControls = () => {
        const originalCreate = Neo.create, live = new Set();

        Neo.create = (config, ...args) => {
            if (!config?.cls?.includes('neo-tab-overflow-control')) return originalCreate(config, ...args);
            return {
                id: `control-${live.size}-${Math.random()}`, menu: config.menu, mounted: false, isVnodeInitializing: false, isDestroyed: false,
                addDomListeners() {}, alignTo() {},
                initVnode() {
                    return new Promise(resolve => {this.land = () => {live.add(this.id); this.mounted = true; resolve()}})
                },
                destroy() {this.isDestroyed = true; live.delete(this.id)}
            }
        };

        return {live, restore: () => {Neo.create = originalCreate}}
    };

    test('a toolbar that unmounts retires its floating control, landed or with its insert in flight', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));
        const {live, restore} = mockFloatingControls(), hidden = [{text: 'Agents', index: 0}], tab = {activeIndex: 0};

        try {
            plugin.syncControl(hidden, tab);
            const landed = plugin.control;
            landed.land();
            await new Promise(resolve => setTimeout(resolve, 0));
            plugin.owner.mounted = false;
            plugin.onOwnerUnmounted();
            expect(plugin.control).toBe(null);
            expect(landed.isDestroyed, 'a landed control goes with its toolbar').toBe(true);

            plugin.owner.mounted = true;
            plugin.syncControl(hidden, tab);
            const pending = plugin.control;
            plugin.owner.mounted = false;
            plugin.onOwnerUnmounted();
            expect(plugin.control).toBe(null);
            expect(pending.isDestroyed, 'an insert in flight is held until it settles').toBe(false);
            pending.land();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(pending.isDestroyed).toBe(true);
            expect([...live], 'no button outlives its toolbar').toEqual([])
        } finally {
            restore();
            plugin.destroy()
        }
    });

    test('a measurement that returns after its toolbar unmounted creates no control', async () => {
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));
        const {live, restore} = mockFloatingControls();

        // Buttons a split can be applied to, so only the toolbar's unmount can keep the control from being created
        plugin.owner.items = ['b1', 'b2'].map(id => ({id, text: id, hidden: false, vdom: {}, addCls() {}, removeCls() {}, show() {}}));

        // The bar overflows now, and the toolbar unmounts while the DOM round-trip is in flight
        plugin.owner.getLayoutRect = async ids => {
            plugin.owner.mounted = false;
            return ids[0] === 'tab-overflow-test-owner' ? [{width: 15}] : [{width: 10}, {width: 10}]
        };

        try {
            await plugin.project(true);
            expect(plugin.control, 'no split is applied for a toolbar that is gone').toBe(null);
            expect([...live]).toEqual([])
        } finally {
            restore();
            plugin.destroy()
        }
    });

    test('a toolbar whose mounted config turns false retires the floating control through the plugin', async () => {
        const {live, restore} = mockFloatingControls(),
              owner           = Neo.create(MountableToolbarOwner);

        owner.getLayoutRect = async ids => ids[0] === owner.id ? [{width: 1000}] : [{width: 10}, {width: 10}];

        const plugin = Neo.create(Overflow, {owner});

        try {
            await new Promise(resolve => setTimeout(resolve, 0));
            plugin.syncControl([{text: 'Agents', index: 0}], {activeIndex: 0});
            const control = plugin.control;
            control.land();
            await new Promise(resolve => setTimeout(resolve, 0));
            expect([...live]).toEqual([control.id]);

            owner.mounted = false;
            expect(plugin.control).toBe(null);
            expect([...live], 'unmounting the toolbar takes its button along').toEqual([]);

            // Mounted again on an overflowing bar, it projects afresh through plugin.Base's `mounted` subscription,
            // which also holds for this owner, mounted before the plugin attached
            owner.items         = ['b1', 'b2'].map(id => ({id, text: id, hidden: false, vdom: {}, addCls() {}, removeCls() {}, show() {}}));
            owner.getLayoutRect = async ids => ids[0] === owner.id ? [{width: 15}] : [{width: 10}, {width: 10}];
            owner.mounted       = true;
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(plugin.control, 'a fresh control, never the retired one').toBeTruthy();
            expect(plugin.control).not.toBe(control);
            expect(plugin.control.menu.items.map(item => item.text), 'its menu lists this bar\'s hidden tab').toEqual(['b2'])
        } finally {
            restore();
            plugin.destroy();
            owner.destroy()
        }
    });

    test('re-arm vs the REAL producer: a theme-file deferral holds the latch across syncs — no listener stacking (#16434)', async () => {
        // The deferred initVnode branch settles only when the re-entered attempt settles
        // (VdomLifecycle chains through the once-listener). The latch therefore spans the
        // WHOLE deferral: repeated syncs must not register overlapping themeFilesArrived
        // callbacks. Pre-repair the wrapper resolved early, the latch released, and every
        // sync stacked another listener (reviewer falsifier: registrations 1 → 2).
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        const
            hiddenMeta       = [{text: 'Agents', iconCls: 'fa fa-users', index: 0}],
            worker           = Neo.currentWorker,
            themeCallbacks   = [],
            originalOn       = worker.on,
            originalCount    = worker.countLoadingThemeFiles,
            originalUnitMode = Neo.config.unitTestMode,
            control          = Neo.create({
                module  : (await import('../../../../../src/component/Base.mjs')).default,
                appName : 'test-app',
                floating: true,
                parentId: 'document.body',
                windowId: 1
            });

        worker.on = (event, callback) => {
            (event === 'themeFilesArrived' || event?.themeFilesArrived) && themeCallbacks.push(
                typeof event === 'string' ? callback : event.themeFilesArrived
            )
        };
        worker.countLoadingThemeFiles = 1;
        worker.awaitsThemeFiles       = () => true;

        plugin.control = control;

        try {
            // The gate check reads config synchronously at call time: expose the real
            // (non-unit) branch for exactly the arming calls, restore right after.
            Neo.config.unitTestMode = false;
            plugin.syncControl(hiddenMeta, {activeIndex: 0});

            expect(themeCallbacks.length, 'the first sync arms exactly one deferral listener').toBe(1);
            expect(plugin.remountArming, 'the latch holds across the deferral, not just the call').toBe(true);

            plugin.syncControl(hiddenMeta, {activeIndex: 0});

            expect(themeCallbacks.length, 'a second sync during the deferral stacks NO second listener').toBe(1);
            Neo.config.unitTestMode = originalUnitMode;

            // Theme files land: the deferral re-enters (unit mode early-returns the attempt),
            // the chained promise settles, the latch releases.
            worker.countLoadingThemeFiles = 0;
            themeCallbacks[0]();
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(plugin.remountArming, 'the latch releases when the REAL attempt settles').toBe(false)
        } finally {
            Neo.config.unitTestMode = originalUnitMode;
            worker.on = originalOn;
            originalCount === undefined
                ? delete worker.countLoadingThemeFiles
                : worker.countLoadingThemeFiles = originalCount;
            delete worker.awaitsThemeFiles;
            control.destroy()
        }
    });

    test('re-arm vs the REAL producer: a rejected attempt releases isVnodeInitializing so the next sync retries (#16434)', async () => {
        // Pre-repair, a real vnode-creation rejection left isVnodeInitializing=true, so the
        // guard skipped every later sync and the promised retry never ran (reviewer
        // falsifier: create calls 1 → 1). The catch now releases the flag; this drives the
        // REAL initVnode through a rejecting Neo.vdom.Helper.create and proves the retry.
        const plugin = createPlugin(async ids => ids[0] === 'tab-overflow-test-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}]);
        await new Promise(resolve => setTimeout(resolve, 0));

        // The Helper registers Neo.vdom.Helper at import time; this spec's own module graph
        // does not load it otherwise.
        await import('../../../../../src/vdom/Helper.mjs');

        const
            hiddenMeta     = [{text: 'Agents', iconCls: 'fa fa-users', index: 0}],
            originalAllow  = Neo.config.allowVdomUpdatesInTests,
            originalApp    = Neo.apps?.['test-app'],
            originalCreate = Neo.vdom.Helper.create,
            originalError  = console.error,
            control        = Neo.create({
                module  : (await import('../../../../../src/component/Base.mjs')).default,
                appName : 'test-app',
                floating: true,
                parentId: 'document.body',
                windowId: 1
            });

        let createCalls = 0;

        Neo.apps ??= {};
        Neo.apps['test-app'] = {fire: () => {}, mounted: true, vnodeInitialized: true};
        Neo.config.allowVdomUpdatesInTests = true;
        Neo.vdom.Helper.create = () => {
            createCalls++;
            return Promise.reject(new Error('transient vnode-creation failure'))
        };
        console.error = () => {}; // initVnode's catch logs the rejection by contract

        plugin.control = control;

        try {
            plugin.syncControl(hiddenMeta, {activeIndex: 0});
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(createCalls, 'the first sync drives one real create attempt').toBe(1);
            expect(control.isVnodeInitializing, 'the rejection releases the core initializing flag').toBe(false);
            expect(plugin.remountArming, 'the rejection releases the plugin latch').toBe(false);

            plugin.syncControl(hiddenMeta, {activeIndex: 0});
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(createCalls, 'the next sync RETRIES with a second real create attempt').toBe(2);
            expect(control.isVnodeInitializing, 'the retry rejection releases the flag again').toBe(false);
            expect(plugin.remountArming, 'the latch is reusable across failed attempts').toBe(false)
        } finally {
            Neo.config.allowVdomUpdatesInTests = originalAllow;
            Neo.vdom.Helper.create = originalCreate;
            console.error = originalError;
            originalApp === undefined ? delete Neo.apps['test-app'] : Neo.apps['test-app'] = originalApp;
            control.destroy()
        }
    });

    test('zero-width initial mount rects are not cached, and project(false) recovers once layout is ready (#23005)', async () => {
        let   ready  = false;
        const splits = [];

        const plugin = createPlugin(async ids => {
            if (ids[0] === 'tab-overflow-test-owner') {
                return [{left: 0, width: 180, x: 0}]
            }
            return ready ? [{width: 110}, {width: 110}] : [{width: 0}, {width: 0}]
        });

        plugin.applySplit = hidden => {splits.push(hidden)};
        await plugin.whenProjectionIdle();

        expect(plugin.naturalWidths, 'all-zero pre-layout mount does not poison naturalWidths').toBeNull();
        expect(splits.at(-1)).toEqual([]);

        ready = true;
        await plugin.project(false);

        expect(plugin.naturalWidths, 'extent-only pass recaptures real natural widths once layout is ready').toEqual({b1: 110, b2: 110});
        expect(splits.at(-1), 'overflow split reflects recovered widths').toEqual(['b2']);

        plugin.destroy()
    });

    test('a partial zero-width capture leaves only the unmeasured button uncached for recovery on project(false) (#23005)', async () => {
        let   b2Width = 0;
        const splits  = [];

        const plugin = createPlugin(async ids => {
            if (ids[0] === 'tab-overflow-test-owner') {
                return [{left: 0, width: 180, x: 0}]
            }
            return [{width: 110}, {width: b2Width}]
        });

        plugin.applySplit = hidden => {splits.push(hidden)};
        await plugin.whenProjectionIdle();

        expect(plugin.naturalWidths, 'only positive button widths enter the cache').toEqual({b1: 110});
        expect(splits.at(-1)).toEqual([]);

        b2Width = 110;
        await plugin.project(false);

        expect(plugin.naturalWidths, 'subsequent project(false) recovers the previously zero-width button').toEqual({b1: 110, b2: 110});
        expect(splits.at(-1)).toEqual(['b2']);

        plugin.destroy()
    })
});

test.describe('Neo.tab.plugin.Overflow (cap ownership + reservation lifecycle)', () => {
    let Overflow;

    test.beforeAll(async () => {
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default
    });

    const

        settle = () => new Promise(resolve => setTimeout(resolve, 10)),

        /** A tab-button stub carrying the public channels the cap contract touches. */
        makeCapButton = (id, config = {}) => ({
            cls     : [],
            hidden  : false,
            id,
            maxWidth: null,
            style   : {},
            vdom    : {},
            addCls(value) { !this.cls.includes(value) && this.cls.push(value) },
            removeCls(value) { this.cls = this.cls.filter(item => item !== value) },
            setSilent(values) { Object.assign(this, values) },
            show() {
                this.hidden = false;
                delete this.vdom.removeDom
            },
            ...config
        }),

        /** A toolbar-owner stub with the parent seam the active-button resolution needs. */
        createCapPlugin = ({buttons, getLayoutRect}) => Neo.create(Overflow, {
            owner: {
                id            : 'cap-owner',
                appName       : 'test-app',
                items         : buttons,
                mounted       : true,
                parent        : {activeIndex: 0, on() {}, un() {}},
                theme         : 'neo-theme-neo-dark',
                windowId      : 1,
                dock          : 'top',
                getActionItems: () => [],
                getTabButtons : () => buttons,
                getLayoutRect,
                getTheme() { return this.theme },
                add            : () => ({}),
                addDomListeners() {},
                removeDomListeners() {},
                on() {},
                un() {},
                remove() {},
                promiseUpdate: async () => {},
                update() {}
            }
        });

    test('render-truth edge: the pass that creates the control converges estimate→rendered at mount, no external event needed', async () => {
        const
            b1         = makeCapButton('b1'),
            b2         = makeCapButton('b2'),
            control    = Neo.create(MountableControl),
            origCreate = Neo.create;

        let createdConfig = null;

        // The projection's create branch must receive a real config-system instance (the mounted
        // observer is the contract under test); spy only the single-object component create.
        Neo.create = (a, b) => a?.module ? (createdConfig = a, control) : origCreate(a, b);

        try {
            const plugin = createCapPlugin({
                buttons   : [b1, b2],
                // extent 236; rendered control 49 — measurable only once mounted. Naturals: the
                // active b1 (227) alone exceeds usable, staging the degenerate cap.
                getLayoutRect: async ids => ids[0] === 'cap-owner'
                    ? (ids.length === 2 ? [{width: 236}, {width: 49}] : [{width: 236}])
                    : [{width: 227}, {width: 100}]
            });

            await settle();

            // The reviewer-falsified state, now pinned as the INTERMEDIATE contract: the single
            // projection that created the (unmounted) control could only use the estimate…
            expect(createdConfig, 'the projection created the control').toBeTruthy();
            expect(plugin.measuredControlWidth, 'no render truth exists before the mount').toBe(null);
            expect(b1.maxWidth, 'the cap uses the pre-creation estimate').toBe(236 - 40);
            expect(plugin.projectQueued, 'and no external pass is owed').toBe(false);

            // …and the mount itself is the projection edge: no resize, activation, or tab
            // mutation occurs past this line.
            control.mounted = true;
            await settle();

            expect(plugin.measuredControlWidth, 'the mount edge measured the rendered control').toBe(49);
            expect(b1.maxWidth, 'the cap converged to the rendered reservation').toBe(236 - 49);

            plugin.destroy()
        } finally {
            Neo.create = origCreate;
            control.destroy()
        }
    });

    test('a consumer-configured maxWidth is never plugin residue: ordinary and recapture passes leave it untouched', async () => {
        const
            b1     = makeCapButton('b1'),
            b2     = makeCapButton('b2', {maxWidth: 120, style: {color: 'red', maxWidth: '120px'}}),
            plugin = createCapPlugin({
                buttons      : [b1, b2],
                getLayoutRect: async ids => ids[0] === 'cap-owner' ? [{width: 1000}] : [{width: 100}, {width: 100}]
            });

        await settle();

        expect(b2.maxWidth, 'consumer maxWidth config preserved on the ordinary pass').toBe(120);
        expect(b2.style, 'consumer style object untouched').toEqual({color: 'red', maxWidth: '120px'});
        expect(b2.cls, 'no plugin cap marker').toEqual([]);
        expect(plugin.appliedCaps, 'no ownership recorded for consumer values').toBe(null);

        await plugin.project(true);

        expect(b2.maxWidth, 'recapture does not classify the consumer value as residue').toBe(120);
        expect(b2.style).toEqual({color: 'red', maxWidth: '120px'});

        plugin.destroy()
    });

    test('cap → recapture → no-overflow restores the exact caller value through the public channel', async () => {
        const
            b1         = makeCapButton('b1', {maxWidth: 300}),
            b2         = makeCapButton('b2'),
            control    = Neo.create(MountableControl),
            origCreate = Neo.create;

        let extent = 236;

        Neo.create = (a, b) => a?.module ? control : origCreate(a, b);

        try {
            const plugin = createCapPlugin({
                buttons      : [b1, b2],
                getLayoutRect: async ids => ids[0] === 'cap-owner'
                    ? (ids.length === 2 ? [{width: extent}, {width: 49}] : [{width: extent}])
                    : [{width: 227}, {width: 100}]
            });

            await settle();

            // Stage 1 — capped: provenance recorded with the caller's own ceiling.
            expect(plugin.appliedCaps?.get('b1'), 'the caller value is recorded at cap time')
                .toEqual({maxSize: 'maxWidth', value: 300});
            expect(b1.maxWidth, 'the cap overrides through the same public channel').toBe(236 - 40);
            expect(b1.cls, 'the cap marker is present').toContain('neo-tab-overflow-capped');

            // Stage 2 — recapture: the lift restores the caller value for measurement, then the
            // split re-caps; the recorded provenance survives un-overwritten.
            await plugin.project(true);

            expect(plugin.appliedCaps?.get('b1'), 'recapture must not re-record the plugin cap as prior')
                .toEqual({maxSize: 'maxWidth', value: 300});
            expect(b1.maxWidth, 'the re-applied cap holds after recapture').toBe(236 - 40);

            // Stage 3 — the overflow retires: the exact caller value returns.
            extent = 1000;
            await plugin.project(false);

            expect(b1.maxWidth, 'the exact caller value is restored').toBe(300);
            expect(b1.cls, 'the cap marker is removed').toEqual([]);
            expect(plugin.appliedCaps?.size ?? 0, 'the ledger empties').toBe(0);

            plugin.destroy()
        } finally {
            Neo.create = origCreate;
            control.destroy()
        }
    })

    test('a dock-axis change retires the old cap before owning the new max-size channel', async () => {
        const
            b1     = makeCapButton('b1', {maxHeight: 250, maxWidth: 300}),
            plugin = createCapPlugin({
                buttons      : [b1],
                getLayoutRect: async () => [{height: 1000, width: 1000}]
            });

        await settle();

        plugin.naturalWidths = {b1: 500};
        plugin.applySplit([], [b1], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxWidth',
            usable      : 196
        });

        expect(b1.maxWidth).toBe(196);
        expect(plugin.appliedCaps.get('b1')).toEqual({maxSize: 'maxWidth', value: 300});

        plugin.applySplit([], [b1], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxHeight',
            usable      : 180
        });

        expect(b1.maxWidth, 'the retired horizontal channel returns to the caller').toBe(300);
        expect(b1.maxHeight).toBe(180);
        expect(plugin.appliedCaps.get('b1')).toEqual({maxSize: 'maxHeight', value: 250});

        plugin.applySplit([], [b1], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxHeight',
            usable      : null
        });

        expect(b1.maxHeight, 'clearing restores the new-axis caller value').toBe(250);
        expect(plugin.appliedCaps.size).toBe(0);

        plugin.destroy()
    });

    test('usable growth vs control: a usable that stays short keeps the cap and ledger; one that grows past natural width clears both (#20081)', async () => {
        const
            b1     = makeCapButton('b1', {maxWidth: 300}),
            b2     = makeCapButton('b2'),
            plugin = createCapPlugin({
                buttons      : [b1, b2],
                getLayoutRect: async () => [{height: 1000, width: 1000}]
            });

        await settle();

        plugin.syncControl   = () => {};
        plugin.naturalWidths = {b1: 220, b2: 140};

        // Initial cap: usable (150) is below b1's natural width (220).
        plugin.applySplit(['b2'], [b1, b2], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxWidth',
            usable      : 150
        });

        expect(b1.maxWidth, 'initial cap bounds the active button to usable').toBe(150);
        expect(b1.cls, 'cap class applied').toContain('neo-tab-overflow-capped');
        expect(plugin.appliedCaps?.get('b1'), 'caller ceiling recorded in the ledger')
            .toEqual({maxSize: 'maxWidth', value: 300});

        // Control arm: usable grows (150 -> 185) but stays short of natural width (220).
        plugin.applySplit(['b2'], [b1, b2], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxWidth',
            usable      : 185
        });

        expect(b1.maxWidth, 'control: cap tracks the still-short usable width').toBe(185);
        expect(b1.cls, 'control: cap class stays while usable is short').toContain('neo-tab-overflow-capped');
        expect(plugin.appliedCaps?.get('b1'), 'control: ledger entry stays with original caller value')
            .toEqual({maxSize: 'maxWidth', value: 300});

        // Restore arm: usable grows past b1's natural width (220 -> 260), even while b2 remains hidden.
        plugin.applySplit(['b2'], [b1, b2], plugin.owner.parent, {
            activeButton: b1,
            maxSize     : 'maxWidth',
            usable      : 260
        });

        expect(b1.maxWidth, 'restore: caller maxWidth returns once usable exceeds natural width').toBe(300);
        expect(b1.cls, 'restore: cap class is removed').not.toContain('neo-tab-overflow-capped');
        expect(plugin.appliedCaps?.has('b1') ?? false, 'restore: ledger entry is cleared').toBe(false);

        plugin.destroy()
    });

    test('cross-toolbar button move: a capped button moved to a wider toolbar lifts its cap before natural-width capture and clears (#20081)', async () => {
        const
            b1           = makeCapButton('b1', {text: 'Commits'}),
            narrowPlugin = createCapPlugin({
                buttons      : [b1],
                getLayoutRect: async ids => ids[0] === 'cap-owner' ? [{width: 61}] : [{width: 73}]
            });

        await settle();

        expect(b1.maxWidth, 'narrow toolbar caps b1 to 61px').toBe(61);
        expect(b1.cls, 'narrow toolbar marks b1 as capped').toContain('neo-tab-overflow-capped');

        // Reconciler cross-bar move: b1 leaves the narrow toolbar for a 320px toolbar before narrowPlugin tears down.
        narrowPlugin.owner.items = [];
        narrowPlugin.owner.getTabButtons = () => [];

        const widePlugin = createCapPlugin({
            buttons      : [b1],
            // If b1.maxWidth is still 61 when getLayoutRect measures b1, the DOM reports 61 instead of 73.
            getLayoutRect: async ids => ids[0] === 'cap-owner'
                ? [{width: 320}]
                : [{width: b1.maxWidth !== null ? Math.min(73, b1.maxWidth) : 73}]
        });

        await settle();
        narrowPlugin.destroy();
        await widePlugin.project(true);

        expect(widePlugin.naturalWidths?.b1, 'wide toolbar lifts the prior cap before measuring natural width').toBe(73);
        expect(b1.maxWidth, 'wide toolbar clears the cap once 320px has room for 73px').toBe(null);
        expect(b1.cls, 'wide toolbar removes the cap class').not.toContain('neo-tab-overflow-capped');
        expect(widePlugin.appliedCaps?.size ?? 0, 'wide toolbar ledger is empty').toBe(0);
        expect('_overflowCap' in b1, 'no undeclared property is ever stamped onto the button').toBe(false);
        expect(Overflow.buttonCaps.has(b1), 'class-level WeakMap entry is removed when the cap clears').toBe(false);

        widePlugin.destroy()
    });

    test('cross-toolbar move to a second narrow strip: old plugin applySplit and destroy preserve the new strip cap and ellipsis class (#20081)', async () => {
        const
            b1      = makeCapButton('b1', {maxWidth: 300, text: 'Commits'}),
            pluginA = createCapPlugin({
                buttons      : [b1],
                getLayoutRect: async ids => ids[0] === 'cap-owner' ? [{width: 61}] : [{width: 73}]
            });

        await settle();

        expect(b1.maxWidth, 'pluginA caps b1 to 61px').toBe(61);
        expect(b1.cls, 'pluginA marks b1 as capped').toContain('neo-tab-overflow-capped');
        expect('_overflowCap' in b1, 'provenance lives in Overflow.buttonCaps, not on the button instance').toBe(false);
        expect(Overflow.buttonCaps.get(b1)?.plugin, 'pluginA owns the WeakMap cap entry').toBe(pluginA);

        // Move b1 from pluginA's toolbar into a second narrow toolbar (pluginB, 68px usable < 73px natural).
        pluginA.owner.items = [];
        pluginA.owner.getTabButtons = () => [];

        let extentB = 68;

        const pluginB = createCapPlugin({
            buttons      : [b1],
            getLayoutRect: async ids => ids[0] === 'cap-owner'
                ? [{width: extentB}]
                : [{width: b1.maxWidth !== null ? Math.min(73, b1.maxWidth) : 73}]
        });

        await settle();

        expect(Overflow.buttonCaps.get(b1)?.plugin, 'pluginB adopts ownership of the WeakMap cap entry').toBe(pluginB);
        expect(b1.maxWidth, 'pluginB caps b1 to its own 68px usable width').toBe(68);
        expect(b1.cls, 'pluginB retains neo-tab-overflow-capped').toContain('neo-tab-overflow-capped');
        expect(pluginB.appliedCaps?.get('b1'), 'original caller ceiling (300) is preserved across the adoption')
            .toEqual({maxSize: 'maxWidth', value: 300});

        // Old plugin runs applySplit (departed branch) and then destroy() after the move:
        // neither may strip neo-tab-overflow-capped or reset maxWidth on a button now owned by pluginB.
        pluginA.applySplit([], [], pluginA.owner.parent);
        pluginA.destroy();

        expect(b1.cls, 'old plugin destroy must not strip the ellipsis class from pluginB cap').toContain('neo-tab-overflow-capped');
        expect(b1.maxWidth, 'old plugin destroy must not clobber pluginB cap width').toBe(68);
        expect(Overflow.buttonCaps.get(b1)?.plugin, 'pluginB remains the cap owner in Overflow.buttonCaps').toBe(pluginB);

        // Even if neo-tab-overflow-capped were externally removed while b1 is in pluginB.appliedCaps,
        // a subsequent needsCap pass on pluginB re-asserts the class.
        b1.removeCls('neo-tab-overflow-capped');
        await pluginB.project(false);
        expect(b1.cls, 'applySplit needsCap branch guarantees neo-tab-overflow-capped is present').toContain('neo-tab-overflow-capped');

        // When pluginB finally widens, the original caller ceiling (300) is restored.
        extentB = 320;
        await pluginB.project(false);

        expect(b1.maxWidth, 'widening pluginB restores the original caller ceiling from before pluginA capped it').toBe(300);
        expect(b1.cls).not.toContain('neo-tab-overflow-capped');
        expect(Overflow.buttonCaps.has(b1)).toBe(false);

        pluginB.destroy()
    })
});

test.describe('Neo.tab.plugin.Overflow.computeOverflow — the pure overflow core (projection concern, zero model state)', () => {
    let Overflow;

    test.beforeAll(async () => {
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default
    });

    const items = widths => Object.entries(widths).map(([id, headerWidth]) => ({id, headerWidth}));

    test('everything fits: empty hidden set, control width NOT reserved', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'a',
            controlWidth: 40,
            extent      : 300,
            items       : items({a: 100, b: 100, c: 100})
        });

        // Σwidths === extent exactly — the control must not push anything out
        expect(result).toEqual({hidden: [], visible: ['a', 'b', 'c']})
    });

    test('overflow: control width reserved, in-order packing, remainder hidden in items order', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'a',
            controlWidth: 40,
            extent      : 300,
            items       : items({a: 100, b: 100, c: 100, d: 100})
        });

        // usable = 260 → a + b fit, c and d overflow in order
        expect(result).toEqual({hidden: ['c', 'd'], visible: ['a', 'b']})
    });

    test('the ACTIVE item is never hidden: it swaps in, the last-fitting non-active item overflows', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'd',
            controlWidth: 40,
            extent      : 300,
            items       : items({a: 100, b: 100, c: 100, d: 100})
        });

        expect(result.visible).toEqual(['a', 'd']);
        // hidden preserves items order (b before c) — menus list predictably
        expect(result.hidden).toEqual(['b', 'c'])
    });

    test('active WIDER than the displaced tab: displace as many trailing tabs as it takes — the active never spills', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'd',
            controlWidth: 0,
            extent      : 100,
            items       : items({a: 30, b: 30, c: 30, d: 50})
        });

        // a+b+c (90) fit; d (active, 50) overflows. Surfacing d needs 50px: displacing only c (30) leaves
        // a+b+d = 110 > 100 — the under-displacement bug. BOTH b and c must overflow so a+d = 80 fits
        // within the 100 extent.
        expect(result.visible).toEqual(['a', 'd']);
        expect(result.hidden).toEqual(['b', 'c'])
    });

    test('degenerate: a single item wider than the extent stays visible — you cannot hide the only tab', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'a',
            controlWidth: 40,
            extent      : 80,
            items       : items({a: 500})
        });

        expect(result).toEqual({hidden: [], visible: ['a']})
    });

    test('active-only survivor: nothing fits, the active tab is force-kept and everything else overflows in order', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'c',
            controlWidth: 60,
            extent      : 50,
            items       : items({a: 100, b: 100, c: 100})
        });

        expect(result.visible).toEqual(['c']);
        expect(result.hidden).toEqual(['a', 'b'])
    });

    test('fail-soft measurements: non-finite/negative widths pack as zero, never crash a projection pass', () => {
        const result = Overflow.computeOverflow({
            activeItemId: 'a',
            controlWidth: 40,
            extent      : 100,
            items       : [{id: 'a', headerWidth: 60}, {id: 'b', headerWidth: NaN}, {id: 'c', headerWidth: -5}, {id: 'd', headerWidth: 80}]
        });

        // total = 140 > 100 → overflow path; usable = 60 → a fits; b and c pack as zero-width
        // (fail-SOFT is fail-VISIBLE — an unmeasured tab stays reachable and the next
        // measurement pass corrects); d (80) is the first real non-fit and overflows
        expect(result.visible).toEqual(['a', 'b', 'c']);
        expect(result.hidden).toEqual(['d'])
    });

    // ---- the FOCUSED tab is protected beside the active one ----
    //
    // Withholding a tab removes its node, and the browser moves focus to the body — which drops the
    // tab container's `containsFocus`, which withdraws the header's gated contextual actions. Moving
    // focus to the `More tabs` control instead cannot fix it: the control mounts through a promise
    // (`autoInitVnode` + `autoMount`), so the hand-off always lands after the removal and the
    // withdrawal is CAUSAL, not a race. The only shape that satisfies the AC is to keep the focused
    // tab visible — the same trade this function already makes for the active tab.

    test('a FOCUSED non-active tab is never hidden: it swaps in like the active one', () => {
        const result = Overflow.computeOverflow({
            activeItemId : 'a',
            controlWidth : 0,
            extent       : 240,
            focusedItemId: 'c',
            items        : items({a: 110, b: 110, c: 110})
        });

        // Without the protection c is the first non-fit and overflows. Protecting it costs b its slot:
        // the displacement is the same trade the active tab already makes.
        expect(result.visible, 'the focused tab holds focus, so it must not leave the DOM')
            .toEqual(['a', 'c']);
        expect(result.hidden).toEqual(['b'])
    });

    test('both protected: the active AND the focused tab stay, and the displacement fits BOTH widths', () => {
        const result = Overflow.computeOverflow({
            activeItemId : 'a',
            controlWidth : 0,
            extent       : 240,
            focusedItemId: 'd',
            items        : items({a: 100, b: 100, c: 100, d: 100})
        });

        // a packs, then b and c pack (used 300 > 240 is never reached because the loop stops at the
        // first non-fit): visible [a, b]. Surfacing d needs 100, so b AND c both overflow — fitting d
        // alone would leave a+b+d = 300 > 240 and spill the strip.
        expect(result.visible).toEqual(['a', 'd']);
        expect(result.hidden, 'hidden preserves items order so the menu lists predictably')
            .toEqual(['b', 'c'])
    });

    test('a focused tab that is ALREADY visible changes nothing — protection never reflows a fitting strip', () => {
        const withFocus = Overflow.computeOverflow({
            activeItemId : 'a',
            controlWidth : 0,
            extent       : 400,
            focusedItemId: 'b',
            items        : items({a: 110, b: 110, c: 110})
        }),
              withoutFocus = Overflow.computeOverflow({
                  activeItemId: 'a',
                  controlWidth: 0,
                  extent      : 400,
                  items       : items({a: 110, b: 110, c: 110})
              });

        expect(withFocus).toEqual(withoutFocus)
    });

    test('no focused id: the partition is byte-identical to the active-only rule', () => {
        const baseline = Overflow.computeOverflow({
                activeItemId: 'd',
                controlWidth: 40,
                extent      : 300,
                items       : items({a: 100, b: 100, c: 100, d: 100})
            }),
              withAbsentId = Overflow.computeOverflow({
                  activeItemId : 'd',
                  controlWidth : 40,
                  extent       : 300,
                  focusedItemId: null,
                  items        : items({a: 100, b: 100, c: 100, d: 100})
              });

        expect(withAbsentId).toEqual(baseline)
    });

    test('a MIDDLE active tab is never displaced to make room for a trailing focused one', () => {
        // The falsifier that a leading-active arm cannot see. With the active FIRST it is never the trailing
        // candidate, so a blind trailing pop passes every other arm in this block while evicting the active tab
        // the moment it sits behind the withheld one. Measured on a middle-active, trailing-focused strip:
        // items a/b/c at 110 against usable 240 pack a+b and withhold c, and surfacing c must cost `a`, never `b`.
        const result = Overflow.computeOverflow({
            activeItemId : 'b',
            controlWidth : 0,
            extent       : 240,
            focusedItemId: 'c',
            items        : items({a: 110, b: 110, c: 110})
        });

        expect(result.hidden, 'the ACTIVE tab must never be the one displaced to seat the focused tab')
            .toEqual(['a']);
        expect(result.visible).toEqual(['b', 'c']);
        // The leading-active arm's own shape, kept as the positive control for the same input family.
        expect(Overflow.computeOverflow({
            activeItemId : 'a',
            controlWidth : 0,
            extent       : 240,
            focusedItemId: 'c',
            items        : items({a: 110, b: 110, c: 110})
        })).toEqual({hidden: ['b'], visible: ['a', 'c']})
    });

    test('a protected id already visible is never a displacement candidate', () => {
        // The mirror of the arm above, and the case where the scan has to reach PAST a protected trailing item:
        // a and b pack, c is the protected ACTIVE so it is withheld and swapped back in, and b — protected as
        // the focused id and sitting trailing — must not be the one evicted to make room.
        const result = Overflow.computeOverflow({
            activeItemId : 'c',
            controlWidth : 0,
            extent       : 240,
            focusedItemId: 'b',
            items        : items({a: 110, b: 110, c: 110})
        });

        // Displacing `a` (not the trailing protected `b`) is what leaves both protected tabs seated. A blind
        // trailing pop takes `b` here and returns `hidden: ['b']` — the FOCUSED tab withheld.
        expect(result.visible).toEqual(['b', 'c']);
        expect(result.hidden).toEqual(['a'])
    });

    test('degenerate: both protected together wider than the extent — both stay, the rest overflows in order', () => {
        const result = Overflow.computeOverflow({
            activeItemId : 'b',
            controlWidth : 0,
            extent       : 100,
            focusedItemId: 'c',
            items        : items({a: 90, b: 90, c: 90})
        });

        // a packs; b and c are protected, and their joint 180 exceeds the extent even with nothing else
        // visible — so the displacement empties the strip and a overflows, exactly as the single-active
        // degenerate arm does. BOUND, and named rather than papered over: two protected tabs can jointly
        // exceed the extent, which the per-button cap bounds individually but cannot make fit. The caller
        // caps each protected box to `usable`; the strip still overhangs by their excess. This is the
        // doubled form of the degenerate case computeOverflow has always had for one protected tab.
        expect(result.visible).toEqual(['b', 'c']);
        expect(result.hidden).toEqual(['a'])
    });
});

test.describe('Neo.tab.plugin.Overflow (tab-set mutation invalidation)', () => {
    let Overflow;

    test.beforeAll(async () => {
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default
    });

    // A minimal event bus so firing 'insert' (owner) / 'moveTo' (tab.Container = owner.parent) exercises the
    // real onOwnerMounted wiring, not a stubbed no-op. A wide extent keeps nothing overflowing so the pass
    // settles cleanly; the point is only that a tab-set mutation re-runs a project pass without a resize or
    // activation — the stranding the plugin's cache would otherwise suffer.
    const createWiredPlugin = () => {
        const mkBus = () => {
            const map = {};
            return {
                on  : (evt, fn, scope) => { (map[evt] || (map[evt] = [])).push(scope ? fn.bind(scope) : fn) },
                un  : () => {},
                fire: (evt, data) => { (map[evt] || []).forEach(fn => fn(data)) }
            }
        };

        const parent = Object.assign({activeIndex: 0}, mkBus()),
              plugin = Neo.create(Overflow, {
                  owner: Object.assign({
                      id                : 'wired-owner',
                      appName           : 'test-app',
                      mounted           : true,
                      theme             : 'neo-theme-neo-dark',
                      windowId          : 1,
                      items             : [{id: 'b1'}, {id: 'b2'}],
                      parent,
                      getTheme          : function () { return this.theme },
                      getLayoutRect     : async ids => ids[0] === 'wired-owner' ? [{width: 1000}] : [{width: 10}, {width: 10}],
                      add               : () => ({}),
                      addDomListeners   : () => {},
                      removeDomListeners: () => {},
                      remove            : () => {},
                      up                : () => parent
                  }, mkBus())
              });

        plugin.control = null;

        return {plugin, owner: plugin.owner, parent}
    };

    test('a tab add (owner `insert`) re-runs a RECAPTURE project pass so the added tab gets measured', async () => {
        const {plugin, owner} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0)); // settle the mount project(true)

        let   recapture = null;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { recapture = arg; return orig(arg) };

        owner.fire('insert', {index: 2, item: {id: 'b3'}});

        // An added tab has no cached natural width, so the pass must recapture (project(true)).
        expect(recapture, 'owner `insert` re-runs project(true)').toBe(true)
    });

    test('a tab reorder (tab.Container `moveTo`) re-runs a project pass so the split follows the new order', async () => {
        const {plugin, parent} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0));

        let   projected = false;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { projected = true; return orig(arg) };

        parent.fire('moveTo', {fromIndex: 0, toIndex: 1});

        expect(projected, 'tab.Container `moveTo` re-runs project so the reordered split stays live').toBe(true)
    });

    test('a tab removal (owner `remove`) re-runs a project pass so stale menu indices are dropped', async () => {
        const {plugin, owner} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0));

        let   projected = false;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { projected = true; return orig(arg) };

        owner.fire('remove', {index: 1, item: {id: 'b2'}});

        expect(projected, 'owner `remove` re-runs project so a removed tab drops from the split + menu').toBe(true)
    });

    // The owner's `insert` / `remove` also carry its ACTION group — a consumer `actions`
    // replacement moves through the same container methods as a tab add. Recapturing on those restores
    // every hidden header to DOM for the measure window, and `insert` fires only AFTER its own
    // promiseUpdate round-trip, so the pass lands late and re-applies an all-fit split over a newer
    // resize's split. `actionsChange` already covers the real (extent-only) effect without a recapture.
    test('an action-group `insert` does NOT recapture — it is an extent change, not a tab-set mutation', async () => {
        const {plugin, owner} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0));

        let   projected = false;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { projected = true; return orig(arg) };

        owner.fire('insert', {index: 2, item: {id: 'neo-button-9', isToolbarAction: true}});

        expect(projected, 'a single action insert must not re-run project').toBe(false);

        // The extent DID change, and the action-set channel is what must carry it.
        owner.fire('actionsChange', {actions: []});
        expect(projected, '`actionsChange` still re-projects the tab-exclusive extent').toBe(true)
    });

    test('a BATCHED action insert does not recapture — `Container#insert` fires once with the whole array', async () => {
        const {plugin, owner} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0));

        let   projected = false;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { projected = true; return orig(arg) };

        // The shape `syncActions` actually produces: the per-item recursion is silent, so the single
        // fired event carries an ARRAY. A membership test written for one instance misses this entirely.
        owner.fire('insert', {index: 2, item: [
            {id: 'neo-component-4', isToolbarActionSpacer: true},
            {id: 'neo-button-9',    isToolbarAction      : true},
            {id: 'neo-button-10',   isToolbarAction      : true}
        ]});

        expect(projected, 'a batched action insert must not re-run project').toBe(false)
    });

    test('a MIXED batch still recaptures — only an all-action batch is exempt', async () => {
        const {plugin, owner} = createWiredPlugin();
        await new Promise(resolve => setTimeout(resolve, 0));

        let   recapture = null;
        const orig      = plugin.project.bind(plugin);
        plugin.project = arg => { recapture = arg; return orig(arg) };

        owner.fire('insert', {index: 2, item: [{id: 'neo-button-9', isToolbarAction: true}, {id: 'b3'}]});

        expect(recapture, 'a batch containing a real tab still recaptures').toBe(true)
    })
});

/**
 * `plugin.Base` subscribes `mounted` unbounded on purpose — a plugin re-applying on remount is
 * load-bearing for vdom structure elsewhere — so `onOwnerMounted` runs again on every remount and
 * must re-register rather than duplicate. `releaseOwnerSubscriptions` carries that.
 *
 * This arm exists because the DOM listener was the registration that got missed. The seven
 * `Observable` subscriptions were found through duplicate-handler console warnings;
 * `manager.DomEvent` is not `Observable`, so the eighth warned about nothing and was never in the
 * population. **The warning was the symptom, not the census** — so the census is asserted here
 * instead, against the real plugin rather than a synthetic one.
 */
test.describe('Neo.tab.plugin.Overflow — releaseOwnerSubscriptions covers every registration', () => {
    let Overflow,
        Toolbar;

    test.beforeAll(async () => {
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default;
        Toolbar  = (await import('../../../../../src/toolbar/Base.mjs')).default
    });

    test('a remount releases the DOM listener as well as the seven Observable subscriptions', () => {
        const released = [],
              added    = [];

        const plugin = Neo.create(Overflow, {
            appName: 'NeoTabPluginOverflowTest',
            owner  : {
                id                : 'owner-release', mounted: true, windowId: 1, items: [],
                getActionItems    : () => [], getTabButtons() { return this.items },
                getTheme          : function () { return this.theme },
                getLayoutRect     : async () => ({height: 0, width: 0, x: 0, y: 0}),
                add               : () => ({}),
                addDomListeners   : value => { added.push(...[value].flat()) },
                removeDomListeners: value => { released.push(...[value].flat()) },
                fire              : () => {}, on: () => {}, un: () => {}, remove: () => {},
                up                : () => ({activeIndex: 0})
            }
        });

        plugin.control = null;

        // The constructor already ran `onOwnerMounted` against a mounted owner, so clear what that
        // first mount recorded: this arm is about what the SECOND one does.
        added.length = released.length = 0;

        plugin.onOwnerMounted();

        const domEvents = entry => Object.keys(entry).filter(key => key !== 'delegate' && key !== 'scope'),
              expected  = ['resize', 'click', 'drag:cancel', 'drag:end', 'drag:start', 'mousedown', 'mouseleave'];

        expect(added.flatMap(domEvents), 'a remount registers each DOM event once').toEqual(expected);
        expect(released.flatMap(domEvents),
            'and released those same events first — an empty array here means the release list has drifted from the registration list'
        ).toEqual(expected);

        plugin.destroy()
    });

    test('with owner.showOnHover === true, hovering into and out of an unfocused pane keeps the tab overflow partition identical', async () => {
        const makeButton = id => ({
            addCls() {},
            hidden: false,
            id,
            removeCls() {},
            setSilent(values) { Object.assign(this, values) },
            show() {
                this.hidden = false;
                delete this.vdom.removeDom
            },
            hide() {
                this.hidden = true;
                this.vdom.removeDom = true
            },
            style: {},
            vdom : {}
        });

        const makeAction = (id, action, showOnFocus) => ({
            action,
            cls        : showOnFocus ? ['neo-toolbar-action-context-inactive'] : [],
            domWithheld: showOnFocus,
            hidden     : false,
            id,
            setSilent(values) { Object.assign(this, values) },
            showOnFocus,
            style: {},
            vdom : showOnFocus ? {removeDom: true} : {}
        });

        const buttons = ['t1', 't2', 't3', 't4'].map(makeButton),
              reload  = makeAction('act-reload', 'reload', true),
              pin     = makeAction('act-pin',    'pin',    true),
              close   = makeAction('act-close',  'close',  false),
              actions = [reload, pin, close];

        const rectFor = id => {
            if (id === 'hover-owner') return {left: 0, width: 320, x: 0};
            if (id.startsWith('t'))   return {left: 0, width: 80,  x: 0};
            if (id === 'act-reload') {
                return reload.cls.includes('neo-toolbar-action-context-inactive')
                    ? {left: 0, width: 0, x: 0}
                    : {left: 230, width: 28, x: 230}
            }
            if (id === 'act-pin') {
                return pin.cls.includes('neo-toolbar-action-context-inactive')
                    ? {left: 0, width: 0, x: 0}
                    : {left: 260, width: 28, x: 260}
            }
            if (id === 'act-close') return {left: 290, width: 28, x: 290};
            return {left: 0, width: 28, x: 0}
        };

        const parent = {activeIndex: 0, on: () => {}, un: () => {}},
              owner  = {
                  appName                         : 'NeoTabPluginOverflowTest',
                  contextualActionsVisible        : false,
                  id                              : 'hover-owner',
                  items                           : buttons,
                  mounted                         : true,
                  parent,
                  showOnHover                     : true,
                  theme                           : 'neo-theme-neo-dark',
                  windowId                        : 1,
                  add                             : cfg => ({...cfg, destroy: () => {}, id: 'ctrl-1', mounted: true}),
                  addDomListeners                 : () => {},
                  applyContextualActionState      : Toolbar.prototype.applyContextualActionState,
                  fire                            : () => {},
                  getActionItems                  : () => actions,
                  getLayoutRect                   : async ids => ids.map(rectFor),
                  getTabButtons                   : () => buttons,
                  getTheme                        : () => 'neo-theme-neo-dark',
                  isFocusGatedAction              : Toolbar.prototype.isFocusGatedAction,
                  on                              : () => {},
                  promiseUpdate                   : async () => {},
                  remove                          : () => {},
                  removeDomListeners              : () => {},
                  setContextualActionMeasureReveal: Toolbar.prototype.setContextualActionMeasureReveal,
                  syncActionDomPresence           : Toolbar.prototype.syncActionDomPresence,
                  un                              : () => {},
                  up                              : () => parent,
                  update                          : () => {}
              },
              plugin = Neo.create(Overflow, {
                  appName: 'NeoTabPluginOverflowTest',
                  control: {alignTo() {}, destroy() {}, iconCls: 'fa fa-ellipsis', id: 'ctrl-1', mounted: true},
                  owner
              });

        await plugin.whenProjectionIdle();
        const beforeHoverVisible = buttons.filter(b => !b.hidden).map(b => b.id);

        // Simulate pointer hover revealing the focus-gated actions through the toolbar's own gate
        owner.contextualActionsVisible = true;
        owner.applyContextualActionState(true);
        await plugin.project(false);
        const duringHoverVisible = buttons.filter(b => !b.hidden).map(b => b.id);

        // Simulate pointer leaving and re-withholding the focus-gated actions through the toolbar's own gate
        owner.contextualActionsVisible = false;
        owner.applyContextualActionState(true);
        await plugin.project(false);
        const afterHoverVisible = buttons.filter(b => !b.hidden).map(b => b.id);

        expect(beforeHoverVisible).toEqual(['t1', 't2']);
        expect(duringHoverVisible).toEqual(beforeHoverVisible);
        expect(afterHoverVisible).toEqual(beforeHoverVisible);

        plugin.destroy()
    })
});

/**
 * @summary A press on the overflow control holds its owner's focus-gated reveal for exactly as long as the press can
 * still click the control, then hands the hold to the menu that click opens. The owner is a real toolbar, so the
 * hold under test is the toolbar's own.
 */
test.describe('Neo.tab.plugin.Overflow — the control press hold', () => {
    let Overflow,
        Toolbar;

    test.beforeAll(async () => {
        Overflow = (await import('../../../../../src/tab/plugin/Overflow.mjs')).default;
        Toolbar  = (await import('../../../../../src/toolbar/Base.mjs')).default
    });

    /**
     * An unfocused toolbar with one focus-gated action, and its overflow plugin in action mode.
     * @returns {{plugin: Neo.tab.plugin.Overflow, toolbar: Neo.toolbar.Base, withdrawn: Function}}
     */
    const createRail = () => {
        const toolbar = Neo.create(Toolbar, {
            actionDefaults: {showOnFocus: true},
            actions       : [{action: 'lock', iconCls: 'fa fa-lock'}]
        });

        return {
            plugin   : Neo.create(Overflow, {owner: toolbar, projectAsAction: true}),
            toolbar,
            withdrawn: () => toolbar.getAction('lock').cls.includes('neo-toolbar-action-context-inactive')
        }
    };

    test('a press holds the reveal while it can still click the control, and no clock ends it (#20046)', async () => {
        const {plugin, toolbar, withdrawn} = createRail(),
              held                         = () => toolbar.contextualRevealHolds?.has('overflow-control') === true;

        // The real contribution, before any partition supplied its menu
        plugin.createActionControl();

        // The press focuses the pane: the reveal it owes waits for the press
        plugin.onControlPointerDown({button: 0});
        toolbar.contextualActionsVisible = true;

        // wall-clock-under-test: a press outlasting any timer is still a press
        await new Promise(resolve => setTimeout(resolve, 1600));
        expect(held(), 'a long press still holds').toBe(true);
        expect(withdrawn()).toBe(true);

        plugin.onControlPointerLeave({buttons: 1});
        expect(held(), 'leaving with the button down: a release elsewhere cannot click the control').toBe(false);
        expect(withdrawn(), 'the release applies the owed reveal').toBe(false);

        plugin.onControlPointerEnter({buttons: 1});
        expect(held(), 'back with the button still down: a release here clicks the control').toBe(true);

        plugin.onControlClick();
        expect(held(), 'a click that opens no menu ends the press at once').toBe(false);

        plugin.onControlPointerEnter({buttons: 1});
        expect(held(), 'a drag entering after the press ended is not that press').toBe(false);

        plugin.onControlPointerDown({button: 2});
        expect(held(), 'a secondary press cannot click the control').toBe(false);

        plugin.destroy();
        toolbar.destroy()
    });

    test('a click that opens the menu hands the hold to it at its mount without a gap; a click that closes it releases at once (#20046)', async () => {
        const {plugin, toolbar, withdrawn} = createRail(),
              menuList                     = Neo.create(MountableMenuList, {items: []}),
              holds                        = () => [...(toolbar.contextualRevealHolds ?? [])];

        // No projection has observed this list yet: the opening click itself must
        plugin.control = {destroy() {}, menu: [{text: 'Agents'}], menuList, menuListReady: Promise.resolve()};

        plugin.onControlPointerDown({button: 0});
        toolbar.contextualActionsVisible = true;
        plugin.onControlClick();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(holds(), 'the press holds until the menu mounts').toEqual(['overflow-control']);

        // button.Base#toggleMenu shows the list; its mount lands a round trip later
        menuList.hidden  = false;
        menuList.mounted = true;
        expect(holds(), 'the mounted menu took the hold over').toEqual(['overflow-menu']);
        expect(withdrawn(), 'with no gap for the owed reveal to slip through').toBe(true);

        plugin.onControlPointerDown({button: 0});
        plugin.onControlClick();
        expect(holds(), 'a click that closes the menu ends its press at once').toEqual(['overflow-menu']);

        menuList.hidden  = true;
        menuList.mounted = false;
        expect(holds()).toEqual([]);
        expect(withdrawn(), 'the unmount applies the owed reveal').toBe(false);

        plugin.destroy();
        toolbar.destroy();
        menuList.destroy()
    });

    test('a tab press holds the reveal until it clicks, leaves its tab before dragging, or the drag it became is released (#20128)', async () => {
        const {plugin, toolbar, withdrawn} = createRail(),
              held                         = () => toolbar.contextualRevealHolds?.has('overflow-tab-press') === true;

        // The press focuses the pane: the reveal it owes waits for the press
        plugin.onTabPointerDown({button: 0, currentTarget: 'tab-metrics'});
        toolbar.contextualActionsVisible = true;
        expect(withdrawn(), 'no action is inserted while the press holds').toBe(true);

        plugin.releaseTabPress();
        expect(held(), 'the click ends the press').toBe(false);
        expect(withdrawn(), 'and applies the owed reveal').toBe(false);

        toolbar.contextualActionsVisible = false;
        plugin.onTabPointerDown({button: 0, currentTarget: 'tab-metrics'});
        plugin.onTabPointerLeave({currentTarget: 'tab-audit'});
        expect(held(), 'leaving another tab is not this press').toBe(true);
        plugin.onTabPointerLeave({currentTarget: 'tab-metrics'});
        expect(held(), 'leaving its tab before dragging: a release elsewhere cannot click it').toBe(false);

        plugin.onTabPointerDown({button: 0, currentTarget: 'tab-metrics'});
        toolbar.contextualActionsVisible = true;
        plugin.onTabDragStart();
        plugin.onTabPointerLeave({currentTarget: 'tab-metrics'});
        expect(held(), 'the drag the press became keeps it through the leave').toBe(true);
        expect(withdrawn()).toBe(true);

        plugin.releaseTabPress();
        expect(withdrawn(), 'the drag release applies the owed reveal').toBe(false);

        plugin.onTabPointerDown({button: 2, currentTarget: 'tab-metrics'});
        expect(held(), 'a secondary press holds nothing').toBe(false);

        plugin.onTabPointerDown({button: 0, currentTarget: 'tab-metrics'});
        plugin.destroy();
        expect(held(), 'a destroyed plugin leaves no hold behind').toBe(false);

        toolbar.destroy()
    });

    test('drag:cancel on a tab header releases overflow-tab-press and applies the owed contextual reveal (#21765)', async () => {
        await import('../../../../../src/manager/Instance.mjs');
        const Base                         = (await import('../../../../../src/core/Base.mjs')).default,
              DomEvent                     = (await import('../../../../../src/manager/DomEvent.mjs')).default,
              Observable                   = (await import('../../../../../src/core/Observable.mjs')).default,
              {plugin, toolbar, withdrawn} = createRail(),
              held                         = () => toolbar.contextualRevealHolds?.has('overflow-tab-press') === true,
              tabPath                      = [
                  {id: 'tab-metrics', cls: ['neo-tab-header-button']},
                  {id: toolbar.id,    cls: ['neo-toolbar']}
              ];

        class MockCancelSortZone extends Base {
            static config = {
                className: 'Test.Unit.Tab.Plugin.Overflow.MockCancelSortZone',
                mixins   : [Observable]
            }
        }
        MockCancelSortZone = Neo.setupClass(MockCancelSortZone);

        const sortZone = Neo.create(MockCancelSortZone);

        toolbar.sortZone = sortZone;
        plugin.onOwnerMounted();

        // 1. Platform-cancelled drag (`drag:cancel` DOM event on `.neo-tab-header-button`, zoned or zoneless)
        DomEvent.fire({
            data     : {button: 0, path: tabPath, targetPath: tabPath},
            eventName: 'mousedown',
            windowId : toolbar.windowId
        });
        toolbar.contextualActionsVisible = true;
        expect(held(), 'mousedown holds overflow-tab-press').toBe(true);

        DomEvent.fire({
            data     : {dragZoneId: null, path: tabPath, targetPath: tabPath},
            eventName: 'drag:start',
            windowId : toolbar.windowId
        });
        DomEvent.fire({
            data     : {path: tabPath, targetPath: tabPath},
            eventName: 'mouseleave',
            windowId : toolbar.windowId
        });
        expect(held(), 'active drag retains the hold past mouseleave').toBe(true);
        expect(withdrawn()).toBe(true);

        DomEvent.fire({
            data     : {dragZoneId: null, path: tabPath, targetPath: tabPath},
            eventName: 'drag:cancel',
            windowId : toolbar.windowId
        });
        expect(held(), 'drag:cancel releases overflow-tab-press').toBe(false);
        expect(withdrawn(), 'drag:cancel applies the owed contextual reveal').toBe(false);

        // 2. Escape cancel routed directly to `sortZone` when keyboard focus lies outside `.neo-tab-header-button`
        toolbar.contextualActionsVisible = false;
        DomEvent.fire({
            data     : {button: 0, path: tabPath, targetPath: tabPath},
            eventName: 'mousedown',
            windowId : toolbar.windowId
        });
        toolbar.contextualActionsVisible = true;
        DomEvent.fire({
            data     : {dragZoneId: sortZone.id, path: tabPath, targetPath: tabPath},
            eventName: 'drag:start',
            windowId : toolbar.windowId
        });
        expect(held()).toBe(true);

        sortZone.fire('dragCancel', {key: 'Escape'});
        expect(held(), 'sortZone dragCancel releases overflow-tab-press').toBe(false);
        expect(withdrawn(), 'sortZone dragCancel applies the owed contextual reveal').toBe(false);

        plugin.destroy();
        sortZone.destroy();
        toolbar.destroy()
    });

    test('focus-gated rail reveal and withdraw re-projects Overflow so a focus-capped tab restores when focus leaves (#20081)', async () => {
        const
            b1 = {
                cls     : [],
                hidden  : false,
                id      : 'tab-commits',
                isTab   : true,
                maxWidth: null,
                style   : {},
                text    : 'Commits',
                vdom    : {id: 'tab-commits'},
                addCls(value) { !this.cls.includes(value) && this.cls.push(value) },
                removeCls(value) { this.cls = this.cls.filter(item => item !== value) },
                setSilent(values) { Object.assign(this, values) },
                show() {
                    this.hidden = false;
                    delete this.vdom.removeDom
                }
            },
            toolbar = Neo.create(Toolbar, {
                actionDefaults: {showOnFocus: true},
                actions       : [
                    {action: 'lock',     iconCls: 'fa fa-lock'},
                    {action: 'reload',   iconCls: 'fa fa-rotate-right'},
                    {action: 'maximize', iconCls: 'fa fa-expand'},
                    {action: 'close',    iconCls: 'fa fa-xmark', showOnFocus: false}
                ],
                contextualActionsVisible: true,
                dock                    : 'top',
                mounted                 : true,
                showOnHover             : false,
                windowId                : 1
            });

        Object.defineProperty(toolbar, 'parent', {
            configurable: true,
            value       : {activeIndex: 0, on() {}, un() {}}
        });
        toolbar.isTabButton   = item => item === b1;
        toolbar.getTabButtons = () => [b1];
        toolbar.getLayoutRect = async ids => {
            if (ids.length === 1 && ids[0] === b1.id) {
                return [{width: b1.maxWidth !== null ? Math.min(73, b1.maxWidth) : 73, x: 0, left: 0}]
            }

            // Owner is 158px wide. Close action is always visible (24px at x:134..158).
            // When focus-gated actions are visible (no removeDom), the 4-action rail spans 97px (x:61..158),
            // leaving 61px usable (< 73px natural width). When withdrawn, only close remains (134px usable).
            return ids.map(id => {
                if (id === toolbar.id) return {left: 0, width: 158, x: 0};

                const action = toolbar.getActionItems().find(item => item.id === id);

                if (!action || action.vdom?.removeDom) {
                    return {left: 0, width: 0, x: 0}
                }

                if (action.action === 'close') {
                    return {left: 134, width: 24, x: 134}
                }

                const order = ['lock', 'reload', 'maximize'].indexOf(action.action);
                return {left: 61 + order * 24, width: 24, x: 61 + order * 24}
            })
        };

        const plugin = Neo.create(Overflow, {owner: toolbar, projectAsAction: true});

        await new Promise(resolve => setTimeout(resolve, 10));

        expect(b1.maxWidth, 'focused: revealed rail shrinks usable to 61px and caps b1').toBe(61);
        expect(b1.cls, 'focused: cap class added').toContain('neo-tab-overflow-capped');

        // Focus leaves: focus-gated rail withdraws, returning usable width to 134px (> 73px).
        toolbar.contextualActionsVisible = false;
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(b1.maxWidth, 'focus withdrawn: cap clears back to caller value').toBe(null);
        expect(b1.cls, 'focus withdrawn: cap class removed').not.toContain('neo-tab-overflow-capped');
        expect(plugin.appliedCaps?.size ?? 0, 'focus withdrawn: ledger entry removed').toBe(0);

        // Focus returns: focus-gated rail reveals again, re-capping b1 to 61px.
        toolbar.contextualActionsVisible = true;
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(b1.maxWidth, 'focus returned: revealed rail re-caps b1 to 61px').toBe(61);
        expect(b1.cls, 'focus returned: cap class restored').toContain('neo-tab-overflow-capped');

        plugin.destroy();
        toolbar.destroy()
    })
});
