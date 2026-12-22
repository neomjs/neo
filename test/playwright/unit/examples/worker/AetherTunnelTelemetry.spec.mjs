import {setup} from '../../../setup.mjs';

const appName = 'AetherTunnelTelemetryUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {expect, test}                        from '@playwright/test';
import Neo                                   from '../../../../../src/Neo.mjs';
import * as core                             from '../../../../../src/core/_export.mjs';
import AeroTelemetry                         from '../../../../../examples/worker/aetherTunnel/canvas/AeroTelemetry.mjs';
import FluidSolver                           from '../../../../../examples/worker/aetherTunnel/canvas/FluidSolver.mjs';
import PolarRenderer                         from '../../../../../examples/worker/aetherTunnel/canvas/PolarRenderer.mjs';
import TelemetryGrid                         from '../../../../../examples/worker/aetherTunnel/TelemetryGrid.mjs';
import TelemetryStore                        from '../../../../../examples/worker/aetherTunnel/Store.mjs';
import TunnelRenderer                        from '../../../../../examples/worker/aetherTunnel/canvas/TunnelRenderer.mjs';
import TunnelViewport                        from '../../../../../examples/worker/aetherTunnel/Viewport.mjs';
import {PRESETS, PRESET_LIST, matchPresetId} from '../../../../../examples/worker/aetherTunnel/presets.mjs';
import {decodeTunnelHash, encodeTunnelHash}  from '../../../../../examples/worker/aetherTunnel/urlCodec.mjs';

