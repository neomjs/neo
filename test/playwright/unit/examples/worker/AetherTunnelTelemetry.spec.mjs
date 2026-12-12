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

    test('integrates aerodynamic Cl, Cd, L/D, stall state, and polar trace from FluidSolver', () => {
        const
            solver    = Neo.create(FluidSolver, {height: 48, width: 96}),
            telemetry = Neo.create(AeroTelemetry, {sampleIntervalMs: 80});

        try {
            const samplePreset = (preset, now) => {
                solver.setObstacle({angle: preset.angle, profile: preset.profile, shape: preset.obstacle});
                solver.reset(preset.wind);

                for (let i = 0; i < 4; i++) {
                    solver.step({
                        dt       : 0.016,
                        viscosity: preset.viscosity,
                        vorticity: preset.vorticity,
                        wind     : preset.wind
                    })
                }

                return telemetry.sample({
                    cpu     : solver,
                    fallback: true,
                    force   : true,
                    gl      : null,
                    glState : null,
                    now,
                    settings: preset
                })
            };

            const
                cruise   = samplePreset(PRESETS.cruise, 100),
                highLift = samplePreset(PRESETS['high-lift'], 250),
                stallRun = samplePreset({...PRESETS['deep-stall'], profile: '2412'}, 400);

            expect(cruise.stall).toBe(false);
            expect(cruise.cl).toBeGreaterThan(0.2);
            expect(cruise.cd).toBeGreaterThan(0.015);
            expect(cruise.pressureSamples.length).toBe(16);
            expect(cruise.reynolds).toBeGreaterThan(10000);

            expect(highLift.cl).toBeGreaterThan(cruise.cl);
            expect(highLift.stall).toBe(false);

            expect(stallRun.stall).toBe(true);
            expect(stallRun.cd).toBeGreaterThan(highLift.cd);
            expect(stallRun.ldRatio).toBeLessThan(cruise.ldRatio);
            expect(stallRun.polarPoints.length).toBe(3);
            expect(stallRun.peakLd).toBeTruthy();

            // Verify throttle returns cached snapshot within sampleIntervalMs
            const cached = telemetry.sample({
                cpu     : solver,
                fallback: true,
                force   : false,
                gl      : null,
                glState : null,
                now     : 420,
                settings: PRESETS['high-lift']
            });

            expect(cached).toBe(stallRun);

            const
                cylinder = samplePreset(PRESETS.karman, 600),
                venturi  = samplePreset(PRESETS.venturi, 800);

            expect(cylinder.stall).toBe(false);
            expect(cylinder.cd).toBeGreaterThan(0.8);
            expect(cylinder.strouhal).toBeGreaterThan(0);

            expect(venturi.cl).toBe(0);
            expect(venturi.cd).toBeGreaterThan(0.05)
        } finally {
            telemetry.destroy();
            solver.destroy()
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

        PolarRenderer.clearGraph()
    })
});
