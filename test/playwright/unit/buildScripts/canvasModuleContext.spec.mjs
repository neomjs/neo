import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {expect, test}            from '@playwright/test';
import webpack                   from 'webpack';
import canvasModuleContextPlugin from '../../../../buildScripts/webpack/canvasModuleContextPlugin.mjs';
import workerContextRebasePlugin from '../../../../buildScripts/webpack/workerContextRebasePlugin.mjs';

const packageImport = [
    'export default name => import(',
    String.raw`    /* webpackExclude: /[\s\S]/ */`,
    '    /* webpackMode: "lazy" */',
    '    `../../../${name}.mjs`',
    ');'
].join('\n');

let parent;

test.beforeEach(() => {
    parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-canvas-context-')))
});

test.afterEach(() => fs.rmSync(parent, {force: true, recursive: true}));

/** @summary Writes a source or manifest into the disposable webpack fixture. */
function write(file, content) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, content)
}

/** @summary Runs the real worker context plugins and records their resolved context and filesystem observations. */
async function build(root, entry, insideNeo, sibling) {
    const snapshotRoots = [],
          siblingReads  = [];

    const compiler = webpack({
        context: root,
        entry,
        mode   : 'production',
        target : 'webworker',
        output : {path: path.join(root, 'dist')},
        plugins: [workerContextRebasePlugin(insideNeo, root), canvasModuleContextPlugin(insideNeo, root), {
            apply(compiler) {
                compiler.hooks.afterEnvironment.tap('CanvasContextReadWitness', () => {
                    const readdir = compiler.inputFileSystem.readdir;

                    compiler.inputFileSystem.readdir = function (directory, ...args) {
                        if (String(directory) === sibling) siblingReads.push(directory);
                        return readdir.call(this, directory, ...args)
                    }
                });
                compiler.hooks.thisCompilation.tap('CanvasContextSnapshotWitness', compilation => {
                    const snapshot = compilation.fileSystemInfo.createSnapshot;

                    compilation.fileSystemInfo.createSnapshot = function (...args) {
                        if (args[2]) snapshotRoots.push(...args[2]);
                        return snapshot.apply(this, args)
                    }
                })
            }
        }]
    });

    const stats = await new Promise((resolve, reject) => compiler.run((error, result) => {
        compiler.close(closeError => error || closeError ? reject(error || closeError) : resolve(result))
    }));

    expect(stats.toJson({all: false, errors: true}).errors).toEqual([]);

    const contexts = [...stats.compilation.modules].filter(module => module.constructor.name === 'ContextModule');
    expect(contexts).toHaveLength(1);

    const [context] = contexts,
          keys      = context.blocks.flatMap(block => block.dependencies.map(dependency => dependency.userRequest));

    return {resource: context.options.resource, keys, snapshotRoots, siblingReads}
}

test('the empty Engine package context never snapshots the parent or reads a sibling', async () => {
    const root    = path.join(parent, 'engine'),
          entry   = path.join(root, 'src/worker/Canvas.mjs'),
          sibling = path.join(parent, 'unrelated', 'nested');

    write(entry, packageImport);
    write(path.join(sibling, 'not-a-renderer.txt'), 'unrelated sibling');

    const result = await build(root, entry, true, sibling);

    expect(result.keys).toEqual([]);
    expect(result.snapshotRoots).not.toContain(parent);
    expect(result.siblingReads).toEqual([]);
    expect(result.resource).toBe(path.dirname(entry))
});

test('the consumer package context keeps the declared renderer key only', async () => {
    const root     = path.join(parent, 'workspace'),
          modules  = path.join(root, 'node_modules'),
          entry    = path.join(modules, 'neo.mjs/src/worker/Canvas.mjs'),
          declared = path.join(modules, 'renderer'),
          other    = path.join(modules, 'unlisted');

    write(entry, packageImport);
    write(path.join(root, 'package.json'), JSON.stringify({dependencies: {renderer: '1.0.0', unlisted: '1.0.0'}}));
    write(path.join(declared, 'package.json'), JSON.stringify({name: 'renderer', version: '1.0.0', neo: {canvasModules: ['renderers']}}));
    write(path.join(declared, 'renderers/Demo.mjs'), 'export default "declared"');
    write(path.join(other, 'package.json'), JSON.stringify({name: 'unlisted', version: '1.0.0'}));
    write(path.join(other, 'renderers/Hidden.mjs'), 'export default "undeclared"');

    const result = await build(root, entry, false);

    expect(result.resource).toBe(modules);
    expect(result.keys).toEqual(['./renderer/renderers/Demo.mjs'])
});