test.describe('Aether Tunnel telemetry, polar renderer, grid, and URL codec', () => {
    test('encodes and decodes all five presets and rejects malformed hashes', () => {
        expect(PRESET_LIST.map(p => p.label)).toEqual([
            'Cruise 4°',
            'High-Lift 12°',
            'Deep Stall 22°',
            'Von Kármán Cylinder',
            'Venturi Nozzle'
        ]);

        for (const preset of PRESET_LIST) {
            const
                hash    = encodeTunnelHash(preset),
                decoded = decodeTunnelHash(hash),
                short   = decodeTunnelHash(`#aether=${preset.id}`);

            expect(hash.startsWith('#aether=')).toBe(true);
            expect(decoded.obstacle).toBe(preset.obstacle);
            expect(decoded.profile).toBe(preset.profile);
            expect(decoded.angle).toBe(preset.angle);
            expect(decoded.mode).toBe(preset.mode);
            expect(decoded.wind).toBeCloseTo(preset.wind, 2);
            expect(decoded.viscosity).toBeCloseTo(preset.viscosity, 2);
            expect(decoded.vorticity).toBe(preset.vorticity);
            expect(matchPresetId(decoded)).toBe(preset.id);
            expect(matchPresetId(short)).toBe(preset.id)
        }

        const
            custom        = {angle: 9, mode: 'pressure', obstacle: 'airfoil', profile: '0012', viscosity: 0.42, vorticity: 15, wind: 1.75},
            decodedCustom = decodeTunnelHash(encodeTunnelHash(custom));

        expect(decodedCustom).toMatchObject(custom);
        expect(matchPresetId(decodedCustom)).toBeNull();

        for (const bad of ['', '#other=1', '#aether=', '#aether=unknown', '#aether=o=cube', '#aether=a=999', '#aether=w=-5', '#aether=m=invalid']) {
            expect(decodeTunnelHash(bad)).toBeNull()
        }
    });

    test('integrates pure solver Cl, Cd, L/D, stall state, and polar trace from FluidSolver', () => {
        const
            solver    = Neo.create(FluidSolver, {height: 72, width: 144}),
            telemetry = Neo.create(AeroTelemetry, {sampleIntervalMs: 80});

        try {
            const samplePreset = (preset, now, rev) => {
                solver.setObstacle({angle: preset.angle, profile: preset.profile, shape: preset.obstacle});
                solver.reset(preset.wind);

                // The first steps after a reset still carry the pressure spike of the sudden start
                for (let i = 0; i < 400; i++) {
                    solver.step({
                        dt       : 0.016,
                        viscosity: preset.viscosity,
                        vorticity: preset.vorticity,
                        wind     : preset.wind
                    })
                }

                return telemetry.sample({
                    cpu             : solver,
                    fallback        : true,
                    force           : true,
                    gl              : null,
                    glState         : null,
                    now,
                    settings        : preset,
                    settingsRevision: rev
                })
            };

            const
                cruise   = samplePreset(PRESETS.cruise, 100, 1),
                highLift = samplePreset(PRESETS['high-lift'], 250, 2),
                stallRun = samplePreset({...PRESETS['deep-stall'], profile: '2412'}, 400, 3);

            expect(cruise.available).toBe(true);
            expect(cruise.stall).toBe(false);
            expect(cruise.cl).toBeGreaterThan(0);
            expect(cruise.cd).toBeGreaterThan(0.02);
            expect(cruise.pressureSamples.length).toBe(16);
            expect(cruise.reynolds).toBeGreaterThan(10000);
            expect(cruise.reference.cl).toBeGreaterThan(0);

            expect(highLift.cl).toBeGreaterThan(cruise.cl);
            expect(highLift.stall).toBe(false);

            expect(stallRun.stall).toBe(true);
            expect(stallRun.cd).toBeGreaterThan(highLift.cd);
            expect(stallRun.polarPoints.length).toBe(3);
            expect(stallRun.peakLd).toBeTruthy();

            // Verify throttle returns cached snapshot within sampleIntervalMs for the same revision
            const cached = telemetry.sample({
                cpu             : solver,
                fallback        : true,
                force           : false,
                gl              : null,
                glState         : null,
                now             : 420,
                settings        : {...PRESETS['deep-stall'], profile: '2412'},
                settingsRevision: 3
            });

            expect(cached).toBe(stallRun);

            const
                cylinder = samplePreset(PRESETS.karman, 600, 4),
                venturi  = samplePreset(PRESETS.venturi, 800, 5);

            expect(cylinder.available).toBe(true);
            expect(cylinder.stall).toBe(false);
            expect(cylinder.cd).toBeGreaterThan(0.5);
            expect(cylinder.reference).toBeNull();

            expect(venturi.available).toBe(true);
            expect(venturi.cl).toBe(0);
            expect(venturi.cd).toBeGreaterThan(0.05)
        } finally {
            telemetry.destroy();
            solver.destroy()
        }
    });

    test('separates pure solver telemetry from analytic reference, responds to zero/reversed pressure, and marks missing probes unavailable', () => {
        const telemetry = Neo.create(AeroTelemetry, {sampleIntervalMs: 80});

        try {
            const
                uniformField = {
                    samplePressure: () => 0,
                    sampleVelocity: () => ({u: 1.15, v: 0})
                },
                positiveGrad = {
                    samplePressure: (x, y) => (y >= 0.5 ? -0.06 : 0.06),
                    sampleVelocity: () => ({u: 1.15, v: 0})
                },
                reversedGrad = {
                    samplePressure: (x, y) => (y >= 0.5 ? 0.06 : -0.06),
                    sampleVelocity: () => ({u: 1.15, v: 0})
                };

            for (const angle of [4, 12, 22]) {
                const zeroRes = telemetry.integrateAirfoil({
                    field   : uniformField,
                    settings: {...PRESETS.cruise, angle}
                });

                expect(zeroRes.cl).toBe(0);
                expect(zeroRes.cd).toBe(0);
                expect(zeroRes.aftSpeed).toBeCloseTo(1, 5)
            }

            const
                posRes = telemetry.integrateAirfoil({field: positiveGrad, settings: PRESETS.cruise}),
                revRes = telemetry.integrateAirfoil({field: reversedGrad, settings: PRESETS.cruise});

            expect(posRes.cl).toBeGreaterThan(0.4);
            expect(revRes.cl).toBeLessThan(-0.4);

            // Missing probe must report available: false and never synthesize polar points
            const unavailable = telemetry.sample({
                cpu             : null,
                fallback        : false,
                force           : true,
                gl              : null,
                glState         : null,
                now             : 100,
                settings        : PRESETS.cruise,
                settingsRevision: 7
            });

            expect(unavailable.available).toBe(false);
            expect(unavailable.cl).toBeNull();
            expect(unavailable.cd).toBeNull();
            expect(unavailable.ldRatio).toBeNull();
            expect(unavailable.polarPoints.length).toBe(0);
            expect(unavailable.reference.cl).toBeGreaterThan(0.2);

            // Preserve valid zero viscosity across 0%, 1%, and 35%
            const
                solver = Neo.create(FluidSolver, {height: 36, width: 72}),
                re0    = telemetry.sample({cpu: solver, fallback: true, force: true, gl: null, glState: null, now: 200, settings: {...PRESETS.cruise, viscosity: 0},    settingsRevision: 8}).reynolds,
                re1    = telemetry.sample({cpu: solver, fallback: true, force: true, gl: null, glState: null, now: 300, settings: {...PRESETS.cruise, viscosity: 0.01}, settingsRevision: 9}).reynolds,
                re35   = telemetry.sample({cpu: solver, fallback: true, force: true, gl: null, glState: null, now: 400, settings: {...PRESETS.cruise, viscosity: 0.35}, settingsRevision: 10}).reynolds;

            expect(re0).toBe(1150000);
            expect(re1).toBe(1000000);
            expect(re35).toBe(184000);
            expect(re0).toBeGreaterThan(re1);
            expect(re1).toBeGreaterThan(re35);

            solver.destroy()
        } finally {
            telemetry.destroy()
        }
    });

    test('decides the stall state from a running average, also when every sample is forced', () => {
        const
            telemetry = Neo.create(AeroTelemetry),
            sample    = (speed, settingsRevision) => telemetry.sample({
                cpu     : {pressure: 'p', sample: ({field}) => field === 'u' ? speed * PRESETS.cruise.wind : 0, u: 'u', v: 'v'},
                fallback: true,
                force   : true,
                now     : 100,
                settings: PRESETS.cruise,
                settingsRevision
            }).stall;

        try {
            expect(sample(0,   1), 'reversed or still air behind the airfoil').toBe(true);
            expect(sample(0.4, 1), 'one faster sample does not clear the stall').toBe(true);
            expect(sample(0.4, 1)).toBe(true);
            expect(sample(0.4, 1), 'lasting faster flow does').toBe(false);
            expect(sample(0,   2), 'changed settings start a new average').toBe(true)
        } finally {
            telemetry.destroy()
        }
    });

    test('maps obstacle to shape on CPU TunnelRenderer resetFlow and setSettings for cylinder and venturi', () => {
        const
            solver        = Neo.create(FluidSolver, {height: 72, width: 144}),
            telemetry     = Neo.create(AeroTelemetry),
            prevCpu       = TunnelRenderer.cpu,
            prevFallback  = TunnelRenderer.fallback,
            prevTelemetry = TunnelRenderer.telemetry,
            prevSettings  = {...TunnelRenderer.settings},
            prevRev       = TunnelRenderer.settingsRevision,
            countSolid    = mask => mask.reduce((acc, cell) => acc + (cell ? 1 : 0), 0);

        try {
            TunnelRenderer.set({
                cpu             : solver,
                fallback        : true,
                settings        : {...PRESETS.cruise, playing: false},
                settingsRevision: 1,
                telemetry
            });

            TunnelRenderer.resetFlow({settingsRevision: 1});
            expect(solver.shape).toBe('airfoil');
            expect(countSolid(solver.mask)).toBe(countSolid(FluidSolver.buildMask({
                angle  : PRESETS.cruise.angle,
                height : 72,
                profile: PRESETS.cruise.profile,
                shape  : 'airfoil',
                width  : 144
            })));

            TunnelRenderer.setSettings({...PRESETS.karman, playing: false, settingsRevision: 2});
            expect(solver.shape).toBe('cylinder');
            expect(countSolid(solver.mask)).toBe(80);
            expect(TunnelRenderer.getTelemetry().settingsRevision).toBe(2);

            TunnelRenderer.resetFlow({settingsRevision: 3});
            expect(solver.shape).toBe('cylinder');
            expect(countSolid(solver.mask)).toBe(80);

            TunnelRenderer.setSettings({...PRESETS.venturi, playing: false, settingsRevision: 4});
            expect(solver.shape).toBe('venturi');
            expect(countSolid(solver.mask)).toBe(6022);
            expect(TunnelRenderer.getTelemetry().settingsRevision).toBe(4)
        } finally {
            TunnelRenderer.set({
                cpu             : prevCpu,
                fallback        : prevFallback,
                settings        : prevSettings,
                settingsRevision: prevRev,
                telemetry       : prevTelemetry
            });
            telemetry.destroy();
            solver.destroy()
        }
    });

    test('Viewport binds Record Run to one matching observation, ignores stale replies, and handles clipboard fallback honestly', async () => {
        const
            prevGetByPath = Neo.Main.getByPath,
            prevSetRoute  = Neo.Main.setRoute,
            prevClipboard = Neo.main.DomAccess.writeClipboardText,
            viewport      = Neo.create(TunnelViewport, {appName, parentId: 'test-root', windowId: 1});

        try {
            let
                pushedRevisions = [],
                releasePush     = null,
                nextTelemetry   = null,
                tunnel          = viewport.getReference('tunnel'),
                recordBtn       = viewport.getReference('record-button'),
                shareBtn        = viewport.getReference('share-button'),
                fallbackBox     = viewport.getReference('share-fallback'),
                grid            = viewport.getReference('telemetry-grid');

            viewport.timeout = () => new Promise(() => {});

            tunnel.pushSettings = patch => {
                pushedRevisions.push(patch.settingsRevision);

                return new Promise(resolve => {
                    releasePush = resolve
                })
            };
            tunnel.resetFlow    = () => Promise.resolve();
            tunnel.getTelemetry = () => Promise.resolve(nextTelemetry);

            // 1. Immediate preset click -> immediate Record Run waits for matching observation
            const presetTask = viewport.onPresetClick({component: {presetId: 'deep-stall'}});
            const targetRev  = viewport.settingsRevision;

            expect(recordBtn.disabled).toBe(true);

            // Stale reply from an earlier revision must be ignored
            nextTelemetry = {
                angle           : 4,
                available       : true,
                cd              : 0.05,
                cl              : 0.35,
                ldRatio         : 7.0,
                obstacle        : 'airfoil',
                profile         : '2412',
                reynolds        : 184000,
                settings        : {...PRESETS.cruise},
                settingsRevision: targetRev - 1,
                stall           : false,
                strouhal        : 0
            };
            expect(await viewport.refreshTelemetry(targetRev)).toBeNull();
            expect(viewport.latestTelemetry).toBeNull();

            // Queue Record Run while Deep Stall push is still pending, then resolve with matching Deep Stall observation
            const recordTask = viewport.onRecordRunClick();

            nextTelemetry = {
                angle           : 22,
                available       : true,
                cd              : 0.53,
                cl              : 1.46,
                ldRatio         : 2.75,
                obstacle        : 'airfoil',
                profile         : '0012',
                reynolds        : 372000,
                settings        : {...PRESETS['deep-stall']},
                settingsRevision: targetRev,
                stall           : true,
                strouhal        : 0
            };
            releasePush();
            await presetTask;

            const recorded = await recordTask;

            expect(recorded).toBeTruthy();
            expect(recorded.label).toBe('Deep Stall 22°');
            expect(recorded.angle).toBe(22);
            expect(recorded.cl).toBe(1.46);
            expect(recorded.stall).toBe(true);
            expect(recordBtn.disabled).toBe(false);

            // 2. Unavailable probe disables recording and never saves fallback numbers
            nextTelemetry = {
                angle            : 22,
                available        : false,
                cd               : null,
                cl               : null,
                ldRatio          : null,
                obstacle         : 'airfoil',
                profile          : '0012',
                reynolds         : 372000,
                settings         : {...PRESETS['deep-stall']},
                settingsRevision : targetRev,
                stall            : false,
                strouhal         : null,
                unavailableReason: 'Solver probe unavailable'
            };
            await viewport.refreshTelemetry(targetRev);
            expect(recordBtn.disabled).toBe(true);
            expect(await viewport.onRecordRunClick()).toBeNull();
            expect(grid.store.getCount()).toBe(1);

            // 3. Clipboard verification: true -> Link Copied, false/rejected -> honest fallback URL
            Neo.Main.getByPath = async () => 'https://neomjs.com/examples/worker/aetherTunnel/index.html';
            Neo.Main.setRoute  = async () => {};

            let   observedLabels = [];
            const origTimeout    = viewport.timeout;

            viewport.timeout = ms => {
                if (ms >= 1000) {
                    observedLabels.push(shareBtn.text);
                    return Promise.resolve()
                }

                return new Promise(() => {})
            };

            Neo.main.DomAccess.writeClipboardText = async () => true;
            expect(await viewport.onShareClick({component: shareBtn})).toBe(true);
            expect(observedLabels.at(-1)).toBe('Link Copied');
            expect(fallbackBox.hidden).toBe(true);

            Neo.main.DomAccess.writeClipboardText = async () => false;
            expect(await viewport.onShareClick({component: shareBtn})).toBe(false);
            expect(observedLabels.at(-1)).toBe('Link in URL');
            expect(fallbackBox.hidden).toBe(false);
            expect(fallbackBox.vdom.cn[1].value).toContain('#aether=');

            Neo.main.DomAccess.writeClipboardText = async () => {
                throw new Error('Clipboard denied')
            };
            expect(await viewport.onShareClick({component: shareBtn})).toBe(false);
            expect(observedLabels.at(-1)).toBe('Link in URL');
            expect(fallbackBox.hidden).toBe(false);

            viewport.timeout = origTimeout
        } finally {
            Neo.Main.getByPath                    = prevGetByPath;
            Neo.Main.setRoute                     = prevSetRoute;
            Neo.main.DomAccess.writeClipboardText = prevClipboard;
            viewport.destroy()
        }
    });

    test('TelemetryStore and TelemetryGrid record snapshots and sort by aerodynamic metrics', () => {
        const
            store = Neo.create(TelemetryStore),
            grid  = Neo.create(TelemetryGrid, {appName, store});

        try {
            const
                r1 = store.recordSnapshot({angle: 4,  cd: 0.05, cl: 0.65, label: 'Cruise 4°',     ldRatio: 13.0, mode: 'smoke',     obstacle: 'airfoil', profile: '2412', reynolds: 184000, stall: false, strouhal: 0, viscosity: 0.35, vorticity: 18, wind: 1.15}),
                r2 = store.recordSnapshot({angle: 22, cd: 0.48, cl: 0.72, label: 'Deep Stall 22°', ldRatio: 1.5,  mode: 'vorticity', obstacle: 'airfoil', profile: '0012', reynolds: 372000, stall: true,  strouhal: 0, viscosity: 0.22, vorticity: 28, wind: 1.60}),
                r3 = store.recordSnapshot({angle: 12, cd: 0.14, cl: 1.28, label: 'High-Lift 12°',  ldRatio: 9.1,  mode: 'smoke',     obstacle: 'airfoil', profile: '2412', reynolds: 263000, stall: false, strouhal: 0, viscosity: 0.30, vorticity: 22, wind: 1.45});

            expect([r1.id, r2.id, r3.id]).toEqual([1, 2, 3]);
            expect(store.getCount()).toBe(3);

            store.sorters = [{direction: 'DESC', property: 'ldRatio'}];
            expect(store.items.map(item => item.label)).toEqual(['Cruise 4°', 'High-Lift 12°', 'Deep Stall 22°']);

            store.sorters = [{direction: 'DESC', property: 'cl'}];
            expect(store.items.map(item => item.label)).toEqual(['High-Lift 12°', 'Deep Stall 22°', 'Cruise 4°']);

            expect(grid.renderObstacle({record: r1, value: 'airfoil'})).toBe('NACA 2412');
            expect(grid.renderState({record: r2, value: true}).text).toBe('STALL');
            expect(grid.renderState({record: r1, value: false}).text).toBe('Attached')
        } finally {
            grid.destroy();
            store.destroy()
        }
    });

    test('PolarRenderer draws both dark and light themes onto a 2D canvas context', async () => {
        const
            calls = [],
            ctx   = {
                arc        : (...args) => calls.push(['arc', args]),
                beginPath  : () => calls.push(['beginPath']),
                fill       : () => calls.push(['fill']),
                fillRect   : (...args) => calls.push(['fillRect', args]),
                fillText   : (...args) => calls.push(['fillText', args]),
                lineTo     : (...args) => calls.push(['lineTo', args]),
                moveTo     : (...args) => calls.push(['moveTo', args]),
                restore    : () => calls.push(['restore']),
                save       : () => calls.push(['save']),
                scale      : (...args) => calls.push(['scale', args]),
                setLineDash: (...args) => calls.push(['setLineDash', args]),
                stroke     : () => calls.push(['stroke']),
                strokeRect : (...args) => calls.push(['strokeRect', args])
            },
            mockCanvas = {height: 210, width: 420};

        PolarRenderer.set({
            canvas : mockCanvas,
            context: ctx,
            dpr    : 1,
            drawn  : false
        });

        PolarRenderer.setSnapshot({
            angle      : 12,
            cd         : 0.14,
            cl         : 1.28,
            ldRatio    : 9.1,
            peakLd     : {angle: 4, cd: 0.05, cl: 0.65, ldRatio: 13.0},
            polarPoints: [
                {angle: 4,  cd: 0.05, cl: 0.65, ldRatio: 13.0, stall: false},
                {angle: 12, cd: 0.14, cl: 1.28, ldRatio: 9.1,  stall: false},
                {angle: 22, cd: 0.48, cl: 0.72, ldRatio: 1.5,  stall: true}
            ],
            stall: false
        });

        expect(await PolarRenderer.whenDrawn()).toBe(true);
        expect(calls.some(([name]) => name === 'fillText')).toBe(true);
        expect(calls.some(([name]) => name === 'arc')).toBe(true);

        const darkCount = calls.length;

        PolarRenderer.theme = 'light';
        expect(calls.length).toBeGreaterThan(darkCount);

        calls.length = 0;
        PolarRenderer.setSnapshot({
            angle            : 4,
            available        : false,
            cd               : null,
            cl               : null,
            ldRatio          : null,
            obstacle         : 'airfoil',
            peakLd           : null,
            polarPoints      : [],
            profile          : '2412',
            stall            : false,
            unavailableReason: 'Solver probe unavailable'
        });

        expect(calls.some(([name, args]) => name === 'fillText' && String(args[0]).includes('Probe unavailable'))).toBe(true);
        expect(calls.some(([name]) => name === 'arc')).toBe(false);

        PolarRenderer.clearGraph()
    })
});
