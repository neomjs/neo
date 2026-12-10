import {test, expect} from '@playwright/test';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

test.describe('docs doclet pipeline — deterministic source order (#17499)', () => {
    let parse;

    test.beforeAll(async () => {
        ({parse} = await import(
            '../../../../buildScripts/docs/docletPipeline/index.mjs'
        ))
    });

    test('two discovery permutations generate the same doclets', async () => {
        const
            tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-doclet-order-')),
            alpha   = path.join(tempDir, 'Alpha.mjs'),
            beta    = path.join(tempDir, 'Beta.mjs');

        fs.writeFileSync(alpha, `/** @class Alpha */\nexport default class Alpha {}\n`);
        fs.writeFileSync(beta, `/** @class Beta @augments Alpha */\nexport default class Beta {}\n`);

        const
            forward  = [alpha, beta],
            reverse  = [beta, alpha],
            discover = files => async () => files.slice(),
            options  = {
                access        : 'all',
                files         : [path.join(tempDir, '*.mjs')],
                includePattern: '.+\\.(m)js(doc)?$',
                recurse       : true,
                undocumented  : false
            };

        try {
            // Observe the production list at the runner boundary. A parser version that happens to
            // normalize this tiny fixture internally must not make deletion of our order boundary
            // green.
            const observedOrders = [];
            const observeOrder   = async runnerOptions => {
                observedOrders.push(runnerOptions.files.slice());
                return []
            };

            await parse(options, {glob: discover(reverse), runJSDoc: observeOrder});
            await parse(options, {glob: discover(forward), runJSDoc: observeOrder});

            expect(observedOrders[0]).toEqual(observedOrders[1]);

            const
                first  = await parse(options, {glob: discover(reverse)}),
                second = await parse(options, {glob: discover(forward)});

            expect(first.length, 'non-vacuity: the fixture produced real JSDoc records')
                .toBeGreaterThan(0);
            expect(first).toEqual(second)
        } finally {
            fs.rmSync(tempDir, {recursive: true, force: true})
        }
    })

    test('explicit node_modules/neo.mjs roots are discovered, other dependencies are not (#23936)', async () => {
        const
            tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-doclet-engine-')),
            cwd     = process.cwd(),
            files   = [
                'apps/probe/view/Viewport.mjs',
                'node_modules/neo.mjs/src/button/Base.mjs',
                'node_modules/neo.mjs/docs/app/view/MainContainer.mjs',
                'node_modules/neo.mjs/src/node_modules/neo.mjs/src/Dup.mjs',
                'apps/probe/node_modules/neo.mjs/src/Leak.mjs',
                'node_modules/other-pkg/src/Other.mjs'
            ];

        for (const file of files) {
            fs.mkdirSync(path.dirname(path.join(tempDir, file)), {recursive: true});
            fs.writeFileSync(path.join(tempDir, file), `/** @class X */\nexport default class X {}\n`)
        }

        try {
            process.chdir(tempDir);

            let observed;

            await parse({
                files: [
                    'node_modules/neo.mjs/src/**/*.mjs',
                    'node_modules/neo.mjs/docs/app/**/*.mjs',
                    'apps/probe/**/*.mjs',
                    'apps/probe/node_modules/**/*.mjs',
                    'node_modules/neo.mjs/src/node_modules/**/*.mjs',
                    'node_modules/*/src/**/*.mjs'
                ]
            }, {runJSDoc: async runnerOptions => {observed = runnerOptions.files.slice(); return []}});

            expect(observed).toEqual([
                'apps/probe/view/Viewport.mjs',
                'node_modules/neo.mjs/docs/app/view/MainContainer.mjs',
                'node_modules/neo.mjs/src/button/Base.mjs'
            ])
        } finally {
            process.chdir(cwd);
            fs.rmSync(tempDir, {recursive: true, force: true})
        }
    })
});
