import {execFileSync, spawnSync} from 'node:child_process';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {expect, test}            from '@playwright/test';

const guard     = path.resolve(import.meta.dirname, '../../../../../buildScripts/util/check-rendered-surfaces.mjs'),
      hierarchy = 'docs/output/class-hierarchy.json',
      source    = 'src/grid/Child.mjs',
      baseCss   = 'resources/css/theme-base/grid/Base.css',
      zeroPaint = 'Zero-paint witness: npm run theme-equality — 0 differences';

let root, base;

function git(...args) {
    return execFileSync('git', args, {cwd: root, encoding: 'utf8'})
}

function write(file, content) {
    const filePath = path.join(root, file);

    fs.mkdirSync(path.dirname(filePath), {recursive: true});
    fs.writeFileSync(filePath, content)
}

function commit(message) {
    git('add', '-A');
    git('-c', 'user.name=Guard Test', '-c', 'user.email=guard@example.test', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD').trim()
}

function run(body='', env={}) {
    const childEnv = {...process.env};

    delete childEnv.PR_IS_AGENT;

    for (const [key, value] of Object.entries(env)) {
        if (value === undefined) {
            delete childEnv[key]
        } else {
            childEnv[key] = value
        }
    }

    write('pr-body.md', body);
    return spawnSync(process.execPath, [guard, '--base', base, '--pr-body-file', 'pr-body.md'], {
        cwd     : root,
        encoding: 'utf8',
        env     : childEnv
    })
}

test.beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-rendered-surfaces-'));
    git('init', '-q');
    write('package.json', '{"name":"neo.mjs"}');
    write(hierarchy, JSON.stringify({'Neo.grid.Child': 'Neo.grid.Base', 'Neo.grid.Base': null, 'Neo.data.Control': null}));
    write('resources/theme-map.json', JSON.stringify({Neo: {grid: {Base: ['theme-base']}}}));
    write(baseCss, '.grid { color: green; }');
    write(source, 'class Child { static config = {className: "Neo.grid.Child"}; }');
    write('src/data/Control.mjs', 'class Control { static config = {className: "Neo.data.Control"}; }');
    base = commit('baseline')
});

test.afterEach(() => fs.rmSync(root, {force: true, recursive: true}));

test('built CSS needs the shared visual evidence or an exact zero-paint witness', () => {
    write(baseCss, '.grid { color: blue; }');
    commit('change built CSS');

    const missing = run();
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(baseCss);
    expect(missing.stderr).toContain('## Before and after');
    expect(missing.stderr).toContain('## Cold look');
    expect(run(zeroPaint).status).toBe(0)
});

test('a JS-only subclass inherits its ancestor’s frame requirement', () => {
    write(source, 'class Child { static config = {className: "Neo.grid.Child"}; show() {} }');
    commit('change styled descendant');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(source);
    expect(result.stderr).toContain('## Before and after')
});

test('an unstyled class, plain module and a skipped CSS folder have no frame requirement', () => {
    write('src/data/Control.mjs', 'class Control { static config = {className: "Neo.data.Control"}; load() {} }');
    write('src/util/Plain.mjs', 'export const value = 2');
    write('resources/css/theme-retired/grid/Base.css', '.grid { color: blue; }');
    commit('change unrendered files');

    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('No rendered surfaces in this diff.')
});

test('a newly named class without a generated hierarchy row fails with its identity', () => {
    write('src/grid/UntrackedClass.mjs', 'class UntrackedClass { static config = {className: "Neo.grid.UntrackedClass"}; }');
    commit('undeclared hierarchy member');

    const result = run(zeroPaint);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Neo.grid.UntrackedClass is missing')
});

test('removed themed folders and removed themed ancestry retain the base requirement', () => {
    const global = 'resources/css/theme-retiring/Global.css';
    write(global, '.neo-theme-retiring { --neo-color-scheme: dark; }');
    base = commit('register theme');
    fs.rmSync(path.join(root, global));
    write(hierarchy, JSON.stringify({'Neo.grid.Child': null, 'Neo.grid.Base': null, 'Neo.data.Control': null}));
    write(source, 'class Child { static config = {className: "Neo.grid.Child"}; show() {} }');
    commit('retire a theme and its lineage');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(global);
    expect(result.stdout).toContain(source)
});

test('a generated workspace can check its app and declared theme without a hierarchy', () => {
    write('package.json', '{"name":"my-workspace","dependencies":{"neo.mjs":"^14.1.0"}}');
    fs.rmSync(path.join(root, hierarchy));
    base = commit('switch to workspace layout');

    const app   = 'apps/myapp/view/Viewport.mjs',
          theme = 'resources/css/theme-coast/Global.css';

    write(app, 'export const title = "Workspace"');
    write(theme, '.neo-theme-coast-light { --neo-color-scheme: light; }');
    commit('add workspace theme and app');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(app);
    expect(result.stdout).toContain(theme);
    expect(run(zeroPaint).status).toBe(0)
});

test('outside contributor PRs (PR_IS_AGENT=false) skip agent-only PR-body anchors while keeping surface and hierarchy checks', () => {
    write(baseCss, '.grid { color: blue; }');
    commit('outside contributor CSS fix');

    const outside = run('', {PR_IS_AGENT: 'false'});
    expect(outside.status).toBe(0);
    expect(outside.stdout).toContain(baseCss);
    expect(outside.stdout).toContain('PR_IS_AGENT=false');
    expect(outside.stderr).toBe('');

    write('src/grid/UntrackedClass.mjs', 'class UntrackedClass { static config = {className: "Neo.grid.UntrackedClass"}; }');
    commit('outside contributor missing hierarchy entry');

    const missingHierarchy = run('', {PR_IS_AGENT: 'false'});
    expect(missingHierarchy.status).toBe(1);
    expect(missingHierarchy.stderr).toContain('Neo.grid.UntrackedClass is missing')
});

test('PR_IS_AGENT=true and unset PR_IS_AGENT still fail closed on missing rendered-surface PR-body anchors', () => {
    write(baseCss, '.grid { color: blue; }');
    commit('agent CSS change');

    const agent = run('', {PR_IS_AGENT: 'true'});
    expect(agent.status).toBe(1);
    expect(agent.stderr).toContain('## Before and after');
    expect(agent.stderr).toContain('## Cold look');

    const unset = run('', {PR_IS_AGENT: undefined});
    expect(unset.status).toBe(1);
    expect(unset.stderr).toContain('## Before and after');

    const unexpected = run('', {PR_IS_AGENT: 'FALSE'});
    expect(unexpected.status).toBe(1);
    expect(unexpected.stderr).toContain('## Before and after')
});
