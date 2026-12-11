import fs                                                                    from 'fs-extra';
import path                                                                  from 'path';
import webpack                                                               from 'webpack';
import {spawnSync}                                                           from 'child_process';
import {copyDistAppAssets, copyDistExampleFavicon, excludedResourcesFor}     from '../../util/distAppAssets.mjs';
import workerContextRebasePlugin                                             from '../workerContextRebasePlugin.mjs';
import {preserveDocsExampleMode, rewritePathnameConfig, rewritePathnameHtml} from '../../util/esmDistTransforms.mjs';

const cwd                   = process.cwd(),
      cpOpts                = {env: process.env, cwd: cwd, stdio: 'inherit', shell: true},
      requireJson           = path => JSON.parse(fs.readFileSync((path))),
      packageJson           = requireJson(path.resolve(cwd, 'package.json')),
      neoPath               = packageJson.name.includes('neo.mjs') ? './' : './node_modules/neo.mjs/',
      buildTarget           = requireJson(path.resolve(neoPath, 'buildScripts/webpack/development/buildTarget.json')),
      filenameConfig        = requireJson(path.resolve(neoPath, 'buildScripts/webpack/json/build.json')),
      plugins               = [],
      regexIndexNodeModules = /node_modules/g;

let examplesPath;

if (!buildTarget.folder) {
    buildTarget.folder = 'dist/development';
}

