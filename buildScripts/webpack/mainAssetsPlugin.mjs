import {copyFile, cp, readFile, writeFile} from 'node:fs/promises';
import {createRequire}                     from 'node:module';
import path                                from 'node:path';
import {minify}                            from 'terser';
import {FONTAWESOME_COPY_LIST}             from './fontAwesomeCopyList.mjs';

/**
 * @summary Finishes Main's external config and licensed font assets before webpack reports success.
 *
 * The config belongs to the installed Engine. The workspace supplies Font Awesome, possibly hoisted
 * above it, and the compiler chooses the output directory. Keep paths as data throughout the copy.
 * Returning the work to webpack makes a missing asset or invalid production config a build failure.
 * @param {import('webpack').Compiler} compiler The Main compiler for one distribution.
 */
export default function mainAssetsPlugin(compiler) {
    compiler.hooks.afterEmit.tapPromise('NeoMainAssets', async compilation => {
        // Resolve placeholders such as [fullhash] exactly as webpack does when it writes main.js.
        const output   = compilation.getPath(compiler.outputPath, {}),
              require  = createRequire(path.join(compiler.context, 'package.json')),
              fontRoot = path.dirname(require.resolve('@fortawesome/fontawesome-free/package.json')),
              source   = path.resolve(import.meta.dirname, '../../src/DefaultConfig.mjs'),
              target   = path.join(output, 'DefaultConfig.mjs');

        for (const file of FONTAWESOME_COPY_LIST) {
            await cp(path.join(fontRoot, file), path.join(output, 'resources/fontawesome-free', file), {recursive: true})
        }

        if (compiler.options.mode === 'production') {
            const result = await minify(await readFile(source, 'utf8'), {module: true});

            await writeFile(target, result.code)
        } else {
            await copyFile(source, target)
        }
    })
}
