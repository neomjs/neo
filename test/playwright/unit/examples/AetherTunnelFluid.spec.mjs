import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'AetherTunnelUnitTest',
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import FluidSolver    from '../../../../examples/worker/aetherTunnel/canvas/FluidSolver.mjs';

test.describe('Aether Tunnel fluid geometry and CPU fallback solver', () => {
    test('NACA thickness peaks near thirty percent chord and camber separates the profiles', () => {
        expect(FluidSolver.thickness('2412', 0.3)).toBeGreaterThan(0.11);
        expect(FluidSolver.thickness('2412', 0.3)).toBeLessThan(0.125);
        expect(FluidSolver.camber('2412', 0.4)).toBeGreaterThan(0.015);
        expect(FluidSolver.camber('0012', 0.4)).toBe(0)
    });

    test('obstacle masks cover airfoil cylinder and venturi bodies', () => {
        let count    = mask => mask.reduce((sum, value) => sum + (value ? 1 : 0), 0),
            airfoil  = FluidSolver.buildMask({angle: 4, height: 128, profile: '2412', shape: 'airfoil', width: 256}),
            tilted   = FluidSolver.buildMask({angle: 22, height: 128, profile: '2412', shape: 'airfoil', width: 256}),
            cylinder = FluidSolver.buildMask({height: 128, shape: 'cylinder', width: 256}),
            venturi  = FluidSolver.buildMask({height: 128, shape: 'venturi', width: 256});

        expect(count(airfoil)).toBeGreaterThan(200);
        expect(count(tilted)).toBeGreaterThan(200);
        expect(count(cylinder)).toBeGreaterThan(200);
        expect(count(venturi)).toBeGreaterThan(4000);
        expect(airfoil).not.toEqual(tilted)
    });

    test('CPU fallback step keeps inflow dye and zero velocity inside the obstacle', () => {
        let solver = Neo.create(FluidSolver, {height: 72, width: 144});

        solver.setObstacle({angle: 4, profile: '2412', shape: 'airfoil'});

        for (let i=0; i < 12; i++) {
            solver.step({dt: 0.016, viscosity: 0.35, vorticity: 18, wind: 1.15})
        }

        let dyeTotal   = solver.dye.reduce((sum, value) => sum + value, 0),
            solidSpeed = 0;

        solver.mask.forEach((value, idx) => {
            if (value) {
                solidSpeed = Math.max(solidSpeed, Math.hypot(solver.u[idx], solver.v[idx]))
            }
        });

        expect(dyeTotal).toBeGreaterThan(0);
        expect(solidSpeed).toBe(0);
        expect(solver.renderPixels({mode: 'smoke'})).toHaveLength(144 * 72 * 4)
    });

    test('positive angle of attack pitches the airfoil nose up', () => {
        let mask  = FluidSolver.buildMask({angle: 22, height: 128, profile: '2412', shape: 'airfoil', width: 256}),
            left  = [],
            right = [];

        mask.forEach((value, idx) => {
            if (value) {
                let col = idx % 256,
                    y   = 1 - (Math.floor(idx / 256) + 0.5) / 128;

                (col < 97 ? left : right).push(y)
            }
        });

        let mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

        expect(left.length).toBeGreaterThan(0);
        expect(right.length).toBeGreaterThan(0);
        expect(mean(left)).toBeGreaterThan(mean(right))
    });

    test('cylinder inflow seed stops after three hundred steps', () => {
        let solver = Neo.create(FluidSolver, {height: 72, width: 144});

        solver.setObstacle({shape: 'cylinder'});
        expect(solver.steps).toBe(0);

        solver.steps = 299;
        solver.step({dt: 0.016, viscosity: 0.35, vorticity: 18, wind: 1.15});
        expect(solver.v[36 * 144]).not.toBe(0);

        solver.step({dt: 0.016, viscosity: 0.35, vorticity: 18, wind: 1.15});
        expect(solver.steps).toBe(301);
        expect(solver.v[36 * 144]).toBe(0);

        solver.reset(1.15);
        expect(solver.steps).toBe(0)
    })
});
