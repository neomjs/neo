/**
 * @file test/playwright/unit/examples/NeonOpticsApp.spec.mjs
 * @summary Verifies Neon Optics App Worker architecture: declarative `[isDescriptor]` / `[mergeFrom]`
 * children, single `BenchState` ownership, reactive config hooks on `Viewport` and `DeskWindow`,
 * `DeskCoordinator` ownership and departure cleanup alongside `ClosePopups`, and vessel boot modes.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'NeonOpticsAppTest'}});

import fs              from 'node:fs';
import path            from 'node:path';
import {expect, test}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import BenchState      from '../../../../examples/worker/neonOptics/BenchState.mjs';
import DeskCoordinator from '../../../../examples/worker/neonOptics/DeskCoordinator.mjs';
import DeskWindow      from '../../../../examples/worker/neonOptics/DeskWindow.mjs';
import OpticsPhysics   from '../../../../examples/worker/neonOptics/OpticsPhysics.mjs';
import OpticsViewport  from '../../../../examples/worker/neonOptics/Viewport.mjs';
import OpticsWorkspace from '../../../../examples/worker/neonOptics/Workspace.mjs';

const NEO_CONFIG_PATH = path.resolve(process.cwd(), 'examples/worker/neonOptics/neo-config.json');

/**
 * @summary Builds a lightweight canvas stub for coordinator registration tests without a WebGL worker.
 * @param {String} canvasId
 * @param {String} windowId
 * @param {Object} [renderer]
 * @returns {Object}
 */
function makeStubCanvas(canvasId, windowId, renderer=null) {
    return {
        canvasRect   : {height: 300, left: 0, top: 60, width: 360},
        isCanvasReady: Boolean(renderer),
        localElement : null,
        renderer,
        windowId,
        getCanvasId() {return canvasId}
    }
}

