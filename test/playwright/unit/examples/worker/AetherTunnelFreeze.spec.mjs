import {setup} from '../../../setup.mjs';

const appName = 'AetherTunnelFreezeTest';

setup({
    appConfig: {
        name: appName
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    }
});

import fs                 from 'node:fs';
import path               from 'node:path';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import TunnelRenderer     from '../../../../../examples/worker/aetherTunnel/canvas/TunnelRenderer.mjs';
import ViewportController from '../../../../../examples/worker/aetherTunnel/ViewportController.mjs';

const repoRoot = process.cwd();

test.describe('examples/worker/aetherTunnel — freeze-proof accounting and Portal catalog contract', () => {
    test('TunnelRenderer#finishBlock counts only frames, steps, and clock ticks strictly inside [start, end]', () => {
        const renderer = TunnelRenderer;

        renderer.announceBlock();
        renderer.blockRecording.frames.push(
            {steps: 2, t: 999},   // before stall window — excluded
            {steps: 2, t: 1000},  // inside [1000, 3500]
            {steps: 1, t: 2200},  // inside
            {steps: 2, t: 3500},  // inside
            {steps: 2, t: 3501}   // after stall window — excluded
        );
        renderer.blockRecording.clocks.push(950, 1100, 1200, 3400, 3600);

        const stats = renderer.finishBlock({end: 3500, start: 1000});

        expect(stats.overlapMs).toBe(2500);
        expect(stats.blockFrames).toBe(3);
        expect(stats.blockSteps).toBe(5);
        expect(stats.clockWrites).toBe(3);
        expect(stats.clockGap).toBe(2200);
        expect(stats).not.toHaveProperty('frameCount');
        expect(stats).not.toHaveProperty('stepCount');
        expect(renderer.blockRecording).toBeNull();

        // Zero-overlap interval (e.g. delivery delay exceeding block duration) yields 0 counts
        renderer.announceBlock();
        renderer.blockRecording.frames.push({steps: 2, t: 1500});
        const zeroStats = renderer.finishBlock({end: 1000, start: 1200});

        expect(zeroStats.overlapMs).toBe(0);
        expect(zeroStats.blockFrames).toBe(0);
        expect(zeroStats.blockSteps).toBe(0);
        expect(zeroStats.clockWrites).toBe(0)
    });

    test('ViewportController#onFreezeClick declines while paused and restores VDomUpdate watchdog on failure', async () => {
        const hint      = {isDestroyed: false, text: '', vdom: {}},
              badge     = {isDestroyed: false, text: ''},
              clock     = {isDestroyed: false, text: ''},
              freezeBtn = {disabled: false, isDestroyed: false},
              refs      = {'freeze-btn': freezeBtn, hint, 'page-clock': clock, tunnel: null, 'worker-badge': badge},
              view      = {deskMode: false, down: ({reference}) => refs[reference], isConstructed: true, isDestroyed: false, parent: null, settings: {playing: false}, windowId: 'win-1'},
              ctrl      = Neo.create(ViewportController, {component: view});

        let announced = 0,
            blocked   = 0,
            finished  = 0;

        refs.tunnel = {
            announceBlock: async () => {announced++},
            finishBlock  : async () => {finished++; return null},
            isDestroyed  : false,
            setClock     : () => {}
        };

        ctrl.timeout = async () => {};

        const prevBlocker = Neo.main?.addon?.MainThreadBlocker;
        const prevVDom    = Neo.manager?.VDomUpdate;

        Neo.ns('Neo.main.addon', true);
        Neo.main.addon.MainThreadBlocker = {
            block: async () => {
                blocked++;
                throw new Error('simulated blocker error')
            }
        };
        Neo.ns('Neo.manager', true);
        Neo.manager.VDomUpdate = {watchdogThreshold: 5000};

        try {
            // Paused: must decline without calling announceBlock or MainThreadBlocker
            await ctrl.onFreezeClick();
            expect(announced).toBe(0);
            expect(blocked).toBe(0);
            expect(freezeBtn.disabled).toBe(true);
            expect(hint.text).toContain('paused');

            // Playing + blocker throws: must restore watchdogThreshold and re-enable Freeze
            view.settings.playing = true;
            await expect(ctrl.onFreezeClick()).rejects.toThrow('simulated blocker error');
            expect(announced).toBe(1);
            expect(blocked).toBe(1);
            expect(finished).toBe(1);
            expect(ctrl.isFreezing).toBe(false);
            expect(Neo.manager.VDomUpdate.watchdogThreshold).toBe(5000);
            expect(freezeBtn.disabled).toBe(false)
        } finally {
            Neo.main.addon.MainThreadBlocker = prevBlocker;
            Neo.manager.VDomUpdate           = prevVDom;
            ctrl.destroy()
        }
    });

    test('Portal multi-window catalog and SEO metadata register Aether Tunnel with valid URLs and MainThreadBlocker', () => {
        const multiWindow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/portal/resources/data/examples/multi-window.json'), 'utf8')),
              seo         = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/portal/resources/data/seo.json'), 'utf8')),
              neoCfg      = JSON.parse(fs.readFileSync(path.join(repoRoot, 'examples/worker/aetherTunnel/neo-config.json'), 'utf8')),
              entry       = multiWindow.find(item => item.id === 'aether-tunnel');

        expect(entry).toBeDefined();
        expect(entry).toMatchObject({
            alsoIn       : ['platform', 'charts'],
            environments : ['Desktop', 'Mobile'],
            family       : 'multi-window',
            featured     : false,
            hasLightCover: true,
            name         : 'Aether Tunnel',
            sharedWorkers: true,
            sourceUrl    : 'examples/worker/aetherTunnel',
            urls         : {
                devmode  : 'examples/worker/aetherTunnel/index.html',
                dist_dev : 'dist/development/examples/worker/aetherTunnel/index.html',
                dist_esm : 'dist/esm/examples/worker/aetherTunnel/index.html',
                dist_prod: 'dist/production/examples/worker/aetherTunnel/index.html'
            }
        });
        expect(fs.existsSync(path.join(repoRoot, entry.urls.devmode))).toBe(true);
        expect(neoCfg.mainThreadAddons).toContain('MainThreadBlocker');
        expect(seo['/examples/worker/aetherTunnel/index.html']).toMatchObject({
            schemaType: 'WebPage'
        })
    })
});
