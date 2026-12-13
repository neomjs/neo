#!/usr/bin/env node

/**
 * @file addReactiveTags.mjs
 * @description Automates adding missing `@reactive` JSDoc tags to reactive configuration properties
 * (direct and inherited) using native Acorn AST extraction (no `docs/output/all.json` required).
 *
 * @usage `npm run add-reactive-tags`
 */

import fs                        from 'fs-extra';
import isEntryModule             from '../util/isEntryModule.mjs';
import {findMissingReactiveTags} from './reactiveTagsCore.mjs';

const PROGRAM_NAME = 'add-reactive-tags';

/**
 * @summary Inserts missing `@reactive` tags into JSDoc blocks of reactive configs in `cwd`.
 * @param {Object} [options={}]
 * @returns {Promise<{modifiedCount: Number, skippedCount: Number}>}
 */
export async function addReactiveTags(options = {}) {
    const startDate = new Date();
    console.log(`\nStarting ${PROGRAM_NAME}...`);

    try {
        const missingTags   = await findMissingReactiveTags(options),
              filesToModify = new Map();

        for (const item of missingTags) {
            if (!filesToModify.has(item.filePath)) {
                filesToModify.set(item.filePath, [])
            }
            filesToModify.get(item.filePath).push(item)
        }

        let modifiedCount = 0,
            skippedCount  = 0;

        for (const [filePath, configs] of filesToModify.entries()) {
            const lines = fs.readFileSync(filePath, 'utf8').split('\n');

            // Apply edits bottom-up so earlier line numbers stay stable.
            configs.sort((a, b) => (b.jsdocEndLine ?? b.line) - (a.jsdocEndLine ?? a.line));

            for (const config of configs) {
                const endIdx = config.jsdocEndLine ? config.jsdocEndLine - 1 : -1;

                if (endIdx < 0 || endIdx >= lines.length || !lines[endIdx].includes('*/')) {
                    console.warn(`Could not find JSDoc block for config ${config.configName} in ${filePath}:${config.line}`);
                    skippedCount++;
                    continue
                }

                // Expand single-line `/** @member ... */` comments cleanly before inserting `@reactive`.
                if (lines[endIdx].includes('/**')) {
                    const indentMatch = lines[endIdx].match(/^(\s*)/),
                          indent      = indentMatch ? indentMatch[1] : '',
                          inner       = lines[endIdx].replace(/^\s*\/\*\*\s*/, '').replace(/\s*\*\/\s*$/, '');

                    lines.splice(endIdx, 1, `${indent}/**`, `${indent} * ${inner}`, `${indent} * @reactive`, `${indent} */`)
                } else {
                    const indentMatch = lines[endIdx].match(/^(\s*\*)/),
                          indentation = indentMatch ? indentMatch[1] : ' *';

                    lines.splice(endIdx, 0, `${indentation} @reactive`)
                }
                modifiedCount++
            }

            fs.writeFileSync(filePath, lines.join('\n'))
        }

        if (modifiedCount > 0) {
            console.log(`\nSuccessfully added @reactive tag to ${modifiedCount} configs.`)
        } else {
            console.log('\nNo missing @reactive tags found. All reactive configs are already tagged. Well done!')
        }

        if (options.exitOnComplete !== false) {
            process.exit(0)
        }

        return {modifiedCount, skippedCount}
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
    addReactiveTags()
}
