import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'MainAddonBaseReadinessTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Base           from '../../../../../src/main/addon/Base.mjs';

test.describe('Neo.main.addon.Base readiness', () => {
    test('a failed load rejects queued calls and the next call retries', async () => {
        const error    = new Error('library unavailable');
        let   attempts = 0;

        class RetryAddon extends Base {
            static config = {
                className: 'Neo.test.main.addon.BaseReadinessRetry'
            };

            async loadFiles() {
                attempts++;

                if (attempts === 1) {
                    throw error
                }
            }

            echo(data) {
                return data
            }
        }

        RetryAddon = Neo.setupClass(RetryAddon);

        const unhandled   = [],
              onUnhandled = reason => unhandled.push(reason),
              addon       = Neo.create(RetryAddon, {preloadFilesDelay: 0}),
              first       = addon.cacheMethodCall({fn: 'echo', data: 'first'}),
              second      = addon.cacheMethodCall({fn: 'echo', data: 'second'});

        process.on('unhandledRejection', onUnhandled);

        try {
            expect(await Promise.allSettled([first, second])).toEqual([
                {status: 'rejected', reason: error},
                {status: 'rejected', reason: error}
            ]);
            expect(attempts).toBe(1);
            expect(addon.isReady).toBe(false);
            expect(addon.cache).toEqual([]);

            await new Promise(resolve => setImmediate(resolve));
            expect(unhandled).toEqual([]);

            const third = addon.cacheMethodCall({fn: 'echo', data: 'third'});

            expect(await third).toBe('third');
            await addon.ready();

            expect(attempts).toBe(2);
            expect(addon.isReady).toBe(true);
            expect(addon.cache).toEqual([])
        } finally {
            process.off('unhandledRejection', onUnhandled);
            addon.destroy()
        }
    });

    test('a throwing cached call does not stop the calls behind it', async () => {
        class ProcessingAddon extends Base {
            static config = {
                className: 'Neo.test.main.addon.BaseReadinessProcessing'
            };

            async loadFiles() {}

            handle(data) {
                if (data.fail) {
                    throw new Error('failed call')
                }

                return data.value
            }
        }

        ProcessingAddon = Neo.setupClass(ProcessingAddon);

        const addon = Neo.create(ProcessingAddon, {preloadFilesDelay: false});

        try {
            const settled = await Promise.allSettled([
                addon.cacheMethodCall({fn: 'handle', data: {value: 'first'}}),
                addon.cacheMethodCall({fn: 'handle', data: {fail: true}}),
                addon.cacheMethodCall({fn: 'handle', data: {value: 'third'}})
            ]);

            expect(settled).toEqual([
                {status: 'fulfilled', value: 'first'},
                {status: 'rejected', reason: expect.objectContaining({message: 'failed call'})},
                {status: 'fulfilled', value: 'third'}
            ]);

            await addon.ready();

            expect(addon.isReady).toBe(true);
            expect(addon.cache).toEqual([])
        } finally {
            addon.destroy()
        }
    })
});
