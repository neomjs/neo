import {test, expect}            from '@playwright/test';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {addReactiveTags}         from '../../../../../buildScripts/helpers/addReactiveTags.mjs';
import {checkReactiveTags}       from '../../../../../buildScripts/helpers/checkReactiveTags.mjs';
import {findMissingReactiveTags} from '../../../../../buildScripts/helpers/reactiveTagsCore.mjs';

test.describe('reactive-tag helpers (native Acorn, zero all.json)', () => {
    let tempDir;

    test.beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-reactive-tags-'))
    });

    test.afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true})
    });

    test('detects direct and inherited missing @reactive tags without all.json, ignores prose mentions, and adds tags cleanly', async () => {
        const write = (rel, content) => {
            const full = path.join(tempDir, rel);
            fs.mkdirSync(path.dirname(full), {recursive: true});
            fs.writeFileSync(full, content, 'utf8');
            return full
        };

        write('package.json', JSON.stringify({name: 'neo.mjs'}));
        write('buildScripts/myApps.json', JSON.stringify({apps: []}));

        const parentFile = write('src/core/Parent.mjs', [
            'class Parent {',
            '    static config = {',
            '        className: \'Neo.core.Parent\',',
            '        /**',
            '         * Mentions @reactive in prose only, without a real tag.',
            '         * @member {String} label_=\'hi\'',
            '         */',
            '        label_: \'hi\',',
            '        /**',
            '         * @member {Boolean} disabled_=false',
            '         * @reactive',
            '         */',
            '        disabled_: false',
            '    }',
            '}',
            'export default Parent;',
            ''
        ].join('\n'));

        const childFile = write('src/core/Child.mjs', [
            'import Parent from \'./Parent.mjs\';',
            'class Child extends Parent {',
            '    static config = {',
            '        className: \'Neo.core.Child\',',
            '        /** @member {String} label=\'override\' */',
            '        label: \'override\'',
            '    }',
            '}',
            'export default Child;',
            ''
        ].join('\n'));

        expect(fs.existsSync(path.join(tempDir, 'docs/output/all.json'))).toBe(false);

        const missingBefore = await findMissingReactiveTags({cwd: tempDir, insideNeo: true});
        expect(missingBefore.map(item => `${item.className}.${item.configName}`).sort()).toEqual([
            'Neo.core.Child.label',
            'Neo.core.Parent.label_'
        ]);

        const checkedBefore = await checkReactiveTags({cwd: tempDir, exitOnComplete: false, insideNeo: true});
        expect(checkedBefore).toHaveLength(2);

        const added = await addReactiveTags({cwd: tempDir, exitOnComplete: false, insideNeo: true});
        expect(added).toEqual({modifiedCount: 2, skippedCount: 0});

        expect(fs.readFileSync(parentFile, 'utf8')).toContain('         * @reactive\n         */\n        label_:');
        expect(fs.readFileSync(childFile, 'utf8')).toContain('        /**\n         * @member {String} label=\'override\'\n         * @reactive\n         */\n        label:');

        const missingAfter = await findMissingReactiveTags({cwd: tempDir, insideNeo: true});
        expect(missingAfter).toEqual([])
    })
});