test.describe('Neon Optics App Worker architecture', () => {
    let savedDomAccess, savedMain;

    test.beforeEach(() => {
        savedMain = {
            getByPath    : Neo.Main.getByPath,
            getWindowData: Neo.Main.getWindowData,
            setRoute     : Neo.Main.setRoute,
            windowClose  : Neo.Main.windowClose,
            windowOpen   : Neo.Main.windowOpen
        };
        savedDomAccess = Neo.main.DomAccess;

        Neo.main.DomAccess = {
            ...(savedDomAccess || {}),
            applyBodyCls: () => {}
        };
        Neo.Main.getByPath     = async () => 1;
        Neo.Main.getWindowData = async () => ({
            innerHeight: 800,
            innerWidth : 1280,
            outerHeight: 844,
            outerWidth : 1280,
            screen     : {availHeight: 900, availLeft: 0, availTop: 0, availWidth: 1440},
            screenLeft : 100,
            screenTop  : 100
        });
        Neo.Main.setRoute    = () => {};
        Neo.Main.windowClose = async () => true;
        Neo.Main.windowOpen  = async () => true
    });

    test.afterEach(() => {
        DeskCoordinator.windows.clear();
        DeskCoordinator.spawnedWindowNames.clear();
        DeskCoordinator.set({
            ownerWindowId     : null,
            sameOriginDetected: false
        });
        DeskCoordinator.lastTrace = null;

        Neo.main.DomAccess = savedDomAccess;
        Object.assign(Neo.Main, savedMain)
    });

    test('neo-config.json enables ClosePopups and BenchState carries no dead keys', () => {
        let cfg = JSON.parse(fs.readFileSync(NEO_CONFIG_PATH, 'utf8'));

        expect(cfg.mainThreadAddons).toContain('ClosePopups');
        expect(BenchState.config.data).not.toHaveProperty('freezeNote');
        expect(BenchState.config.data).not.toHaveProperty('shareNote');
        expect(OpticsWorkspace.config.stateProvider?.module).not.toBe(BenchState)
    });

    test('DeskWindow subclasses customize barConfig and canvasConfig via [mergeFrom] without replacing siblings', () => {
        class CustomDeskWindow extends DeskWindow {
            static config = {
                className   : 'Test.Unit.NeonOpticsApp.CustomDeskWindow',
                barConfig   : {layout: {align: 'start'}},
                canvasConfig: {cls: ['custom-desk-canvas']}
            }
        }

        let panel;

        try {
            panel = Neo.create(Neo.setupClass(CustomDeskWindow), {
                deskRole: 'prism',
                windowId: 'desk-custom-1'
            });

            expect(panel.getReference('deskBar').layout.align).toBe('start');
            expect(panel.getReference('deskBar').cls).toContain('neon-optics-desk-bar');
            expect(panel.getReference('deskCanvas').cls).toContain('custom-desk-canvas');
            expect(panel.getReference('role-badge').text).toBe('Prism');
            expect(panel.getReference('band-strip')).toBeTruthy();
            expect(panel.getReference('offset-row')).toBeTruthy()
        } finally {
            panel?.destroy()
        }
    });

    test('DeskWindow drives HUD bindings, role-gated controls, data-desk-* attributes, band pips, and endSession reactively', () => {
        let lamp, popup;

        try {
            lamp = Neo.create(DeskWindow, {
                deskRole: 'lamp',
                windowId: 'desk-lamp-unit'
            });

            expect(lamp.vdom['data-desk-role']).toBe('lamp');
            expect(lamp.vdom['data-desk-lit']).toBe('false');
            expect(lamp.getReference('role-badge').text).toBe('Lamp');
            expect(lamp.getReference('exit-desk-btn').hidden).toBe(false);
            expect(lamp.getReference('band-strip').hidden).toBe(true);
            expect(lamp.getReference('offset-row').hidden).toBe(true);

            popup = Neo.create(DeskWindow, {
                deskRole: 'prism',
                windowId: 'desk-popup-unit'
            });

            expect(popup.vdom['data-desk-role']).toBe('prism');
            expect(popup.getReference('role-badge').text).toBe('Prism');
            expect(popup.getReference('exit-desk-btn').hidden).toBe(true);
            expect(popup.getReference('band-strip').hidden).toBe(true);
            expect(popup.getReference('offset-row').hidden).toBe(true);

            // Switching role reactively updates badge, data attribute, active button class, and band strip visibility
            popup.deskRole = 'receiver';

            expect(popup.vdom['data-desk-role']).toBe('receiver');
            expect(popup.getReference('role-badge').text).toBe('Receiver');
            expect(popup.getReference('band-strip').hidden).toBe(false);

            let controls    = popup.getReference('desk-controls').items,
                spawnBtn    = controls.find(item => item.text === '+ Receiver'),
                receiverBtn = controls.find(item => item.text === 'Receiver'),
                prismBtn    = controls.find(item => item.text === 'Prism');

            expect(spawnBtn.hidden).toBe(true);
            expect(receiverBtn.hidden).toBe(false);
            expect(receiverBtn.cls).toContain('neon-optics-preset-active');
            expect(prismBtn.cls).not.toContain('neon-optics-preset-active');

            // Publishing an immutable capture snapshot updates status, lit state, offset row, and receiver band pips
            let bandStrip   = popup.getReference('band-strip'),
                origUpdate  = bandStrip.update.bind(bandStrip),
                bandUpdates = 0,
                bands       = OpticsPhysics.SPECTRAL_BANDS.map((_, i) => i < 9 ? 0.8 : 0);

            bandStrip.update = () => {
                bandUpdates++;
                return origUpdate()
            };

            let snapshot = {
                capture: {
                    beamsInWindow: 9,
                    entryPoints  : [{edge: 'left', x: 980, y: 400}],
                    leftwardBeams: 0,
                    receiver     : {
                        bands,
                        capturedBands: 9,
                        wavelengths  : [420, 450, 480, 510, 540, 570, 600, 630, 660]
                    }
                },
                role              : 'receiver',
                sameOriginDetected: true,
                viewRect          : {height: 300, width: 360, x: 980, y: 340},
                virtualOffset     : {x: 40, y: -20},
                windowCount       : 3
            };

            popup.captureState = snapshot;

            expect(popup.isLit).toBe(true);
            expect(popup.vdom['data-desk-lit']).toBe('true');
            expect(popup.cls).toContain('neon-optics-desk-lit');
            expect(JSON.parse(popup.vdom['data-desk-capture']).receiver.capturedBands).toBe(9);
            expect(popup.getReference('capture-status').text).toContain('9/11 bands');
            expect(popup.getReference('offset-row').hidden).toBe(false);
            expect(popup.getReference('offset-label').text).toBe('Virtual offset: 40, -20');
            expect(bandStrip.vdom.cn.filter(node => node.cls.includes('neon-optics-band-lit'))).toHaveLength(9);
            expect(bandUpdates).toBe(1);

            // Re-publishing the exact same lit mask skips redundant bandStrip VDOM updates
            popup.captureState = {...snapshot, virtualOffset: {x: 80, y: -20}};
            expect(popup.getReference('offset-label').text).toBe('Virtual offset: 80, -20');
            expect(bandUpdates).toBe(1);

            // endSession() clears the canvas graph and switches status readout via stateProvider
            let cleared = 0;

            popup.getReference('deskCanvas').clearRendererGraph = () => {cleared++};
            popup.endSession();

            expect(cleared).toBe(1);
            expect(popup.getReference('capture-status').text).toBe('Desk closed — you may close this window.')
        } finally {
            lamp?.destroy();
            popup?.destroy()
        }
    });

    test('DeskCoordinator publishes captureState to panels and separates explicit exit from native departure cleanup', async () => {
        let {observeWindow} = DeskCoordinator,
            clearedGraphs   = [],
            closedBatches   = [],
            observedCalls   = [],
            lampPanel, prismPanel;

        try {
            DeskCoordinator.observeWindow = async (windowId, enabled) => {
                observedCalls.push({enabled, windowId})
            };
            Neo.Main.windowClose = async payload => {
                closedBatches.push(payload);
                return true
            };

            let renderer = {
                clearGraph  : async data => {clearedGraphs.push(data)},
                setDeskState: async () => {}
            };

            lampPanel  = Neo.create(DeskWindow, {deskRole: 'lamp',  windowId: 'win-lamp'});
            prismPanel = Neo.create(DeskWindow, {deskRole: 'prism', windowId: 'win-prism'});

            await DeskCoordinator.registerWindow({
                canvas  : makeStubCanvas('canvas-lamp', 'win-lamp', renderer),
                panel   : lampPanel,
                role    : 'lamp',
                windowId: 'win-lamp'
            });
            await DeskCoordinator.registerWindow({
                canvas  : makeStubCanvas('canvas-prism', 'win-prism', renderer),
                panel   : prismPanel,
                role    : 'prism',
                windowId: 'win-prism'
            });

            // Both windows share default screen origin -> sameOriginDetected flips true and publishes to panels
            expect(DeskCoordinator.ownerWindowId).toBe('win-lamp');
            expect(DeskCoordinator.sameOriginDetected).toBe(true);
            expect(lampPanel.captureState?.windowCount).toBe(2);
            expect(prismPanel.captureState?.sameOriginDetected).toBe(true);
            expect(prismPanel.getReference('offset-row').hidden).toBe(false);

            // Track a spawned popup and verify explicit exit calls windowClose + retires child panels
            DeskCoordinator.spawnedWindowNames.add('neon-optics-desk-prism-1');
            let prismEnded = 0;

            prismPanel.endSession = () => {prismEnded++};
            DeskCoordinator.unregisterWindow('win-lamp', false);

            expect(closedBatches).toEqual([{names: ['neon-optics-desk-prism-1'], windowId: 'win-lamp'}]);
            expect(DeskCoordinator.ownerWindowId).toBeNull();
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0);
            expect(DeskCoordinator.windows.size).toBe(0);
            expect(prismEnded).toBe(1);
            expect(observedCalls).toContainEqual({enabled: false, windowId: 'win-lamp'});
            expect(observedCalls).toContainEqual({enabled: false, windowId: 'win-prism'});
            expect(clearedGraphs.some(item => item.canvasId === 'canvas-lamp')).toBe(true);

            // Native departure (departed=true): delegates browser window closing to ClosePopups while retiring children
            closedBatches.length = 0;
            observedCalls.length = 0;
            prismEnded = 0;

            await DeskCoordinator.registerWindow({
                canvas  : makeStubCanvas('canvas-lamp-2', 'win-lamp-2', renderer),
                panel   : lampPanel,
                role    : 'lamp',
                windowId: 'win-lamp-2'
            });
            await DeskCoordinator.registerWindow({
                canvas  : makeStubCanvas('canvas-prism-2', 'win-prism-2', renderer),
                panel   : prismPanel,
                role    : 'prism',
                windowId: 'win-prism-2'
            });

            DeskCoordinator.spawnedWindowNames.add('neon-optics-desk-prism-2');
            DeskCoordinator.onWindowDisconnect({windowId: 'win-lamp-2'});

            expect(closedBatches).toEqual([]);
            expect(DeskCoordinator.ownerWindowId).toBeNull();
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0);
            expect(DeskCoordinator.windows.size).toBe(0);
            expect(prismEnded).toBe(1);
            expect(observedCalls).not.toContainEqual({enabled: false, windowId: 'win-lamp-2'});
            expect(observedCalls).toContainEqual({enabled: false, windowId: 'win-prism-2'})
        } finally {
            DeskCoordinator.observeWindow = observeWindow;
            lampPanel?.destroy();
            prismPanel?.destroy()
        }
    });

    test('OpticsViewport owns one shared BenchState, binds reactive configs, and merges subclass hooks', () => {
        class CustomViewport extends OpticsViewport {
            static config = {
                className      : 'Test.Unit.NeonOpticsApp.CustomViewport',
                headerConfig   : {layout: {align: 'start'}},
                workspaceConfig: {cls: ['custom-optics-workspace']}
            }
        }

        let viewport;

        try {
            viewport = Neo.create(Neo.setupClass(CustomViewport), {
                windowId  : 'vp-bench-unit',
                windowMode: 'bench'
            });

            let header     = viewport.getReference('benchHeader'),
                workspace  = viewport.getReference('workspace'),
                statusLine = viewport.getReference('status-line'),
                sweepBtn   = viewport.getReference('sweep-button'),
                freezeBtn  = viewport.getReference('freeze-button'),
                deskBtn    = viewport.getReference('desk-button'),
                shareBtn   = viewport.getReference('share-button');

            // [mergeFrom] customization preserves siblings while merging nested config
            expect(header.layout.align).toBe('start');
            expect(header.cls).toContain('neon-optics-header');
            expect(workspace.cls).toContain('custom-optics-workspace');
            expect(viewport.getReference('deskWindow')).toBeFalsy();

            // One BenchState owner: Workspace's dock state provider chains up to Viewport's BenchState
            expect(viewport.stateProvider).toBeInstanceOf(BenchState);
            expect(workspace.getStateProvider().getParent()).toBe(viewport.stateProvider);
            expect(workspace.getElementsStore()).toBe(viewport.stateProvider.getStore('elements'));

            // Preset changes through Workspace write directly to Viewport's BenchState without shadowing
            workspace.loadPreset('geodesic-well');
            expect(viewport.stateProvider.getData('presetId')).toBe('geodesic-well');
            let presetBtns = header.items[1].items.filter(item => item.presetId),
                activeBtn  = presetBtns.find(item => item.presetId === 'geodesic-well'),
                otherBtn   = presetBtns.find(item => item.presetId === 'chromatic-prism');

            expect(activeBtn.cls).toContain('neon-optics-preset-active');
            expect(otherBtn.cls).not.toContain('neon-optics-preset-active');

            // autoSweep reactive config propagates to BenchState, button text, and workspace
            let sweepCalls = [];

            workspace.setAutoSweep = value => {sweepCalls.push(value)};
            expect(sweepBtn.text).toBe('Sweep: On');
            viewport.autoSweep = false;
            expect(viewport.stateProvider.getData('autoSweep')).toBe(false);
            expect(sweepBtn.text).toBe('Sweep: Off');
            expect(sweepCalls).toEqual([false]);

            // compactViewport switches Workspace perspective declaratively and compacts header controls
            expect(workspace.activePerspective).toBe('desktop');
            expect(deskBtn.hidden).toBe(false);
            viewport.compactViewport = true;
            expect(workspace.activePerspective).toBe('compact');
            expect(workspace.enableDockTearOutLifecycle).toBe(false);
            expect(deskBtn.hidden).toBe(true);
            expect(sweepBtn.text).toBe('Sweep');
            expect(freezeBtn.text).toBe('Freeze (3s)');
            expect(shareBtn.text).toBe('Share');

            // freezeResult and shareHash mirror onto status-line VDOM root attributes via dedicated hooks
            viewport.freezeResult = {blockedMs: 3004, clockGap: 105, fps: 60, frames: 180};
            expect(JSON.parse(statusLine.vdom['data-freeze-result'])).toEqual({
                blockedMs: 3004,
                clockGap : 105,
                fps      : 60,
                frames   : 180
            });
            viewport.freezeResult = null;
            expect(statusLine.vdom['data-freeze-result']).toBeUndefined();

            viewport.shareHash = '#bench=sample-circuit';
            expect(statusLine.vdom['data-share-hash']).toBe('#bench=sample-circuit');
            viewport.shareHash = null;
            expect(statusLine.vdom['data-share-hash']).toBeUndefined();

            // deskActive hides bench chrome and workspace declaratively through BenchState
            viewport.stateProvider.setData('deskActive', true);
            expect(header.hidden).toBe(true);
            expect(workspace.hidden).toBe(true)
        } finally {
            viewport?.destroy()
        }
    });

    test('OpticsViewport vessel modes instantiate only their declared role children', () => {
        let tearout, deskPopup;

        try {
            tearout = Neo.create(OpticsViewport, {
                windowId  : 'vp-tearout-unit',
                windowMode: 'tearout'
            });

            expect(tearout.cls).toContain('neon-optics-tearout-vessel');
            expect(tearout.items).toHaveLength(0);
            expect(tearout.getReference('workspace')).toBeFalsy();
            expect(tearout.getReference('deskWindow')).toBeFalsy();

            deskPopup = Neo.create(OpticsViewport, {
                deskRole  : 'receiver',
                windowId  : 'vp-desk-popup-unit',
                windowMode: 'desk-popup'
            });

            expect(deskPopup.cls).toContain('neon-optics-desk-vessel');
            expect(deskPopup.getReference('benchHeader')).toBeFalsy();
            expect(deskPopup.getReference('workspace')).toBeFalsy();
            expect(deskPopup.getReference('deskWindow')?.deskRole).toBe('receiver')
        } finally {
            tearout?.destroy();
            deskPopup?.destroy()
        }
    })
});
