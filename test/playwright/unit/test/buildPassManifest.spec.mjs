import {execFileSync}                                                from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                      from 'node:os';
import path                                                          from 'node:path';
import {fileURLToPath}                                               from 'node:url';
import {test, expect}                                                from '@playwright/test';
import {buildPassManifest, collectPassedSurfaces}                    from '../../buildPassManifest.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

test.describe('buildPassManifest', () => {
    test('collects sorted, deduplicated passed surfaces and excludes skipped or failed tests', () => {
        const mainReport = {
            suites: [{
                title : 'state/Provider.spec.mjs',
                file  : 'state/Provider.spec.mjs',
                suites: [{
                    title: 'Neo.state.Provider',
                    specs: [{
                        title: 'hasStore checks ancestor chain',
                        file : 'state/Provider.spec.mjs',
                        tests: [{
                            expectedStatus: 'passed',
                            status        : 'expected',
                            results       : [{status: 'passed'}]
                        }]
                    }, {
                        title: 'skipped test does not count as pass evidence',
                        file : 'state/Provider.spec.mjs',
                        tests: [{
                            expectedStatus: 'skipped',
                            status        : 'expected',
                            results       : [{status: 'skipped'}]
                        }]
                    }, {
                        title: 'failed test is excluded',
                        file : 'state/Provider.spec.mjs',
                        tests: [{
                            expectedStatus: 'passed',
                            status        : 'unexpected',
                            results       : [{status: 'failed'}]
                        }]
                    }]
                }]
            }]
        };
        const tzReport = {
            suites: [{
                title: 'util/Date.spec.mjs',
                file : 'test/playwright/unit/util/Date.spec.mjs',
                specs: [{
                    title: 'preserves UTC day boundaries',
                    tests: [{
                        expectedStatus: 'passed',
                        status        : 'expected',
                        results       : [{status: 'passed'}]
                    }]
                }]
            }]
        };

        const surfaces = collectPassedSurfaces([mainReport, tzReport, tzReport]);

        expect(surfaces).toEqual([
            'test/playwright/unit/state/Provider.spec.mjs › Neo.state.Provider › hasStore checks ancestor chain',
            'test/playwright/unit/util/Date.spec.mjs › preserves UTC day boundaries'
        ]);
    });

    test('builds an execution-bound v1 payload and rejects invalid execution coordinates', () => {
        const report = {
            suites: [{
                title: 'test/unitRunPolicy.spec.mjs',
                file : 'test/unitRunPolicy.spec.mjs',
                specs: [{
                    title: 'policy test',
                    tests: [{
                        expectedStatus: 'passed',
                        status        : 'expected',
                        results       : [{status: 'passed'}]
                    }]
                }]
            }]
        };

        const manifest = buildPassManifest({
            runId     : '123456',
            jobId     : '789012',
            runAttempt: '2',
            jobName   : 'unit',
            reports   : [report]
        });

        expect(manifest).toEqual({
            version   : 1,
            runId     : 123456,
            jobId     : 789012,
            runAttempt: 2,
            jobName   : 'unit',
            surfaces  : ['test/playwright/unit/test/unitRunPolicy.spec.mjs › policy test']
        });

        expect(() => buildPassManifest({runId: 0, jobId: 1, runAttempt: 1, reports: [report]})).toThrow(RangeError);
        expect(() => buildPassManifest({runId: 1, jobId: 'bad', runAttempt: 1, reports: [report]})).toThrow(RangeError);
        expect(() => buildPassManifest({runId: 1, jobId: 2, runAttempt: 0, reports: [report]})).toThrow(RangeError);
        expect(() => buildPassManifest({runId: 1, jobId: 2, runAttempt: 1, jobName: '   ', reports: [report]})).toThrow(TypeError);
    });

    test('CLI discovers unit-family results.json reports and writes compact UTF-8 pass-manifest JSON', () => {
        const workDir = mkdtempSync(path.join(tmpdir(), 'neo-pass-manifest-'));

        try {
            const mainDir   = path.join(workDir, 'main'),
                  plus14Dir = path.join(workDir, 'plus14'),
                  outPath   = path.join(workDir, 'pass-manifest.json');

            mkdirSync(mainDir, {recursive: true});
            mkdirSync(plus14Dir, {recursive: true});

            writeFileSync(path.join(mainDir, 'results.json'), JSON.stringify({
                suites: [{
                    title: 'core/Base.spec.mjs',
                    file : 'core/Base.spec.mjs',
                    specs: [{
                        title: 'constructs instances',
                        tests: [{expectedStatus: 'passed', status: 'expected', results: [{status: 'passed'}]}]
                    }]
                }]
            }));
            writeFileSync(path.join(plus14Dir, 'results.json'), JSON.stringify({
                suites: [{
                    title: 'util/Date.spec.mjs',
                    file : 'util/Date.spec.mjs',
                    specs: [{
                        title: 'handles +14 offset',
                        tests: [{expectedStatus: 'passed', status: 'expected', results: [{status: 'passed'}]}]
                    }]
                }]
            }));

            execFileSync(process.execPath, [
                'test/playwright/buildPassManifest.mjs',
                '--run-id', '42',
                '--job-id', '99',
                '--run-attempt', '1',
                '--job-name', 'unit',
                '--root', workDir,
                '--out', outPath
            ], {cwd: repoRoot, encoding: 'utf8'});

            const written = JSON.parse(readFileSync(outPath, 'utf8'));

            expect(written).toEqual({
                version   : 1,
                runId     : 42,
                jobId     : 99,
                runAttempt: 1,
                jobName   : 'unit',
                surfaces  : [
                    'test/playwright/unit/core/Base.spec.mjs › constructs instances',
                    'test/playwright/unit/util/Date.spec.mjs › handles +14 offset'
                ]
            });
        } finally {
            rmSync(workDir, {recursive: true, force: true});
        }
    });
});
