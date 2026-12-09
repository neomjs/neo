import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'WorkerGenerationTest'
    }
});

import {test, expect}             from '@playwright/test';
import Neo                        from '../../../../src/Neo.mjs';
import * as core                  from '../../../../src/core/_export.mjs';
import {getWorkerGenerationQuery} from '../../../../src/util/WorkerGeneration.mjs';

/**
 * The worker-URL query, one row per case a caller can reach. Two of them are the reason this module exists:
 *
 * 1. A build's URL keeps the exact `?buildId=` it had before `workerGeneration` existed, so a built mode cannot
 *    change behavior by carrying a dev-only key.
 * 2. `development` mode, which has no build, gains an opt-in `?workerGeneration=` that a browser keys a SharedWorker
 *    by, so one window can start a fresh worker generation while the tabs still open keep theirs.
 *
 * The rest are the near-misses: a token that must not reach a dist build, and the encodings that travel in a URL.
 */
test.describe('Neo.worker.WorkerGeneration', () => {
    const rows = [
        ['build',                       {buildId: 'm1x2', environment: 'dist/production'},                          '?buildId=m1x2'],
        ['build, generation also set',  {buildId: 'm1x2', environment: 'dist/production', workerGeneration: '7'}, '?buildId=m1x2'],
        ['build id wins in dev',        {buildId: 'm1x2', environment: 'development',     workerGeneration: '7'}, '?buildId=m1x2'],
        ['source mode, rotated',        {buildId: null,   environment: 'development',     workerGeneration: '7'}, '?workerGeneration=7'],
        ['source mode, unset',          {buildId: null,   environment: 'development'},                            ''],
        ['source mode, empty token',    {buildId: null,   environment: 'development',     workerGeneration: ''},  ''],
        ['dist/development, token set', {buildId: null,   environment: 'dist/development', workerGeneration: '7'}, ''],
        ['dist/production, no build',   {buildId: null,   environment: 'dist/production', workerGeneration: '7'}, ''],
        ['dist/esm, token set',         {buildId: null,   environment: 'dist/esm',        workerGeneration: '7'}, ''],
        ['value needing encoding',      {buildId: null,   environment: 'development',     workerGeneration: 'a b&c'}, '?workerGeneration=a%20b%26c'],
        ['no config at all',            undefined,                                                                  '']
    ];

    for (const [name, config, expected] of rows) {
        test(name, () => {
            expect(getWorkerGenerationQuery(config)).toBe(expected)
        })
    }

    test('a rotated token and its successor are different worker URLs', () => {
        const first  = getWorkerGenerationQuery({environment: 'development', workerGeneration: '7'}),
              second = getWorkerGenerationQuery({environment: 'development', workerGeneration: '8'});

        expect(first).not.toBe(second)
    })
});
