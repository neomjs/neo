import {test, expect}            from '@playwright/test';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {pathToFileURL}           from 'node:url';
import {parseModule}             from '../../../../../buildScripts/docs/parser/index.mjs';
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
    });

    test('edits only comment spans for inline and multi-property layouts while preserving executable config keys, values, and idempotency', async () => {
        const cases = [
            {
                name: 'trailing-comment-after-property',
                body: [
                    'class Test {',
                    '    static config = {',
                    '        className: \'Neo.Test\',',
                    '        /** @member {Boolean} active_=false */',
                    '        active_: false, /** @member {String} name_=\'card\' */',
                    '        name_: \'card\'',
                    '    }',
                    '}',
                    'export default Test;',
                    ''
                ].join('\n')
            },
            {
                name: 'leading-comment-same-line-as-property',
                body: [
                    'class Test {',
                    '    static config = {',
                    '        className: \'Neo.Test\',',
                    '        /** @member {Boolean} active_=false */ active_: false,',
                    '        /** @member {String} name_=\'card\' */',
                    '        name_: \'card\'',
                    '    }',
                    '}',
                    'export default Test;',
                    ''
                ].join('\n')
            },
            {
                name: 'two-properties-on-one-line',
                body: [
                    'class Test {',
                    '    static config = {',
                    '        className: \'Neo.Test\',',
                    '        /** @member {Boolean} active_=false */ active_: false, /** @member {String} name_=\'card\' */ name_: \'card\'',
                    '    }',
                    '}',
                    'export default Test;',
                    ''
                ].join('\n')
            }
        ];

        for (const scenario of cases) {
            const caseDir  = path.join(tempDir, scenario.name),
                  testFile = path.join(caseDir, 'src/Test.mjs');

            fs.mkdirSync(path.dirname(testFile), {recursive: true});
            fs.mkdirSync(path.join(caseDir, 'buildScripts'), {recursive: true});
            fs.writeFileSync(path.join(caseDir, 'package.json'), JSON.stringify({name: 'neo.mjs'}), 'utf8');
            fs.writeFileSync(path.join(caseDir, 'buildScripts/myApps.json'), JSON.stringify({apps: []}), 'utf8');
            fs.writeFileSync(testFile, scenario.body, 'utf8');

            const firstPass = await addReactiveTags({cwd: caseDir, exitOnComplete: false, insideNeo: true});
            expect(firstPass, scenario.name).toEqual({modifiedCount: 2, skippedCount: 0});

            const afterFirst = fs.readFileSync(testFile, 'utf8');
            expect(() => parseModule(afterFirst), `${scenario.name} parses`).not.toThrow();

            const imported = await import(`${pathToFileURL(testFile).href}?t=${Date.now()}-${scenario.name}`);
            expect(Object.keys(imported.default.config), `${scenario.name} keys`).toEqual(['className', 'active_', 'name_']);
            expect(imported.default.config, `${scenario.name} values`).toEqual({
                className: 'Neo.Test',
                active_  : false,
                name_    : 'card'
            });

            const secondMissing = await findMissingReactiveTags({cwd: caseDir, insideNeo: true});
            expect(secondMissing, `${scenario.name} second scan`).toEqual([]);

            const secondPass = await addReactiveTags({cwd: caseDir, exitOnComplete: false, insideNeo: true});
            expect(secondPass, `${scenario.name} second pass`).toEqual({modifiedCount: 0, skippedCount: 0});
            expect(fs.readFileSync(testFile, 'utf8'), `${scenario.name} idempotent`).toBe(afterFirst)
        }
    });

    test('binds edits to writable scanned workspace files, leaves colliding local files and installed Engine dependencies byte-identical, and tags workspace overrides', async () => {
        const write = (rel, content) => {
            const full = path.join(tempDir, rel);
            fs.mkdirSync(path.dirname(full), {recursive: true});
            fs.writeFileSync(full, content, 'utf8');
            return full
        };

        write('package.json', JSON.stringify({name: 'my-workspace'}));
        write('buildScripts/myApps.json', JSON.stringify({apps: ['MyApp']}));

        const engineSource = [
            'class Test {',
            '    static config = {',
            '        className: \'Neo.Test\',',
            '        /** @member {Boolean} active_=false */',
            '        active_: false',
            '    }',
            '}',
            'export default Test;',
            ''
        ].join('\n');

        const localCollidingSource = [
            'class Other {',
            '    static config = {',
            '        className: \'Local.Other\',',
            '        /** @member {Number} count=42 */',
            '        count: 42',
            '    }',
            '}',
            'export default Other;',
            ''
        ].join('\n');

        const workspaceOverrideSource = [
            'import Test from \'../../../node_modules/neo.mjs/src/Test.mjs\';',
            'class Card extends Test {',
            '    static config = {',
            '        className: \'MyApp.view.Card\',',
            '        /** @member {Boolean} active=true */',
            '        active: true',
            '    }',
            '}',
            'export default Card;',
            ''
        ].join('\n');

        const engineFile   = write('node_modules/neo.mjs/src/Test.mjs', engineSource),
              localFile    = write('src/Test.mjs', localCollidingSource),
              overrideFile = write('apps/myapp/view/Card.mjs', workspaceOverrideSource);

        const missingBefore = await findMissingReactiveTags({cwd: tempDir});
        expect(missingBefore.map(item => `${item.className}.${item.configName}`)).toEqual(['MyApp.view.Card.active']);
        expect(missingBefore[0].filePath).toBe(path.resolve(overrideFile));

        const added = await addReactiveTags({cwd: tempDir, exitOnComplete: false});
        expect(added).toEqual({modifiedCount: 1, skippedCount: 0});

        // Both installed dependency and colliding local file stay byte-identical.
        expect(fs.readFileSync(engineFile, 'utf8')).toBe(engineSource);
        expect(fs.readFileSync(localFile, 'utf8')).toBe(localCollidingSource);

        // Legitimate workspace override receives @reactive and preserves executable config.
        const updatedOverride = fs.readFileSync(overrideFile, 'utf8');
        expect(updatedOverride).toContain('* @reactive');
        expect(() => parseModule(updatedOverride)).not.toThrow();

        const importedCard = await import(`${pathToFileURL(overrideFile).href}?t=${Date.now()}`);
        expect(Object.keys(importedCard.default.config)).toEqual(['className', 'active']);
        expect(importedCard.default.config).toEqual({className: 'MyApp.view.Card', active: true});

        // Second pass is idempotent even when local src/Test.mjs is also explicitly included in files.
        const secondPass = await addReactiveTags({
            cwd           : tempDir,
            exitOnComplete: false,
            files         : ['node_modules/neo.mjs/src/**/*.mjs', 'src/**/*.mjs', 'apps/myapp/**/*.mjs']
        });
        expect(secondPass).toEqual({modifiedCount: 0, skippedCount: 0});
        expect(fs.readFileSync(engineFile, 'utf8')).toBe(engineSource);
        expect(fs.readFileSync(localFile, 'utf8')).toBe(localCollidingSource);
        expect(fs.readFileSync(overrideFile, 'utf8')).toBe(updatedOverride)
    })
});
