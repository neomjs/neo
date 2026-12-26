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
 * @summary Rewrites only the JSDoc comment span `[start, end]` in `source` to include `@reactive`,
 * leaving all surrounding executable tokens on the same physical line untouched.
 * @param {String} source
 * @param {Number} start
 * @param {Number} end
 * @returns {String|null} Replacement comment text for `[start, end]`, or `null` if invalid.
 */
function insertReactiveTagInComment(source, start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > source.length || end <= start) {
        return null
    }

    const raw = source.slice(start, end);
    if (!raw.startsWith('/**') || !raw.endsWith('*/')) {
        return null
    }

    const eol       = source.includes('\r\n') ? '\r\n' : '\n',
          lineStart = source.lastIndexOf('\n', start - 1) + 1,
          indent    = source.slice(lineStart, start).match(/^([ \t]*)/)?.[1] ?? '';

    if (!raw.includes('\n')) {
        const inner = raw.slice(3, -2).trim();
        return inner
            ? `/**${eol}${indent} * ${inner}${eol}${indent} * @reactive${eol}${indent} */`
            : `/**${eol}${indent} * @reactive${eol}${indent} */`
    }

    const lastNl        = raw.lastIndexOf('\n'),
          closingBefore = raw.slice(lastNl + 1, -2);

    if (/^[ \t]*$/.test(closingBefore)) {
        const bodyMatch  = raw.match(/\n([ \t]*\*)/),
              starPrefix = bodyMatch ? bodyMatch[1] : `${indent} *`;
        return `${raw.slice(0, lastNl + 1)}${starPrefix} @reactive${eol}${closingBefore}*/`
    }

    const starPrefix  = closingBefore.match(/^([ \t]*\*)/)?.[1] ?? `${indent} *`,
          closeIndent = starPrefix.slice(0, -1),
          beforeClose = raw.slice(0, -2).replace(/[ \t]+$/, '');

    return `${beforeClose}${eol}${starPrefix} @reactive${eol}${closeIndent}*/`
}

/**
 * @summary Inserts missing `@reactive` tags into JSDoc comment spans of writable reactive configs
 * in `cwd` without mutating executable tokens outside each comment span.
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
            let source        = fs.readFileSync(filePath, 'utf8'),
                fileModified  = false,
                lastEditStart = Infinity;
            const seenSpans = new Set();

            // Apply span edits from highest character offset to lowest so earlier offsets stay valid.
            configs.sort((a, b) => (b.jsdocStart ?? -1) - (a.jsdocStart ?? -1));

            for (const config of configs) {
                const {jsdocEnd, jsdocStart} = config;
                const spanKey                = `${jsdocStart}:${jsdocEnd}`;

                if (seenSpans.has(spanKey)) continue;

                const replacement = insertReactiveTagInComment(source, jsdocStart, jsdocEnd);

                if (!replacement || jsdocEnd > lastEditStart) {
                    console.warn(`Could not find JSDoc block for config ${config.configName} in ${filePath}:${config.line}`);
                    skippedCount++;
                    continue
                }

                seenSpans.add(spanKey);
                source        = source.slice(0, jsdocStart) + replacement + source.slice(jsdocEnd);
                lastEditStart = jsdocStart;
                fileModified  = true;
                modifiedCount++
            }

            if (fileModified) {
                fs.writeFileSync(filePath, source)
            }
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
