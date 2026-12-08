import Button            from '../../../src/button/Base.mjs';
import Component         from '../../../src/component/Base.mjs';
import Container         from '../../../src/container/Base.mjs';
import DeskCoordinator   from './DeskCoordinator.mjs';
import DeskWindow        from './DeskWindow.mjs';
import OpticsWorkspace   from './Workspace.mjs';
import ThemeSwitcher     from '../../../src/button/ThemeSwitcher.mjs';
import Viewport          from '../../../src/container/Viewport.mjs';
import {decodeBenchHash} from './urlCodec.mjs';
import {PRESETS}         from './presets.mjs';

/**
 * @summary Main viewport for Neon Optics.
 *
 * Mounts the multi-window `OpticsWorkspace` on desktop (and a clean 3-tab workspace on phones `< 720 px`),
 * keeps detached `?tearout` vessel windows theme-synchronized without duplicating the workspace, drives
 * the live DOM clock to contrast against `Neo.main.addon.MainThreadBlocker#block`, and restores portable
 * `#bench=...` circuits on reload.
 *
 * @class Neo.examples.worker.neonOptics.Viewport
 * @extends Neo.container.Viewport
 */
class OpticsViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Viewport',
        /**
         * Duration of the intentional main-thread freeze demonstration in milliseconds.
         * @member {Number} blockDuration=3000
         */
        blockDuration: 3000,
        /**
         * @member {String[]} cls=['neon-optics-viewport']
         * @reactive
         */
        cls: ['neon-optics-viewport'],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @member {Boolean} autoSweep=true
     * @protected
     */
    autoSweep = true
    /**
     * Count of 10 Hz clock updates emitted by the App Worker (used to verify worker liveness during main-thread blocks).
     * @member {Number} clockWrites=0
     * @protected
     */
    clockWrites = 0
    /**
     * @member {Boolean} compactViewport=false
     * @protected
     */
    compactViewport = false

    /**
     * @summary Builds the primary single-bench header, preset ribbon, DockWorkspace, and 10 Hz clock loop.
     * @param {Boolean}     compact        True when viewport width is below 720 px
     * @param {Object|null} [decoded=null] Decoded `#bench=...` circuit payload
     * @protected
     */
    buildBenchUi(compact, decoded=null) {
        let me            = this,
            presetButtons = PRESETS.map(p => ({
                module  : Button,
                cls     : ['neon-optics-preset-btn', ...(p.id === (decoded?.presetId || 'chromatic-prism') ? ['neon-optics-preset-active'] : [])],
                flex    : 'none',
                handler : 'up.onPresetClick',
                presetId: p.id,
                text    : p.name
            }));

        me.compactViewport = compact;

        me.add([{
            module   : Container,
            cls      : ['neon-optics-header'],
            flex     : 'none',
            layout   : {ntype: 'vbox', align: 'stretch'},
            reference: 'bench-header',
            items    : [{
                module: Container,
                cls   : ['neon-optics-topbar'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [{
                    module: Component,
                    cls   : ['neon-optics-brand'],
                    vdom  :
                    {tag: 'header', cn: [
                        {tag: 'h1', text: 'Neon Optics'},
                        {tag: 'span', cls: ['neon-optics-tagline'], text: 'WebGL2 Caustic Bench · OffscreenCanvas Worker · Multi-Window'}
                    ]}
                }, {
                    module   : Component,
                    cls      : ['neon-optics-clock'],
                    flex     : 'none',
                    reference: 'page-clock',
                    text     : 'Page clock --:--:--.-'
                }, {
                    module   : Button,
                    cls      : ['neon-optics-action-btn'],
                    flex     : 'none',
                    handler  : 'up.onSweepToggleClick',
                    iconCls  : 'fa-solid fa-wave-square',
                    reference: 'sweep-button',
                    text     : compact ? 'Sweep' : 'Sweep: On'
                }, {
                    module   : Button,
                    cls      : ['neon-optics-freeze-btn'],
                    flex     : 'none',
                    handler  : 'up.onFreezeClick',
                    iconCls  : 'fa-solid fa-snowflake',
                    reference: 'freeze-button',
                    text     : compact ? 'Freeze (3s)' : 'Freeze Main Thread (3s)',
                    ui       : 'primary'
                }, ...(!compact ? [{
                    module   : Button,
                    cls      : ['neon-optics-desk-launch-btn'],
                    flex     : 'none',
                    handler  : 'up.onAcrossDeskClick',
                    iconCls  : 'fa-solid fa-up-right-from-square',
                    reference: 'desk-button',
                    text     : 'Across the Desk'
                }] : []), {
                    module   : Button,
                    cls      : ['neon-optics-action-btn'],
                    flex     : 'none',
                    handler  : 'up.onShareClick',
                    iconCls  : 'fa-solid fa-link',
                    reference: 'share-button',
                    text     : compact ? 'Share' : 'Share URL'
                }, {
                    module  : ThemeSwitcher,
                    flex    : 'none',
                    showText: false
                }]
            }, {
                module: Container,
                cls   : ['neon-optics-preset-row'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [...presetButtons, {
                    module   : Component,
                    cls      : ['neon-optics-status'],
                    flex     : 1,
                    reference: 'status-line',
                    text     : compact
                        ? 'Drag prisms & geodesic wells on the bench; switch tabs to edit elements or inspect spectrum.'
                        : 'Drag optics or rotate handles · Hover a tab header to pop out a window · Freeze proves 60 fps in Canvas Worker.'
                }]
            }]
        }, {
            module   : OpticsWorkspace,
            flex     : 1,
            reference: 'workspace',
            ...(compact && {
                enableDockTearOutLifecycle: false,
                zones                     : {center: {items: ['bench', 'elements', 'spectrum']}}
            })
        }]);

        if (decoded) {
            me.getReference('workspace')?.applyCircuit(decoded, false)
        }

        me.runPageClock()
    }

    /**
     * @summary Mounts the Lamp-role `DeskWindow` inside this viewport and wires the return-to-bench exit handler.
     * @returns {Neo.examples.worker.neonOptics.DeskWindow}
     * @protected
     */
    mountDeskWindow() {
        let me       = this,
            existing = me.getReference('desk-window'),
            deskWin;

        if (existing) {
            existing.hidden = false;
            return existing
        }

        deskWin = me.add({
            module   : DeskWindow,
            deskRole : 'lamp',
            flex     : 1,
            reference: 'desk-window'
        });

        deskWin.on('exitDesk', () => {
            let header    = me.getReference('bench-header'),
                workspace = me.getReference('workspace');

            me.remove(deskWin, true);
            me.removeCls('neon-optics-desk-mode');

            if (header && workspace) {
                header.hidden    = false;
                workspace.hidden = false;
                workspace.getOpticsPane('bench')?.resume()
            } else {
                me.buildBenchUi(me.compactViewport, null)
            }
        });

        return deskWin
    }

    /**
     * @summary Switches this window into "Across the Desk" (`Catch the Light`) Lamp mode and spawns Prism + Receiver popups.
     */
    async onAcrossDeskClick() {
        let me        = this,
            header    = me.getReference('bench-header'),
            workspace = me.getReference('workspace'),
            theme     = me.getTheme() || 'neo-theme-neo-dark',
            deskWin, missing, prism, rec, status, winData;

        header && (header.hidden = true);

        if (workspace) {
            workspace.getOpticsPane('bench')?.pause();
            workspace.hidden = true
        }

        me.addCls('neon-optics-desk-mode');

        deskWin        = me.mountDeskWindow();
        winData        = await Neo.Main.getWindowData({windowId: me.windowId});
        [prism, rec]   = await Promise.all([
            DeskCoordinator.openDeskWindow({ownerWindowId: me.windowId, role: 'prism',    slotIndex: 1, theme, winData}),
            DeskCoordinator.openDeskWindow({ownerWindowId: me.windowId, role: 'receiver', slotIndex: 2, theme, winData})
        ]);

        deskWin.spawnedCount = (prism.opened ? 1 : 0) + (rec.opened ? 1 : 0);

        if ((!prism.opened || !rec.opened) && !deskWin.isDestroyed) {
            missing = !prism.opened ? 'Prism & Receiver' : 'Receiver';
            status  = deskWin.getReference('capture-status');

            if (status) {
                status.text = `Browser blocked automatic popup for ${missing} — click + Prism / + Receiver above to open.`
            }
        }
    }

    /**
     * @summary Builds the header, preset ribbon, freeze-proof bar, and workspace only in the owning window.
     */
    async onConstructed() {
        super.onConstructed();

        let me                = this,
            {windowId}        = me,
            [url, dimensions] = await Promise.all([
                Neo.Main.getByPath({path: 'document.URL', windowId}),
                Neo.Main.getWindowData({windowId})
            ]),
            owner, ownerParam, ownerWindowId, parsedUrl, role, route;

        if (me.isDestroyed) {
            return
        }

        parsedUrl = new URL(url);

        // Tear-out vessel window: host only the transferred pane and follow the owning window's theme
        if (parsedUrl.searchParams.has('tearout')) {
            me.addCls('neon-optics-tearout-vessel');
            route = dimensions.nativeRoute;
            owner = route?.targetWindowId === windowId && Neo.apps[route.ownerWindowId]?.mainView;

            if (owner instanceof OpticsViewport) {
                me.theme = owner.getTheme();
                me.observeConfig(owner, 'theme', theme => {
                    if (theme && !me.isDestroyed) {
                        me.theme = theme
                    }
                })
            }

            return
        }

        // Across the Desk popup vessel window: full-bleed WebGL2 slice of the unified desktop optical bench
        if (parsedUrl.searchParams.has('desk')) {
            role          = parsedUrl.searchParams.get('desk') || 'prism';
            ownerParam    = parsedUrl.searchParams.get('owner');
            route         = dimensions.nativeRoute;
            ownerWindowId = ownerParam || route?.ownerWindowId || DeskCoordinator.ownerWindowId;
            owner         = ownerWindowId && Neo.apps[ownerWindowId]?.mainView;

            me.addCls('neon-optics-desk-vessel');

            if (owner instanceof OpticsViewport) {
                me.theme = owner.getTheme();
                me.observeConfig(owner, 'theme', theme => {
                    if (theme && !me.isDestroyed) {
                        me.theme = theme
                    }
                })
            }

            me.add({
                module   : DeskWindow,
                deskRole : role,
                flex     : 1,
                reference: 'desk-window'
            });

            return
        }

        // Direct "Across the Desk" Lamp launch via ?mode=desk
        if (parsedUrl.searchParams.get('mode') === 'desk') {
            me.compactViewport = dimensions.innerWidth < 720;
            me.addCls('neon-optics-desk-mode');
            me.mountDeskWindow();
            return
        }

        me.buildBenchUi(dimensions.innerWidth < 720, decodeBenchHash(parsedUrl.hash))
    }

    /**
     * @summary Blocks only the page main thread while the Canvas Worker keeps animating glowing caustics at 60 fps.
     * @param {Object} data Click payload
     */
    async onFreezeClick(data) {
        let me        = this,
            button    = data.component,
            workspace = me.getReference('workspace'),
            bench     = workspace?.getOpticsPane('bench'),
            status    = me.getReference('status-line'),
            duration  = me.blockDuration,
            updates   = Neo.manager.VDomUpdate,
            threshold = updates.watchdogThreshold,
            after, blocked, clockGap, clockWrites, frames, writesBefore;

        if (!bench) {
            return
        }

        updates.watchdogThreshold = Math.max(threshold, duration * 2);

        try {
            button.disabled = true;
            status.text     = `Freezing main thread for ${(duration / 1000).toFixed(1)} s — watch the WebGL2 caustics keep sweeping while the page clock halts…`;

            await me.timeout(80);

            writesBefore = me.clockWrites;
            await bench.announceBlock(duration);

            ({duration: blocked} = await Neo.main.addon.MainThreadBlocker.block({duration, windowId: me.windowId}));
            clockWrites          = me.clockWrites - writesBefore;
            after                = await bench.getStats();
            frames               = after.blockFrames;
            clockGap             = after.clockGap;

            status.vdom['data-freeze-result'] = JSON.stringify({
                blockedMs: Math.round(blocked),
                clockGap,
                clockWrites,
                fps      : after.fps,
                frames
            });
            status.text     = `Main thread frozen for ${(blocked / 1000).toFixed(1)} s — WebGL2 Canvas Worker painted ${frames} live caustic frames uninterrupted (${after.fps} fps, worker clock max gap ${clockGap} ms).`;
            button.disabled = false
        } finally {
            updates.watchdogThreshold = threshold
        }
    }

    /**
     * @summary Loads the chosen preset circuit and updates active preset button styling.
     * @param {Object} data Click payload
     */
    onPresetClick(data) {
        let me       = this,
            presetId = data.component.presetId,
            parent   = data.component.parent;

        me.getReference('workspace')?.loadPreset(presetId);

        for (let item of (parent?.items || [])) {
            if (item.presetId) {
                item.toggleCls('neon-optics-preset-active', item.presetId === presetId)
            }
        }
    }

    /**
     * @summary Encodes the active optical circuit into `#bench=...` and updates the status line.
     */
    onShareClick() {
        let me        = this,
            workspace = me.getReference('workspace'),
            status    = me.getReference('status-line'),
            hash;

        if (!workspace) {
            return
        }

        hash = workspace.syncUrlHash();

        if (status) {
            status.vdom['data-share-hash'] = hash;
            status.text = `Portable URL updated (${hash.length} chars in address bar) — reload or paste into another browser to reopen this exact circuit.`
        }
    }

    /**
     * @summary Toggles continuous smooth Canvas-Worker prism/well oscillation.
     * @param {Object} data Click payload
     */
    onSweepToggleClick(data) {
        let me = this;

        me.autoSweep        = !me.autoSweep;
        data.component.text = me.autoSweep ? 'Sweep: On' : 'Sweep: Off';
        me.getReference('workspace')?.setAutoSweep(me.autoSweep)
    }

    /**
     * @summary Updates the DOM page clock 10× per second so visitors immediately see it freeze during `onFreezeClick`.
     * @returns {Promise<void>}
     * @protected
     */
    async runPageClock() {
        let me    = this,
            clock = me.getReference('page-clock'),
            now, time;

        try {
            for (;;) {
                now  = new Date();
                time = `${now.toTimeString().slice(0, 8)}.${Math.floor(now.getMilliseconds() / 100)}`;

                if (clock && !clock.isDestroyed) {
                    clock.text = `${me.compactViewport ? 'Main' : 'Main Thread'} ${time}`
                }

                me.getReference('workspace')?.getOpticsPane('bench')?.setClock(time);
                me.clockWrites++;

                await me.timeout(100)
            }
        } catch (error) {
            if (error !== Neo.isDestroyed) {
                throw error
            }
        }
    }
}

export default Neo.setupClass(OpticsViewport);
