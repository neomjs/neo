import {test, expect}                            from '@playwright/test';
import fs                                        from 'node:fs/promises';
import os                                        from 'node:os';
import path                                      from 'node:path';
import {stampCatalogSource, stampExampleCatalog} from '../../../../../buildScripts/util/exampleCatalog.mjs';

const original = `[
    {
        "id": "new",
        "order": 10,
        "urls": {"since": "nested, not release"},
        "keywords": ["since", "{a}"]
    },
    {
        "id": "old",
        "since": "14.2.0",
        "order": 20
    }
]
`, expected = original.replace('        "urls":', '        "since": "14.4.0",\n        "urls":');

test.describe('example catalog release stamps', () => {
    test('preserves every existing line and nested field', () => {
        const result = stampCatalogSource(original, '14.4.0');

        expect(result).toBe(expected);
        expect(JSON.parse(result)[0]).toEqual({...JSON.parse(original)[0], since: '14.4.0'});
        expect(JSON.parse(result)[1]).toEqual(JSON.parse(original)[1]);
        expect(stampCatalogSource(result, '14.5.0')).toBe(result)
    });

    test('preserves CRLF and inserts before a first property when order is last or absent', () => {
        const source = '[\r\n    {\r\n        "id": "a",\r\n        "order": 7\r\n    },\r\n    {\r\n        "id": "b"\r\n    }\r\n]\r\n';

        expect(stampCatalogSource(source, '14.4.0')).toBe(source.replaceAll('        "id":', '        "since": "14.4.0",\r\n        "id":'))
    });

    test('a historical backfill only stamps IDs in its shipped catalog', () => {
        const source = original.replace('"since": "14.2.0",\n', '"name": "second",\n');

        expect(JSON.parse(stampCatalogSource(source, '14.3.0', new Set(['new']))).map(record => record.since)).toEqual(['14.3.0', undefined])
    });

    test('writes only changed indexed groups and is idempotent', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'neo-catalog-stamp-'));

        try {
            const first  = path.join(dir, 'first.json'),
                  second = path.join(dir, 'second.json'),
                  fixed  = new Date('2020-01-01T00:00:00Z');

            await fs.writeFile(path.join(dir, 'index.json'), '["first", "second"]');
            await fs.writeFile(first, original);
            await fs.writeFile(second, expected);
            await fs.utimes(second, fixed, fixed);

            expect(await stampExampleCatalog(dir, '14.4.0')).toBe(1);
            expect(await fs.readFile(first, 'utf8')).toBe(expected);
            expect((await fs.stat(second)).mtimeMs).toBe(fixed.getTime());

            await fs.utimes(first, fixed, fixed);
            expect(await stampExampleCatalog(dir, '14.4.0')).toBe(0);
            expect((await fs.stat(first)).mtimeMs).toBe(fixed.getTime());
            expect((await fs.stat(second)).mtimeMs).toBe(fixed.getTime())
        } finally {
            await fs.rm(dir, {recursive: true, force: true})
        }
    });

    test('refuses an unexpectedly compact unstamped group before changing any file', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'neo-catalog-stamp-'));

        try {
            const good = path.join(dir, 'good.json');

            await fs.writeFile(path.join(dir, 'index.json'), '["good", "compact"]');
            await fs.writeFile(good, original);
            await fs.writeFile(path.join(dir, 'compact.json'), '[{"id":"compact","order":1}]');

            await expect(stampExampleCatalog(dir, '14.4.0')).rejects.toThrow('Catalog record compact needs a separate property line');
            expect(await fs.readFile(good, 'utf8')).toBe(original)
        } finally {
            await fs.rm(dir, {recursive: true, force: true})
        }
    })
})
