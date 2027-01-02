import Button              from '../../../src/button/Base.mjs';
import CheckBox            from '../../../src/form/field/CheckBox.mjs';
import Component           from '../../../src/component/Base.mjs';
import Container           from '../../../src/container/Base.mjs';
import DependencyPaths     from './DependencyPaths.mjs';
import DockWorkspace       from '../../../src/dashboard/dock/Workspace.mjs';
import GalaxyLayout        from './GalaxyLayout.mjs';
import GalaxyStateProvider from './GalaxyStateProvider.mjs';
import GraphScene          from '../../../src/component/GraphScene.mjs';
import GridContainer       from '../../../src/grid/Container.mjs';
import LockfileNormalizer  from './LockfileNormalizer.mjs';
import TextField           from '../../../src/form/field/Text.mjs';

/**
 * @summary Explores npm dependencies locally in an interactive galaxy.
 * @class Neo.examples.worker.dependencyGalaxy.MainContainer
 * @extends Neo.dashboard.dock.Workspace
 */
class MainContainer extends DockWorkspace {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.MainContainer',

        /**
         * @member {String} activePerspective
         */
        activePerspective: 'desktop',

        /**
         * @member {Boolean} enableDockTearOutLifecycle
         */
        enableDockTearOutLifecycle: true,

        /**
         * @member {Object} layout
         */
        layout: {ntype: 'vbox', align: 'stretch'},

        /**
         * @member {Object} panes
         */
        panes: {
            controls: {
                cls: ['dependency-galaxy-controls'],
            module  : Container,
            flex    : 'none',
            layout  : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items   : [{
                module: Component,
                    cls   : ['dependency-galaxy-heading'],
                vdom  : {cn: [
                    {tag: 'strong', text: 'Dependency Galaxy'},
                    {text: 'Private, local dependency exploration'}
                ]}
            }, {
                module: Component,
                vdom  : {
                    tag         : 'input',
                    type        : 'file',
                    accept      : '.json,application/json',
                    'aria-label': 'Choose package-lock.json'
                },
                domListeners: [{change: 'up.onFileChange'}]
            }, {
                module      : Component,
                reference   : 'dropZone',
                    cls         : ['dependency-galaxy-drop-zone'],
                html        : 'Drop your package-lock.json here',
                domListeners: [
                    {dragover: 'up.onFileDragOver'},
                    {drop: 'up.onFileChange'}
                ]
            }, {
                module         : TextField,
                labelText      : 'Search',
                placeholderText: 'Search packages',
                listeners      : {change: 'up.onSearchChange'}
            }, {
                module   : CheckBox,
                labelText: 'Duplicate versions only',
                listeners: {change: 'up.onDuplicatesChange'}
            }, {
                module : Button,
                text   : 'Fit galaxy',
                handler: 'up.onFitGalaxy'
            }, {
                    module: Component,
                    cls   : ['dependency-galaxy-legend'],
                    vdom  : {cn: [
                        {tag: 'span', text: '● Root'},
                        {tag: 'span', cls: ['dependency-galaxy-production'], text: '● Production'},
                        {tag: 'span', cls: ['dependency-galaxy-development'], text: '● Development'},
                        {tag: 'span', cls: ['dependency-galaxy-duplicate'], text: '● Duplicate'}
                    ]}
                }, {
                module: Component,
                bind  : {text: 'status'}
            }],
            header  : {text: 'Explore'},
            closable: false
            },
            galaxy   : {
            module   : GraphScene,
            reference: 'galaxy',
            minHeight: 0,
            flex     : 1,
            bind     : {
                graphFocus: 'graphFocus'
            },
            listeners: {
                nodeClick  : 'up.onNodeClick',
                groundClick: 'up.onGroundClick'
            },
            header  : {text: 'Galaxy'},
            closable: false
            },
            packages : {
            module   : GridContainer,
            reference: 'packageGrid',
            flex     : 1,
            columns  : [
                {dataField: 'name', text: 'Package', flex: 1},
                {dataField: 'version', text: 'Version', width: 100},
                {dataField: 'depth', text: 'Depth', width: 80},
                {dataField: 'dependents', text: 'Dependents', width: 120},
                {dataField: 'duplicateCount', text: 'Versions', width: 90}
            ],
            listeners: {rowClick: 'up.onPackageClick'},
            header   : {text: 'Packages'},
            closable : false
            },
            details: {
                cls     : ['dependency-galaxy-details'],
                module  : Component,
                bind    : {text: 'pathText'},
                header  : {text: 'Dependency paths'},
                closable: false
            }
        },

        /**
         * @member {Object} perspectives
         */
        perspectives: {
            compact: {
                center: {
                    items: ['controls', 'galaxy', 'packages', 'details']
                }
            },
            desktop: {
                center: {
                    orientation: 'vertical',
                    sizes      : [0.20, 0.80],
                    children   : [{
                        items: ['controls']
                    }, {
                        orientation: 'horizontal',
                        sizes      : [0.60, 0.40],
                        children   : [
                            {items: ['galaxy']},
                            {items: ['packages', 'details']}
                        ]
                    }]
                }
            }
        },

