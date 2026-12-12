#!/usr/bin/env node

import {Command}               from 'commander';
import fs                      from 'fs-extra';
import os                      from 'os';
import path                    from 'path';
import {fileURLToPath}         from 'url';
import {assertNoExistingFiles} from '../util/assertNoExistingFiles.mjs';
import isEntryModule           from '../util/isEntryModule.mjs';
import {sanitizeInput}         from '../util/sanitizer.mjs';
import {getThemeNamespace}     from '../../src/util/Theme.mjs';

const
    __dirname   = fileURLToPath(new URL('../', import.meta.url)),
    cwd         = process.cwd(),
    requireJson = path => JSON.parse(fs.readFileSync((path))),
    packageJson = requireJson(path.join(__dirname, '../package.json')),
    program     = new Command();

/**
 * @summary Computes all CSS stub file paths (source + every theme folder) that `css.mjs` will write for `className`.
 * @param {String} className Fully qualified Neo class name
 * @param {String} [targetCwd=cwd] Workspace root directory
 * @returns {String[]} Target CSS file paths
 */
export function getCssOutputPaths(className, targetCwd=cwd) {
    let namespace = getThemeNamespace(className).split('.'),
        file      = namespace.pop();

    if (namespace[0] === 'Neo') namespace.shift();

    let relative         = path.join(...namespace),
        srcFolder        = path.join(targetCwd, 'resources/css/src', relative),
        themeFoldersPath = path.join(targetCwd, 'resources/css/'),
        themeFolders     = fs.existsSync(themeFoldersPath) ? listDirectories(themeFoldersPath) : [];

    return [
        path.join(srcFolder, `${file}.css`),
        ...themeFolders.map(theme => path.join(targetCwd, 'resources/css', theme, relative, `${file}.css`))
    ];
}

if (isEntryModule(import.meta.url)) {
    program
        .version(packageJson.version)
        .option('-b, --baseClass <value>', 'The base class to extend', sanitizeInput)
        .option('-c, --className <value>', 'The class name',           sanitizeInput)
        .allowUnknownOption()
        .parse(process.argv);

    const programOpts = program.opts();

    const className = programOpts.className,
          namespace = getThemeNamespace(className).split('.'),
          file      = namespace.pop();

    if (namespace[0] === 'Neo') namespace.shift();

    const relative    = path.join(...namespace);
    let   classFolder = path.join(cwd, 'resources/css/src', relative);

    // iterate over themes
    let themeFoldersPath = path.join(cwd, 'resources/css/');

    const themeFolders = fs.existsSync(themeFoldersPath) ? listDirectories(themeFoldersPath) : [];

    try {
        assertNoExistingFiles('CSS', getCssOutputPaths(className, cwd));
    } catch (err) {
        console.error(err.message);
        process.exit(1);
    }

    if (!fs.existsSync(classFolder)) {
        fs.mkdirpSync(classFolder, {recursive: true});
    }

    const cssClassName = getCssClassName(className);
    const template     = `.${cssClassName} {
    /* add css information here */
    background-color: var(--${cssClassName.toLowerCase()}-background-color); /* this is an example */
}`;
    createCssStub(classFolder, file, template);

    themeFolders.forEach(theme => {
        classFolder = path.join(cwd, 'resources/css', theme, relative);
        if (!fs.existsSync(classFolder)) {
            fs.mkdirpSync(classFolder, {recursive: true});
        }
        const exampleColor  = theme.includes('dark') ? 'darkgreen' : 'green';
        const themeTemplate = `:root .neo-${theme} { /* .${cssClassName} */
        /* add css theme information here */
        --${cssClassName.toLowerCase()}-background-color: ${exampleColor}; /* example */
}`;
        createCssStub(classFolder, file, themeTemplate);
    });
}

function listDirectories(dirPath) {
    return fs.readdirSync(dirPath, {withFileTypes: true})
        .filter(dirent => dirent.isDirectory() && dirent.name.startsWith('theme'))
        .map(dirent => dirent.name);
}

function createCssStub(classFolder, file, template) {
    fs.writeFileSync(`${classFolder}/${file}.css`, `${template}${os.EOL}`);
}

function getCssClassName(className) {
    let classItems = className.split('.');
    let result     = [];

    classItems.forEach(item => {
        let temp = item.split(/(?=[A-Z])/);
        result.push(temp.join('-').toLowerCase());
    });

    return result.join('-');
}
