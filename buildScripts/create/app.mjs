import chalk                                    from 'chalk';
import {spawnSync}                              from 'child_process';
import {Command}                                from 'commander';
import envinfo                                  from 'envinfo';
import fs                                       from 'fs-extra';
import inquirer                                 from 'inquirer';
import os                                       from 'os';
import path                                     from 'path';
import {assertInteractivePrompt}                from '../util/assertInteractivePrompt.mjs';
import {assertNoExistingFiles, listTargetFiles} from '../util/assertNoExistingFiles.mjs';
import {sanitizeInput}                          from '../util/sanitizer.mjs';
import {resolveThemeClassMap}                   from '../util/themeCss.mjs';
import {themeCssRoots}                          from '../util/themeCssRoots.mjs';

const
    __dirname    = path.resolve(),
    cwd          = process.cwd(),
    nodeCmd      = os.platform().startsWith('win') ? 'node.exe' : 'node', // node binary based on OS
    requireJson  = path => JSON.parse(fs.readFileSync((path))),
    packageJson  = requireJson(path.join(__dirname, 'package.json')),
    insideNeo    = packageJson.name.includes('neo.mjs'),
    neoPath      = insideNeo ? './' : './node_modules/neo.mjs/',
    addonChoices = fs.readdirSync(path.join(neoPath, '/src/main/addon')).map(item => item.slice(0, -4)),
    program      = new Command(),
    programName  = `${packageJson.name} create-app`,
    questions    = [],
    cssRoots     = themeCssRoots(cwd, {insideNeo}),
    themeChoices = ['all', ...Object.keys(resolveThemeClassMap({cssRoots, includeWorkspaceMap: false})), 'none'];

program
    .name(programName)
    .version(packageJson.version)
    .option('-i, --info', 'print environment debug info')
    .option('--agent',                        'Connect the app to the Neural Link in development and show who acts on it (writes useAiClient: "development" and agentLights: true)')
    .option('-a, --appName <value>',          'The name of your application', sanitizeInput)
    .option('-m, --mainThreadAddons <value>', `Comma separated list of:\n${addonChoices.join(', ')}\nDefaults to DragDrop, Navigator, Stylesheet`, sanitizeInput)
    .option('-s, --useServiceWorker <value>', '"yes", "no"', sanitizeInput)
    .option('-t, --themes <value>',           `Comma-separated theme classes: ${themeChoices.join(', ')}`, sanitizeInput)
    .option('-u, --useSharedWorkers <value>', '"yes", "no"', sanitizeInput)
    .allowUnknownOption()
    .on('--help', () => {
        console.log('\nIn case you have any issues, please create a ticket here:');
        console.log(chalk.cyan(process.env.npm_package_bugs_url));
    })
    .parse(process.argv);

const programOpts = program.opts();

