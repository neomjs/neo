#!/usr/bin/env node

/**
 * @file This script automates critical tasks required before a new Neo.mjs release.
 * It ensures that the package version is consistently updated across key framework files
 * and rebuilds the Portal indexes whose sources the engine holds: release notes, labels, and seo.json.
 * This consolidation streamlines the release process and prevents manual errors.
 */

import fs                                                           from 'fs-extra';
import os                                                           from 'os';
import path                                                         from 'path';
import createLabelIndex                                             from '../docs/index/labels.mjs';
import createReleaseIndex                                           from '../docs/index/release.mjs';
import {extractFrontmatterDateOnly, getChangedGitPaths, getGitPath} from '../docs/seo/gitLastmod.mjs';
import {getSeoJson}                                                 from '../docs/seo/seoJson.mjs';
import {getEngineReleaseNotesRoot}                                  from '../util/contentRoot.mjs';
import {stampReleaseSeoSources}                                     from './releaseNoteFrontmatter.mjs';
import {getReleaseBookProblems}                                     from './releaseBook.mjs';

const
    root             = path.resolve(),
    requireJson      = path => JSON.parse(fs.readFileSync((path))),
    packageJson      = requireJson(path.join(root, 'package.json')),
    insideNeo        = packageJson.name.includes('neo.mjs'),
    programName      = `${packageJson.name} prepare-release`,
    releaseNotesRoot = getEngineReleaseNotesRoot(root),
    releaseNotePath  = insideNeo && process.argv.includes('--release') ? path.join(releaseNotesRoot, `v${packageJson.version}.md`) : null,
    releaseNote      = releaseNotePath ? fs.readFileSync(releaseNotePath, 'utf8') : null,
    releaseDate      = releaseNote && extractFrontmatterDateOnly(releaseNote, ['publishedAt']);

if (releaseNotePath && !releaseDate) throw new Error(`Missing publishedAt in ${releaseNotePath}`);
if (releaseNotePath) {
    const problems = getReleaseBookProblems(releaseNote, packageJson.version, root);
    if (problems.length) throw new Error(`Release book is not ready:\n  - ${problems.join('\n  - ')}`)
}

let startDate     = new Date(),
    configPath    = path.join(root, 'src/DefaultConfig.mjs'),
    contentArray  = fs.readFileSync(configPath).toString().split(os.EOL),
    i             = 0,
    len           = contentArray.length,
    versionString = `'${packageJson.version}'`,
    serviceContentArray, serviceWorkerPath;

// Ensure the framework's core configuration reflects the new package version.
// This is crucial for internal version checks and consistency.
for (; i < len; i++) {
    if (contentArray[i].includes('version:')) {
        // Update the comment above the version config as well for clarity.
        contentArray[i - 5] = contentArray[i - 5].replace(/'\d.+'/, versionString);
        contentArray[i]     = contentArray[i]    .replace(/'\d.+'/, versionString);
        break;
    }
}

fs.writeFileSync(configPath, contentArray.join(os.EOL));

// Update the ServiceWorker to ensure it uses the correct version string.
// This is important for cache busting and proper service worker registration.
serviceWorkerPath    = path.join(root, 'ServiceWorker.mjs');
serviceContentArray  = fs.readFileSync(serviceWorkerPath, 'utf-8').toString().split(os.EOL);

i   = 0;
len = serviceContentArray.length;

for (; i < len; i++) {
    if (serviceContentArray[i].includes('version:')) {
        // Update the comment above the version config for clarity.
        serviceContentArray[i - 2] = serviceContentArray[i - 2].replace(/'\d.+'/, versionString);
        serviceContentArray[i]     = serviceContentArray[i]    .replace(/'\d.+'/, versionString);
        break;
    }
}

fs.writeFileSync(serviceWorkerPath, serviceContentArray.join(os.EOL));

// If within the main Neo.mjs repository, update the version displayed in the Portal App's footer.
// This provides visual confirmation of the deployed framework version.
if (insideNeo) {
    const footerPath = path.join(root, 'apps/portal/view/home/FooterContainer.mjs');

    if (fs.existsSync(footerPath)) {
        const footerContentArray = fs.readFileSync(footerPath).toString().split(os.EOL);

        i   = 0;
        len = footerContentArray.length;

        for (; i < len; i++) {
            if (footerContentArray[i].includes('neo-version')) {
                // Update the version string displayed in the UI.
                footerContentArray[i + 1] = footerContentArray[i + 1].replace(/v\d+\.\d+\.\d+/, `v${packageJson.version}`);
                break;
            }
        }

        fs.writeFileSync(footerPath, footerContentArray.join(os.EOL));
    }

    // Update the datePublished in apps/portal/index.html for SEO purposes.
    // This ensures the structured data reflects the latest publication date.
    const indexPath = path.join(root, 'apps/portal/index.html');
    if (fs.existsSync(indexPath)) {
        let   indexContent = fs.readFileSync(indexPath, 'utf-8');
        const today        = releaseDate || new Date().toISOString().slice(0, 10);
        indexContent = indexContent.replace(/"datePublished": "\d{4}-\d{2}-\d{2}"/, `"datePublished": "${today}"`);
        fs.writeFileSync(indexPath, indexContent);
        console.log('Updated apps/portal/index.html datePublished');
    }

    // Keep the Neural Link guide's version proof line in sync with package.json.
    const neuralLinkPath = path.join(root, 'learn/agentos/NeuralLink.md');
    if (fs.existsSync(neuralLinkPath)) {
        const neuralLinkContent = fs.readFileSync(neuralLinkPath, 'utf-8')
            .replace(/Neo\.mjs v\d+\.\d+\.\d+\./, `Neo.mjs v${packageJson.version}.`);

        fs.writeFileSync(neuralLinkPath, neuralLinkContent);
        console.log('Updated learn/agentos/NeuralLink.md version');
    }
}

// The conversation indexes, sitemap.xml and llms.txt read the corpus, which the engine does not hold: a build that
// declares one rebuilds them (`rebuildContentIndexesAndSeo.mjs --corpus-root`).
await createReleaseIndex({releaseNotesRoot});
await createLabelIndex();

if (insideNeo) {
    const seoJsonPath = path.join(root, 'apps/portal/resources/data/seo.json');

    if (releaseNotePath) {
        const notePath = getGitPath(releaseNotePath, root),
              seoPath  = getGitPath(seoJsonPath, root),
              sources  = [...getChangedGitPaths(root, true)].filter(file => file !== seoPath &&
                  /^(apps|examples|learn)\//.test(file) && fs.existsSync(path.resolve(root, file)));

        fs.writeFileSync(releaseNotePath, stampReleaseSeoSources(releaseNote, [notePath, ...sources]));
    }

    const seoJson = await getSeoJson({pendingReleaseNote: releaseNotePath, releaseNotesRoot, root, seoJsonPath});

    fs.writeFileSync(seoJsonPath, `${JSON.stringify(seoJson, null, 4)}\n`);
    console.log('Updated apps/portal/resources/data/seo.json');
}

const processTime = (Math.round((new Date - startDate) * 100) / 100000).toFixed(2);
console.log(`\nTotal time for ${programName}: ${processTime}s`);

process.exit(0);