export default env => {
    let apps      = [],
        examples  = [],
        insideNeo = env.insideNeo == 'true',
        content, inputPath, outputPath;

    // MicroLoader.mjs
    inputPath  = path.resolve(cwd, 'src/MicroLoader.mjs');
    outputPath = path.resolve(cwd, buildTarget.folder, 'src/MicroLoader.mjs');

    fs.mkdirpSync(path.resolve(cwd, buildTarget.folder, 'src/'));
    fs.copySync(inputPath, outputPath);

    const copyResources = resourcesPath => {
        let inputPath  = path.resolve(cwd, resourcesPath),
            outputPath = path.resolve(cwd, buildTarget.folder, resourcesPath),
            excluded   = excludedResourcesFor(resourcesPath),
            excludeArg = excluded.length ? ` -x ${excluded.join(',')}` : '',
            childProcess;

        if (fs.existsSync(inputPath)) {
            childProcess = spawnSync('node', [`${neoPath}/buildScripts/util/copyFolder.mjs -s ${inputPath} -t ${outputPath}${excludeArg}`], cpOpts);
            childProcess.status && process.exit(childProcess.status);
        }
    };

    const createStartingPoint = (key, folder) => {
        let basePath       = '',
            workerBasePath = '',
            treeLevel      = key.replace('.', '/').split('/').length + (key === 'Docs' ? 2 : 3),
            i, lAppName;

        for (i=0; i < treeLevel; i++)  {
            basePath += '../';

            if (i > 1) {
                workerBasePath += '../';
            }
        }

        // `key` carries the real on-disk casing — `parseFolder` reads it from the filesystem — and
        // the reads below use `lAppName` too, not just the writes. Folding an app folder to lower
        // case therefore makes the build read a path that does not exist on a case-sensitive
        // filesystem, and splits the output from `copyResources`, which uses the true casing. Only
        // the synthetic `Docs` key needs the fold, since its source folder is `docs/`.
        lAppName = folder === '' ? key.toLowerCase() : key;
        fs.mkdirpSync(path.resolve(cwd, buildTarget.folder, folder, lAppName));

        // neo-config.json
        inputPath  = path.resolve(cwd, folder, lAppName, 'neo-config.json');
        outputPath = path.resolve(cwd, buildTarget.folder, folder, lAppName, 'neo-config.json');

        content = requireJson(inputPath);
        const appConfig = content, outputDirectory = path.join(buildTarget.folder, folder, lAppName);
        preserveDocsExampleMode(appConfig);
        rewritePathnameConfig(appConfig, outputDirectory);

        // Strip parent-dir (`..`) path segments — complete by construction (no substring-replace
        // can re-form a segment) and identical to the old `../`-strip for every real appPath.
        content.appPath = content.appPath.split('/').filter(segment => segment !== '..').join('/');

        Object.assign(content, {
            basePath,
            environment: 'dist/development',
            mainPath   : '../main.js',
            workerBasePath
        });

        fs.writeFileSync(outputPath, JSON.stringify(content, null, 4));

        // remotes-api.json
        if (content.remotesApiUrl) {
            inputPath  = path.resolve(cwd, folder, lAppName, content.remotesApiUrl);
            outputPath = path.resolve(cwd, buildTarget.folder, folder, lAppName, content.remotesApiUrl);

            fs.copySync(inputPath, outputPath);
        }

        // index.html
        inputPath  = path.resolve(cwd, folder, lAppName, 'index.html');
        outputPath = path.resolve(cwd, buildTarget.folder, folder, lAppName, 'index.html');

        content = rewritePathnameHtml(fs.readFileSync(inputPath).toString(), appConfig, outputDirectory)
            .replace(regexIndexNodeModules, '../../node_modules');

        fs.writeFileSync(outputPath, content);

        // Static siblings the generated page links relatively (e.g. a web app manifest). Nothing
        // above copies them: this function enumerates only the files it generates.
        copyDistAppAssets(
            path.resolve(cwd, folder, lAppName),
            path.resolve(cwd, buildTarget.folder, folder, lAppName)
        )
    };

    const isFile = fileName => fs.lstatSync(fileName).isFile();

    const parseFolder = (apps, folderPath, index, relativePath) => {
        let itemPath;

        fs.readdirSync(folderPath).forEach(itemName => {
            itemPath = path.join(folderPath, itemName);

            if (isFile(itemPath)) {
                if (itemName === 'app.mjs') {
                    apps.push(relativePath);
                }
            } else {
                parseFolder(apps, itemPath, index + 1, relativePath + `/${itemName}`);
            }
        });
    };

    parseFolder(apps, path.join(cwd, 'apps'), 0, '');

    apps.forEach(key => {
        copyResources(path.join('apps', key, '/resources'));
        createStartingPoint(key.substr(1), 'apps');
    });

    if (fs.existsSync(path.join(cwd, 'docs/app'))) {
        createStartingPoint('Docs', '');
    }

    if (insideNeo) copyDistExampleFavicon(cwd, path.resolve(cwd, buildTarget.folder));

    examplesPath = path.join(cwd, 'examples');

    if (fs.existsSync(examplesPath)) {
        parseFolder(examples, examplesPath, 0, '');

        examples.forEach(key => {
            copyResources(path.join('examples', key, '/resources'));
            createStartingPoint(key.substr(1), 'examples');
        });
    }

    return {
        mode: 'development',

        // see: https://webpack.js.org/configuration/devtool/
        devtool: 'inline-source-map',
        //devtool: 'cheap-module-eval-source-map',

        entry : {app: path.resolve(neoPath, './src/worker/App.mjs')},
        target: 'webworker',

        experiments: {
            outputModule: true
        },

        plugins: [
            new webpack.DefinePlugin({NEO_DEVELOPMENT_ENGINE_SOURCE: JSON.stringify(path.posix.join(neoPath, 'src'))}),
            workerContextRebasePlugin(insideNeo, cwd),
            ...plugins
        ],

        output: {
            chunkFilename: 'chunks/app/[id].js',
            filename     : filenameConfig.workers.app.output,
            library      : {type: 'module'},
            path         : path.resolve(cwd, buildTarget.folder),
            publicPath   : 'auto'
        },

        module: {
            rules: [
                {
                    test: /\.mjs$/,
                    use: [{
                        loader: path.resolve(neoPath, 'buildScripts/webpack/loader/template-loader.mjs')
                    }]
                }
            ]
        }
    }
};