if (programOpts.info) {
    console.log(chalk.bold('\nEnvironment Info:'));
    console.log(`\n  current version of ${packageJson.name}: ${packageJson.version}`);
    console.log(`  running from ${__dirname}`);

    envinfo
        .run({
            System     : ['OS', 'CPU'],
            Binaries   : ['Node', 'npm', 'Yarn'],
            Browsers   : ['Chrome', 'Edge', 'Firefox', 'Safari'],
            npmPackages: ['neo.mjs']
        }, {
            duplicates  : true,
            showNotFound: true
        })
        .then(console.log);
} else {
    console.log(chalk.green(programName));

    if (programOpts.mainThreadAddons) {
        programOpts.mainThreadAddons = programOpts.mainThreadAddons.split(',');
    }

    if (!programOpts.appName) {
        questions.push({
            type   : 'input',
            name   : 'appName',
            message: 'Please choose a name for your neo app:',
            default: 'MyApp'
        });
    }

    if (!programOpts.themes) {
        questions.push({
            type   : 'select',
            name   : 'themes',
            message: 'Please choose a theme for your neo app:',
            choices: themeChoices,
            default: 'all'
        });
    }

    if (!programOpts.useSharedWorkers) {
        questions.push({
            type   : 'select',
            name   : 'useSharedWorkers',
            message: 'Do you want to use SharedWorkers? Pick yes for multiple main threads (Browser Windows):',
            choices: ['yes', 'no'],
            default: 'no'
        });
    }

    assertInteractivePrompt({
        command: 'npm run create-app -- -a MyApp -t all -u no',
        questions
    });

    (questions.length ? inquirer.prompt(questions) : Promise.resolve({})).then(answers => {
        let appName          = programOpts.appName          || answers.appName,
            mainThreadAddons = programOpts.mainThreadAddons || ['DragDrop', 'Navigator', 'Stylesheet'],
            themes           = programOpts.themes           || answers.themes,
            useSharedWorkers = programOpts.useSharedWorkers || answers.useSharedWorkers,
            useServiceWorker = programOpts.useServiceWorker || 'no',
            lAppName         = appName.toLowerCase(),
            appPath          = 'apps/' + lAppName + '/',
            dir              = 'apps/' + lAppName,
            folder           = path.resolve(cwd, dir),
            startDate        = new Date();

        if (!Array.isArray(themes)) {
            themes = themes.split(',').map(theme => theme.trim());
        }

        if (themes.length > 0 && !themes.includes('none') && !mainThreadAddons.includes('Stylesheet')) {
            console.error('ERROR! The Stylesheet mainThreadAddon is mandatory in case you are using themes');
            console.log('Exiting with error.');
            process.exit(1);
        }

        try {
            let appTargets = [
                path.join(folder, 'app.mjs'),
                path.join(folder, 'index.html'),
                path.join(folder, 'neo-config.json'),
                path.join(folder, 'view', 'Viewport.mjs'),
                path.join(folder, 'view', 'ViewportController.mjs')
            ];

            if (mainThreadAddons.includes('HighlightJS')) {
                appTargets.push(...listTargetFiles(
                    path.resolve(neoPath, 'resources/lib'),
                    path.resolve(folder, 'resources/lib')
                ));
            }

            assertNoExistingFiles('app', appTargets);
        } catch (err) {
            console.error(err.message);
            process.exit(1);
        }

        fs.mkdirpSync(path.join(folder, '/view'), {recursive: true});

        const appContent = [
            "import Viewport from './view/Viewport.mjs';",
            "",
            "export const onStart = () => Neo.app({",
            "    mainView: Viewport,",
            "    name    : '" + appName + "'",
            "});"
        ].join(os.EOL);

        fs.writeFileSync(folder + '/app.mjs', appContent);

        const indexContent = [
            "<!DOCTYPE HTML>",
            "<html>",
            "<head>",
            '    <meta name="viewport" content="width=device-width, initial-scale=1">',
            '    <meta charset="UTF-8">',
            "    <title>" + appName + "</title>",
            "</head>",
            "<body>",
            '    <script src="../../src/MicroLoader.mjs" type="module"></script>',
            "</body>",
            "</html>",
        ];

        fs.writeFileSync(path.join(folder, 'index.html'), indexContent.join(os.EOL));

        let neoConfig = {
            appPath    : `${insideNeo ? '' : '../../'}${appPath}app.mjs`,
            basePath   : '../../',
            environment: 'development',
            mainPath   : `${insideNeo ? './' : '../node_modules/neo.mjs/src/'}Main.mjs`
        };

        if (!(
            mainThreadAddons.includes('DragDrop')   &&
            mainThreadAddons.includes('Navigator')  &&
            mainThreadAddons.includes('Stylesheet') &&
            mainThreadAddons.length === 3)
        ) {
            neoConfig.mainThreadAddons = mainThreadAddons;
        }

        if (!themes.includes('all')) { // default value
            if (themes.includes('none')) {
                neoConfig.themes = [];
            } else {
                neoConfig.themes = themes;
            }
        }

        if (useSharedWorkers !== 'no') {
            neoConfig.useSharedWorkers = true;
        }

        if (useServiceWorker !== 'no') {
            neoConfig.useServiceWorker = true;
        }

        if (programOpts.agent) {
            neoConfig.agentLights = true;
            neoConfig.useAiClient = 'development';
        }

        if (!insideNeo) {
            neoConfig.workerBasePath = '../../node_modules/neo.mjs/src/worker/';
        }

        let configs = Object.entries(neoConfig).sort((a, b) => a[0].localeCompare(b[0]));
        neoConfig = {};

        configs.forEach(([key, value]) => {
            neoConfig[key] = value;
        });

        fs.writeFileSync(path.join(folder, 'neo-config.json'), JSON.stringify(neoConfig, null, 4));

        const viewportContent = [
            "import BaseViewport       from '../../../" + (insideNeo ? '' : 'node_modules/neo.mjs/') + "src/container/Viewport.mjs';",
            "import Component          from '../../../" + (insideNeo ? '' : 'node_modules/neo.mjs/') + "src/component/Base.mjs';",
            "import TabContainer       from '../../../" + (insideNeo ? '' : 'node_modules/neo.mjs/') + "src/tab/Container.mjs';",
            "import ViewportController from './ViewportController.mjs';",
            "",
            "/**",
            " * @class " + appName + ".view.Viewport",
            " * @extends Neo.container.Viewport",
            " */",
            "class Viewport extends BaseViewport {",
            "    static config = {",
            "        /**",
            "         * @member {String} className='" + appName + ".view.Viewport'",
            "         * @protected",
            "         */",
            "        className: '" + appName + ".view.Viewport',",
            "        /**",
            "         * @member {Neo.controller.Component} controller=ViewportController",
            "         * @reactive",
            "         */",
            "        controller: ViewportController,",
            "        /*",
            "         * @member {Object} layout={ntype:'fit'}",
            "         */",
            "        layout: {ntype: 'fit'},",
            "",
            "        /**",
            "         * @member {Object[]} items",
            "         */",
            "        items: [{",
            "            module: TabContainer,",
            "            height: 300,",
            "            width : 500,",
            "            style : {flex: 'none', margin: '20px'},",
            "",
            "            itemDefaults: {",
            "                module: Component,",
            "                cls   : ['neo-examples-tab-component'],",
            "                style : {padding: '20px'},",
            "            },",
            "",
            "            items: [{",
            "                header: {",
            "                    iconCls: 'fa fa-home',",
            "                    text   : 'Tab 1'",
            "                },",
            "                text: 'Welcome to your new Neo App.'",
            "            }, {",
            "                header: {",
            "                    iconCls: 'fa fa-play-circle',",
            "                    text   : 'Tab 2'",
            "                },",
            "                text: 'Have fun creating something awesome!'",
            "            }]",
            "        }]",
            "    }",
            "}",
            "",
            "export default Neo.setupClass(Viewport);"
        ].join(os.EOL);

        fs.writeFileSync(path.join(folder + '/view/Viewport.mjs'), viewportContent);

        const viewportControllerContent = [
            "import Component from '../../../" + (insideNeo ? '' : 'node_modules/neo.mjs/') + "src/controller/Component.mjs';",
            "",
            "/**",
            " * @class " + appName + ".view.ViewportController",
            " * @extends Neo.controller.Component",
            " */",
            "class ViewportController extends Component {",
            "    static config = {",
            "        /**",
            "         * @member {String} className='" + appName + ".view.ViewportController'",
            "         * @protected",
            "         */",
            "        className: '" + appName + ".view.ViewportController'",
            "    }",
            "}",
            "",
            "export default Neo.setupClass(ViewportController);"
        ].join(os.EOL);

        fs.writeFileSync(path.join(folder + '/view/ViewportController.mjs'), viewportControllerContent);

        let appJsonPath = path.resolve(cwd, 'buildScripts/myApps.json'),
            appJson;

        if (fs.existsSync(appJsonPath)) {
            appJson = requireJson(appJsonPath);
        } else {
            appJsonPath = path.resolve(__dirname, 'buildScripts/webpack/json/myApps.json');

            if (fs.existsSync(appJsonPath)) {
                appJson = requireJson(appJsonPath);
            } else {
                appJson = requireJson(path.resolve(__dirname, 'buildScripts/webpack/json/myApps.template.json'));
            }
        }

        if (!appJson.apps.includes(appName)) {
            appJson.apps.push(appName);
            appJson.apps.sort();
        }

        fs.writeFileSync(appJsonPath, JSON.stringify(appJson, null, 4));

        if (mainThreadAddons.includes('HighlightJS')) {
            const childProcess = spawnSync(nodeCmd, [
                path.resolve(neoPath, 'buildScripts/util/copyFolder.mjs'),
                '-s',
                path.resolve(neoPath, 'resources/lib'),
                '-t',
                path.resolve(folder, 'resources/lib'),
            ], { env: process.env, cwd: process.cwd(), stdio: 'inherit' });
            childProcess.status && process.exit(childProcess.status);
        }

        const processTime = (Math.round((new Date - startDate) * 100) / 100000).toFixed(2);
        console.log(`\nTotal time for ${programName}: ${processTime}s`);

        process.exit();
    });
}
