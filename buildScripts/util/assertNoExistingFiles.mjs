import fs   from 'fs-extra';
import path from 'path';

/**
 * @summary Throws before any generator write when one or more target paths already exist.
 * @param {String} label Generator target label (e.g. `'app'`, `'class'`, `'component'`, `'CSS'`, `'example'`)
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

/**
 * @summary Collects destination file paths that copying `srcDir` into `destDir` would write.
 * @param {String} srcDir Source directory to mirror
 * @param {String} destDir Destination directory
 * @returns {String[]} Flat list of target file paths
 */
export function listTargetFiles(srcDir, destDir) {
    if (!fs.existsSync(srcDir)) {
        return [];
    }

    let out = [];

    for (let entry of fs.readdirSync(srcDir, {withFileTypes: true})) {
        let srcPath  = path.join(srcDir, entry.name),
            destPath = path.join(destDir, entry.name);

        if (entry.isDirectory()) {
            out.push(...listTargetFiles(srcPath, destPath));
        } else {
            out.push(destPath);
        }
    }

    return out;
}
