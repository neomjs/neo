import fs from 'fs-extra';

/**
 * @summary Throws before any generator write when one or more target paths already exist.
 * @param {String} label Generator target label (e.g. `'app'`, `'class'`, `'CSS'`, `'example'`)
 * @param {String[]} filePaths Candidate file paths the generator is about to write
 */
export function assertNoExistingFiles(label, filePaths) {
    let collisions = filePaths.filter(filePath => fs.existsSync(filePath));

    if (collisions.length > 0) {
        throw new Error(
            `Cannot generate ${label}. Existing files:\n${collisions.join('\n')}`
        );
    }
}