        /**
         * @member {Object} stateProvider
         */
        stateProvider: {module: GalaxyStateProvider}
    }

    /**
     * @summary Applies the active filters to the package store.
     */
    filterPackages() {
        let provider     = this.stateProvider,
              store      = provider.getStore('packages'),
              search     = provider.getData('search').toLowerCase(),
              duplicates = provider.getData('duplicatesOnly'),
              filters    = [];

        if (search) {
            filters.push({
                property: 'name',
                operator: 'like',
                value   : search
            })
        }

        if (duplicates) {
            filters.push({
                property: 'duplicate',
                operator: '===',
                value   : true
            })
        }

        store.sorters = duplicates ? [
            {property: 'duplicateCount', direction: 'DESC'},
            {property: 'name', direction: 'ASC'},
            {property: 'version', direction: 'ASC'}
        ] : [];

        store.filters = filters
    }

    /**
     * @summary Shares the dock sorting group across windows.
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: this.id}
    }

    /**
     * @summary Finds a live pane even after it moves to another window.
     * @param {String} key
     * @returns {Object}
     */
    getGalaxyPane(key) {
        let declaration = this.getPaneDeclaration(key);

        return declaration && Neo.get(declaration.id)
    }

    /**
     * @summary Waits for the dock projection before loading the default scene.
     */
    async initializeGalaxy() {
        let me = this;

        for (let attempt = 0; attempt < 100; attempt++) {
            if (me.isDestroyed) {
                return
            }

            if (me.getGalaxyPane('galaxy')) {
                await me.loadDefaultLock();
                return
            }

            await me.timeout(50)
        }

        throw new Error('Galaxy pane was not initialized.')
    }

    /**
     * @member {Object[]} records
     * @protected
     */
    records = []

    /**
     * @member {Object[]} edges
     * @protected
     */
    edges = []

    /**
     * @summary Loads the default Neo lockfile.
     */
    async loadDefaultLock() {
        let response = await fetch('../../../package-lock.json');

        if (!response.ok) {
            throw new Error('Unable to load the default lockfile.')
        }

        this.loadLock(await response.json())
    }

    /**
     * @summary Normalizes and displays a lockfile.
     * @param {Object} lock
     */
    loadLock(lock) {
        let me = this;

        let normalizer = Neo.create(LockfileNormalizer);

        try {
            let {data, edges} = normalizer.normalize(lock);

            me.records = data;
            me.edges = edges;

            me.stateProvider.getStore('packages').setData(
                data.filter(record => record.location)
            );
            me.filterPackages();

            me.setState({
                graphFocus     : null,
                pathLines      : [],
                selected       : null,
                packageCount   : data.length - 1,
                dependencyCount: edges.length,
                errorMessage   : ''
            });

            me.getGalaxyPane('galaxy').scene = GalaxyLayout.createScene(data, edges)
        } finally {
            normalizer.destroy()
        }
    }

    /**
     * @summary Initializes the galaxy workspace.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.initializeGalaxy().catch(error => {
            console.error('Dependency Galaxy initialization:', error.stack || error.message);
            me.setState('errorMessage', 'Unable to load the default lockfile.')
        })
    }

    /**
     * @summary Toggles duplicate-version filtering.
     * @param {Object} data
     */
    onDuplicatesChange({value}) {
        let me = this;

        me.setState('duplicatesOnly', Boolean(value));
        me.filterPackages()
    }

    /**
     * @summary Reads a chosen file without sending it to a server.
     * @param {Object} data
     */
    async onFileChange(data) {
        let me = this;

        let file = data.files?.[0];

        if (!file) {
            return
        }

        try {
            me.loadLock(JSON.parse(await file.text()))
        } catch {
            me.setState('errorMessage', 'Unable to read this file; choose a valid npm package-lock.json.')
        }
    }

    /**
     * @summary Allows native file drops.
     */
    onFileDragOver() {}

    /**
     * @summary Fits the complete galaxy into the viewport.
     */
    onFitGalaxy() {
        this.getGalaxyPane('galaxy').fitScene()
    }

    /**
     * @summary Clears the current package selection.
     */
    onGroundClick() {
        let me = this;

        me.setState({
            graphFocus: null,
            pathLines : [],
            selected  : null
        });
    }

    /**
     * @summary Displays the directed dependency path to a selected node.
     * @param {Object} data
     */
    onNodeClick({index}) {
        let me = this;

        let record = me.records[index];

        if (!record) {
            return
        }

        let paths     = DependencyPaths.findPaths({edges: me.edges, target: record.location}),
              indices = new Map(me.records.map((item, i) => [item.location, i])),
              nodes   = [...new Set(paths.flat().map(location => indices.get(location)))];

        let text = paths.length ? paths.map(path => path.map(location => {
            let item = me.records[indices.get(location)];

            return `${item.name} ${item.version || ''}`.trim()
        }).join(' → ')) : ['No dependency path from the root project.'];

        me.setState({
            selected  : record.location,
            graphFocus: {
                depth: 0,
                nodes: nodes.length ? nodes : [index]
            },
            pathLines: text
        })
    }

    /**
     * @summary Selects a package from the grid.
     * @param {Object} data
     */
    onPackageClick({record}) {
        let me = this;

        let index = me.records.findIndex(item =>
            item.location === record?.location);

        if (index >= 0) {
            me.onNodeClick({index})
        }
    }

    /**
     * @summary Updates the package name filter.
     * @param {Object} data
     */
    onSearchChange({value}) {
        let me = this;

        me.setState('search', value || '');
        me.filterPackages()
    }

    /**
     * @summary Injects the shared package store when the grid is materialized.
     * @param {String} key
     * @param {Object} item
     * @returns {Object}
     */
    resolvePane(key, item) {
        let declaration = super.resolvePane(key, item);

        if (key === 'packages' &&
            declaration &&
            Neo.typeOf(declaration) !== 'NeoInstance') {
            return {
                ...declaration,
                store: this.getStateProvider().getStore('packages')
            }
        }

        return declaration
    }
}

export default Neo.setupClass(MainContainer);
