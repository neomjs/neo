import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __filename = fileURLToPath(import.meta.url),
    __dirname  = path.dirname(__filename),
    modulePath = path.resolve(__dirname, '../../../../../buildScripts/util/check-theme-surfaces.mjs'),
    VIEW       = 'resources/css/src/apps/workstation/Viewport.css';

/**
 * check-theme-surfaces.mjs — Workstation wears its theme.
 *
 * Every case drives the real `collectThemeSurfaceFailures` against a fixture repository written to a temp tree.
 * Nothing here reads the repository's own sheets: a guard asserted against the tree it guards passes for as long as
 * the tree is clean, and stops testing the guard the moment someone fixes the tree.
 */
test.describe('check-theme-surfaces.mjs — Workstation wears its theme (#22726)', () => {
    let collectThemeSurfaceFailures, root;

    test.beforeAll(async () => {
        ({collectThemeSurfaceFailures} = await import(modulePath))
    });

    test.beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-surfaces-'))
    });

    test.afterEach(() => {
        root && fs.rmSync(root, {force: true, recursive: true})
    });

    /**
     * Writes the fixture files, keyed by their path below the fixture root, and runs the guard over them.
     * @param {Object<String,String>} files
     * @param {Object<String,String>} [allowed={}]
     * @returns {String[]}
     */
    const run = (files, allowed = {}) => {
        for (const [file, text] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
            fs.writeFileSync(path.join(root, file), text, 'utf8')
        }

        return collectThemeSurfaceFailures({allowed, root})
    };

    test('a Workstation sheet that reads roles reports nothing', () => {
        expect(run({
            [VIEW]: '.a {\n    --neo-button-color: var(--neo-color-text-default);\n    color: var(--neo-color-text-muted);\n}\n'
        })).toEqual([])
    });

    test.describe('palette', () => {
        test('a theme sheet that declares a palette name fails', () => {
            const failures = run({'resources/css/theme-neo-dark/apps/workstation/Viewport.css': '.b {--workstation-ink: #d6dce6}\n'});

            expect(failures).toEqual([
                "[palette] resources/css/theme-neo-dark/apps/workstation/Viewport.css names --workstation-ink; Workstation's colours are theme Blue Slate's roles"
            ])
        });

        test('a Workstation sheet that reads one fails', () => {
            expect(run({[VIEW]: '.a {\n    color: var(--workstation-ink-dim);\n}\n'})[0]).toContain('names --workstation-ink-dim')
        });

        test('a Workstation module that reads one fails', () => {
            expect(run({'apps/workstation/view/BoardPane.mjs': "const color = 'var(--workstation-ink-faint)';\n"})[0])
                .toContain('[palette] apps/workstation/view/BoardPane.mjs names --workstation-ink-faint')
        });

        test('a module outside Workstation is not read', () => {
            expect(run({'apps/other/view/Pane.mjs': "const color = 'var(--workstation-ink)';\n"})).toEqual([])
        });
    });

    test.describe('token-only', () => {
        test('a hex literal fails and carries file:line', () => {
            expect(run({[VIEW]: '.a {\n    color: #ff0000;\n}\n'})).toEqual([
                `[token-only] ${VIEW}:2 gives color a literal colour (#ff0000); read a role`
            ])
        });

        test('a literal in a custom property fails: the theme holds the values now', () => {
            expect(run({[VIEW]: '.a {\n    --neo-button-color: #101014;\n}\n'})[0]).toContain('gives --neo-button-color a literal colour')
        });

        test('a colour function and a named colour fail', () => {
            expect(run({[VIEW]: '.a {\n    background: rgb(255 0 0);\n    color: red;\n}\n'})).toHaveLength(2)
        });

        test('a literal inside a var() fallback is the defensive idiom and passes', () => {
            expect(run({[VIEW]: '.a {\n    color: var(--neo-color-text-default, #000);\n}\n'})).toEqual([])
        });

        test('a colour in a comment or a quoted string is not a declaration', () => {
            expect(run({[VIEW]: '.a {\n    /* was #ff0000 */\n    content: "red";\n    color: var(--neo-color-text-default);\n}\n'})).toEqual([])
        });

        test('a nested rule in a sheet below the view root is read', () => {
            const sheet = 'resources/css/src/apps/workstation/pane/Card.css';

            expect(run({[sheet]: '.a {\n    .b {\n        border-color: #123456;\n    }\n}\n'})).toEqual([
                `[token-only] ${sheet}:3 gives border-color a literal colour (#123456); read a role`
            ])
        });
    });

    test.describe('allowed', () => {
        test('a listed rule keeps its literal', () => {
            expect(run(
                {[VIEW]: '.cursor {\n    background-color: rgb(255 90 0 / .92);\n}\n'},
                {'src/apps/workstation/Viewport.css|.cursor': 'one orange in every theme'}
            )).toEqual([])
        });

        test('an entry that matches no literal fails, so the list cannot outlive its rule', () => {
            expect(run(
                {[VIEW]: '.cursor {\n    background-color: var(--neo-color-background-accent);\n}\n'},
                {'src/apps/workstation/Viewport.css|.cursor': 'one orange in every theme'}
            )).toEqual(['[allowed] src/apps/workstation/Viewport.css|.cursor matches no literal colour any more; delete the entry'])
        });
    });
});
