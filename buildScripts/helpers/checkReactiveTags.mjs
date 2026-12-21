#!/usr/bin/env node

/**
 * @file checkReactiveTags.mjs
 * @description Identifies and reports reactive configuration properties missing the `@reactive`
 * JSDoc tag by scanning class inheritance natively via the Acorn AST extractor (no `all.json` needed).
 *
 * @usage `npm run check-reactive-tags`
 */

import isEntryModule             from '../util/isEntryModule.mjs';
import {findMissingReactiveTags} from './reactiveTagsCore.mjs';

const PROGRAM_NAME = 'check-reactive-tags';

/**
 * @summary Runs the reactive-tag diagnostic check against `cwd`.
 * @param {Object} [options={}]
 * @returns {Promise<Array>}
 */
export async function checkReactiveTags(options = {}) {
    const startDate = new Date();
    console.log(`\nStarting ${PROGRAM_NAME}...`);

    try {
        const missingTags = await findMissingReactiveTags(options);

        if (missingTags.length > 0) {
            console.log(`\nThe following ${missingTags.length} reactive configs are missing the @reactive JSDoc tag:`);
            for (const item of missingTags) {
                console.log(`- Class: ${item.className}, Config: ${item.configName} (Directly defined reactive: ${item.isDirectlyDefinedReactive})`);
                console.log(`  File: ${item.filePath}:${item.line}`)
            }
            if (options.exitOnComplete !== false) {
                process.exit(1)
            }
        } else {
            console.log('\nAll reactive configs have the @reactive JSDoc tag. Well done!');
            if (options.exitOnComplete !== false) {
                process.exit(0)
            }
        }

        return missingTags
    } catch (error) {
        console.error(`\nError during ${PROGRAM_NAME}:`, error);
        if (options.exitOnComplete !== false) {
            process.exit(1)
        }
        throw error
    } finally {
        const processTime = (new Date() - startDate) / 1000;
        console.log(`Total time for ${PROGRAM_NAME}: ${processTime.toFixed(2)}s`)
    }
}

if (isEntryModule(import.meta.url)) {
    checkReactiveTags()
}
