import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'LongMemoryProviderTest'
    }
});

import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import LongMemoryProvider from '../../../../src/ai/memory/LongMemoryProvider.mjs';

const isNodeTest = Boolean(process.env.NODE_TEST_CONTEXT);

let expect, test;

if (isNodeTest) {
    const assert = (await import('node:assert/strict')).default;

    test = (await import('node:test')).test;

    expect = actual => ({
        toBeGreaterThan: value => assert.ok(actual > value, `expected ${actual} to be greater than ${value}`),
        toContain      : value => assert.ok(actual.includes(value), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(value)}`)
    })
} else {
    ({expect, test} = await import('@playwright/test'))
}

test.describe('Neo.ai.memory.LongMemoryProvider', () => {
    test('ingests and recalls through the lazily loaded LongMemory client', async () => {
        const provider = Neo.create(LongMemoryProvider);

        try {
            await provider.ingest({user_id: 'alice', text: 'I prefer TypeScript'});

            const result = await provider.recall({text: 'What language?', mode: 'strict'});

            expect(result.items.length).toBeGreaterThan(0);
            expect(result.context.text).toContain('TypeScript')
        } finally {
            await provider.close()
        }
    })
});
