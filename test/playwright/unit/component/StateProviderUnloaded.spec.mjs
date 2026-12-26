import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'StateProviderUnloadedTest'
    }
});

import {execFileSync}  from 'node:child_process';
import fs              from 'node:fs';
import path            from 'node:path';
import {pathToFileURL} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Container       from '../../../../src/container/Base.mjs';
import Label           from '../../../../src/component/Label.mjs';

const repoRoot = path.resolve(import.meta.dirname, '../../../../');

test.describe('Inline stateProvider when Neo.state.Provider is unloaded (#23957)', () => {
    test('isolated fresh Node realm logs actionable error without module and resolves bindings with module: StateProvider', () => {
        const setupUrl     = pathToFileURL(path.join(repoRoot, 'test/playwright/setup.mjs')).href,
              neoUrl       = pathToFileURL(path.join(repoRoot, 'src/Neo.mjs')).href,
              coreUrl      = pathToFileURL(path.join(repoRoot, 'src/core/_export.mjs')).href,
              containerUrl = pathToFileURL(path.join(repoRoot, 'src/container/Base.mjs')).href,
              labelUrl     = pathToFileURL(path.join(repoRoot, 'src/component/Label.mjs')).href,
              providerUrl  = pathToFileURL(path.join(repoRoot, 'src/state/Provider.mjs')).href;

        const script = `
            import {setup}   from ${JSON.stringify(setupUrl)};
            setup({appConfig: {name: 'FreshRealmStateProviderTest'}});
            import Neo       from ${JSON.stringify(neoUrl)};
            import * as core from ${JSON.stringify(coreUrl)};
            import Container from ${JSON.stringify(containerUrl)};
            import Label     from ${JSON.stringify(labelUrl)};

            const errors        = [];
            const originalError = console.error;
            console.error       = (...args) => errors.push(args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)));

            const unloadedBefore = Neo.ns('Neo.state.Provider') === undefined;

            const brokenView = Neo.create({
                module       : Container,
                appName      : 'FreshRealmStateProviderTest',
                stateProvider: {
                    data: {
                        count: 1
                    }
                },
                items: [{
                    module: Label,
                    bind  : {
                        text: data => 'Count: ' + data.count
                    }
                }]
            });

            const brokenStateProvider = brokenView.stateProvider;
            const brokenLabelText     = brokenView.items[0].text;
            brokenView.destroy();
            console.error = originalError;

            const {default: StateProvider} = await import(${JSON.stringify(providerUrl)});

            const workingView = Neo.create({
                module       : Container,
                appName      : 'FreshRealmStateProviderTest',
                stateProvider: {
                    module: StateProvider,
                    data  : {
                        count: 42
                    }
                },
                items: [{
                    module: Label,
                    bind  : {
                        text: data => 'Count: ' + data.count
                    }
                }]
            });

            const initialText = workingView.items[0].text;
            workingView.setState({count: 99});
            const updatedText = workingView.items[0].text;
            const hasProvider = workingView.stateProvider instanceof StateProvider;
            workingView.destroy();

            process.stdout.write(JSON.stringify({
                brokenLabelText,
                brokenStateProvider,
                errors,
                hasProvider,
                initialText,
                unloadedBefore,
                updatedText
            }));
        `;

        const raw    = execFileSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8'}),
              result = JSON.parse(raw);

        expect(result.unloadedBefore).toBe(true);
        expect(result.brokenStateProvider).toBeNull();
        expect(result.errors.length).toBe(1);
        expect(result.errors[0][0]).toContain('Neo.state.Provider');
        expect(result.errors[0][0]).toContain("import Provider from '../../../node_modules/neo.mjs/src/state/Provider.mjs';");
        expect(result.errors[0][0]).toContain('module: Provider');

        expect(result.hasProvider).toBe(true);
        expect(result.initialText).toBe('Count: 42');
        expect(result.updatedText).toBe('Count: 99');
    });

    test('in-worker Abstract#beforeSetStateProvider reports actionable error when unloaded and succeeds once StateProvider is imported', async () => {
        const originalError = console.error,
              hadStateNs    = Boolean(Neo.state),
              savedProvider = Neo.state?.Provider,
              errors        = [];

        console.error = (...args) => errors.push(args);

        if (hadStateNs) {
            delete Neo.state.Provider;
        }

        let brokenView, workingView;

        try {
            expect(Neo.ns('Neo.state.Provider')).toBeUndefined();

            brokenView = Neo.create({
                module       : Container,
                appName      : 'StateProviderUnloadedTest',
                stateProvider: {
                    data: {
                        count: 1
                    }
                },
                items: [{
                    module: Label,
                    bind  : {
                        text: data => `Count: ${data.count}`
                    }
                }]
            });

            expect(brokenView.stateProvider).toBeNull();
            expect(errors.length).toBe(1);
            expect(errors[0][0]).toContain('Neo.state.Provider');
            expect(errors[0][0]).toContain('../../../node_modules/neo.mjs/src/state/Provider.mjs');
            expect(errors[0][0]).toContain('module: Provider');
        } finally {
            brokenView?.destroy();
            console.error = originalError;

            if (savedProvider) {
                Neo.state.Provider = savedProvider;
            }
        }

        const {default: StateProvider} = await import('../../../../src/state/Provider.mjs');

        try {
            workingView = Neo.create({
                module       : Container,
                appName      : 'StateProviderUnloadedTest',
                stateProvider: {
                    module: StateProvider,
                    data  : {
                        count: 7
                    }
                },
                items: [{
                    module: Label,
                    bind  : {
                        text: data => `Count: ${data.count}`
                    }
                }]
            });

            expect(workingView.stateProvider).toBeInstanceOf(StateProvider);
            expect(workingView.items[0].text).toBe('Count: 7');

            workingView.setState({count: 12});
            expect(workingView.items[0].text).toBe('Count: 12');
        } finally {
            workingView?.destroy();
        }
    });

    test('StateProviders.md and ComponentModels.md inline stateProvider live-preview blocks import StateProvider and set module', () => {
        const guidePaths = [
            'learn/guides/datahandling/StateProviders.md',
            'learn/gettingstarted/ComponentModels.md'
        ];

        let checkedBlocks = 0;

        for (const relPath of guidePaths) {
            const markdown = fs.readFileSync(path.join(repoRoot, relPath), 'utf8'),
                  matches  = [...markdown.matchAll(/```javascript\s+live-preview\n([\s\S]*?)```/g)];

            expect(matches.length, `${relPath} has live-preview blocks`).toBeGreaterThan(0);

            for (const match of matches) {
                const block        = match[1],
                      inlineBlocks = [...block.matchAll(/stateProvider\s*:\s*\{([\s\S]*?)\}/g)];

                if (inlineBlocks.length === 0) {
                    continue;
                }

                checkedBlocks++;
                expect(block, `${relPath} imports StateProvider`).toMatch(
                    /import\s+StateProvider\s+from\s+['"]\.\.\/state\/Provider\.mjs['"];/
                );

                for (const inlineMatch of inlineBlocks) {
                    expect(inlineMatch[1], `${relPath} inline stateProvider declares module: StateProvider`).toMatch(
                        /module\s*:\s*StateProvider\b/
                    );
                }
            }
        }

        expect(checkedBlocks).toBe(8);
    });
});
