import {execFileSync, spawnSync} from 'node:child_process';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {expect, test}            from '@playwright/test';

const guard = path.resolve(import.meta.dirname, '../../../../../buildScripts/util/check-core-changes.mjs');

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

function run(body='', baseRef=base) {
    write('pr-body.md', body);
    return spawnSync(process.execPath, [guard, '--base', baseRef, '--pr-body-file', 'pr-body.md'], {
        cwd     : root,
        encoding: 'utf8'
    })
}

test.beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-core-changes-'));
    git('init', '-q');
    write('src/Neo.mjs', 'export default {version: 1};\n');
    write('src/core/Base.mjs', 'export default class Base {}\n');
    write('src/core/Config.mjs', 'export default class Config {}\n');
    write('src/container/Base.mjs', 'export default class ContainerBase {}\n');
    write('src/grid/View.mjs', 'export default class GridView {}\n');
    base = commit('baseline')
});

test.afterEach(() => fs.rmSync(root, {force: true, recursive: true}));

test('non-core changes including non-core *Base.mjs pass without core-change declarations', () => {
    write('src/container/Base.mjs', 'export default class ContainerBase { updated = true }\n');
    write('src/grid/View.mjs', 'export default class GridView { updated = true }\n');
    commit('non-core updates');

    const result = run('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no src/Neo.mjs or src/core/** files changed')
});

test('modifying src/Neo.mjs or src/core/** fails when witness is missing, prose-only, malformed, or duplicated', () => {
    write('src/Neo.mjs', 'export default {version: 2};\n');
    write('src/core/Base.mjs', 'export default class Base { flag = true }\n');
    commit('core updates');

    const missing = run('');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('src/Neo.mjs');
    expect(missing.stderr).toContain('src/core/Base.mjs');

    const proseOnly = run([
        'core-change: src/Neo.mjs — verified manually: old engine fails',
        'core-change: src/core/Base.mjs — checked by eye: mixin fails'
    ].join('\n'));
    expect(proseOnly.status).toBe(1);
    expect(proseOnly.stderr).toContain('malformed or duplicate');

    const duplicate = run([
        'core-change: src/Neo.mjs — test/playwright/unit/core/Neo.spec.mjs: old engine fails',
        'core-change: src/Neo.mjs — test/playwright/unit/core/Neo2.spec.mjs: old engine fails again',
        'core-change: src/core/Base.mjs — test/playwright/unit/core/Mixin.spec.mjs: mixin rules ignored'
    ].join('\n'));
    expect(duplicate.status).toBe(1);
    expect(duplicate.stderr).toContain('malformed or duplicate');

    const outOfScope = run([
        'core-change: src/container/Base.mjs — test/playwright/unit/container/Base.spec.mjs: container fails',
        'core-change: src/Neo.mjs — test/playwright/unit/core/Neo.spec.mjs: old engine fails',
        'core-change: src/core/Base.mjs — test/playwright/unit/core/Mixin.spec.mjs: mixin rules ignored'
    ].join('\n'));
    expect(outOfScope.status).toBe(1);
    expect(outOfScope.stderr).toContain('malformed or duplicate');

    const valid = run([
        'core-change: src/Neo.mjs — test/playwright/unit/core/Neo.spec.mjs: mixin configDescriptors are skipped on registration',
        'core-change: src/core/Base.mjs — npx playwright test -c test/playwright/playwright.config.unit.mjs test/playwright/unit/core/Mixin.spec.mjs: beforeSet hook misses descriptor'
    ].join('\n'));
    expect(valid.status).toBe(0);
    expect(valid.stdout).toContain('2 protected core file(s) verified')
});

test('base-only merge control: unrelated core commits on base branch do not trigger PR failure', () => {
    const baseBranch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();

    git('checkout', '-qb', 'feature');
    write('src/grid/View.mjs', 'export default class GridView { feature = true }\n');
    commit('feature touches grid only');

    git('checkout', '-q', baseBranch);
    write('src/core/Base.mjs', 'export default class Base { baseOnly = true }\n');
    const advancedBase = commit('unrelated core change on base');

    git('checkout', '-q', 'feature');

    const result = run('', advancedBase);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no src/Neo.mjs or src/core/** files changed')
});

test('Option J late Round-2 core injection fails until both newly touched core files carry witnesses', () => {
    write('src/grid/View.mjs', 'export default class GridView { round1 = true }\n');
    commit('round 1 non-core commit');

    expect(run('').status).toBe(0);

    write('src/core/Base.mjs', 'export default class Base { deferred = true }\n');
    write('src/core/Config.mjs', 'export default class Config { deferred = true }\n');
    commit('round 2 repair injects core changes');

    const afterRepair = run('');
    expect(afterRepair.status).toBe(1);
    expect(afterRepair.stderr).toContain('src/core/Base.mjs');
    expect(afterRepair.stderr).toContain('src/core/Config.mjs');

    const partialWitness = run('core-change: src/core/Base.mjs — test/playwright/unit/core/Base.spec.mjs: notification order fails');
    expect(partialWitness.status).toBe(1);
    expect(partialWitness.stderr).toContain('src/core/Config.mjs');

    const fullWitness = run([
        'core-change: src/core/Base.mjs — test/playwright/unit/core/Base.spec.mjs: notification order fails',
        'core-change: src/core/Config.mjs — test/playwright/unit/core/Config.spec.mjs: subscriber fires mid-transaction'
    ].join('\n'));
    expect(fullWitness.status).toBe(0)
});

test('repeat edit to an already-touched core path passes syntax guard once paths are declared (semantic responsibility stays in Round-2 review)', () => {
    write('src/core/Base.mjs', 'export default class Base { round1Fix = true }\n');
    commit('round 1 core fix');

    const witness = 'core-change: src/core/Base.mjs — test/playwright/unit/core/Base.spec.mjs: initial core bug fails on base';
    expect(run(witness).status).toBe(0);

    write('src/core/Base.mjs', 'export default class Base { round1Fix = true; secondResponsibility = true }\n');
    commit('round 2 repeat edit on already-touched core path');

    expect(run(witness).status).toBe(0);
    expect(run('').status).toBe(1)
});
