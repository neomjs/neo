import Component                            from '../../../src/component/Base.mjs';
import Container                            from '../../../src/container/Base.mjs';
import ExampleEvents                        from './ExampleEvents.mjs';
import Popout                               from '../../../src/plugin/Popout.mjs';
import {decodeExperiment, encodeExperiment} from './experimentRecipe.mjs';

/**
 * @summary Shows the component of an example on a class page, without the workbench or the page around it.
 *
 * Importing the `app.mjs` of an example registers its classes and starts no app. A workbench hands over what its
 * `createExampleComponent()` returns, any other view is shown as a whole.
 * @class Docs.view.ExampleStage
 * @extends Neo.container.Base
 */
class ExampleStage extends Container {
    static config = {
        /**
         * @member {String} className='Docs.view.ExampleStage'
         * @protected
         */
        className: 'Docs.view.ExampleStage',
        /**
         * @member {String[]} baseCls=['docs-example-stage', 'neo-container']
         */
        baseCls: ['docs-example-stage', 'neo-container'],
        /**
         * The class whose events the page lists. Null for one which is not a component.
         * @member {String|null} classId=null
         */
        classId: null,
        /**
         * The configs of the component which a visitor can change, as the class record lists them.
         * @member {Object[]} configs=[]
         */
        configs: [],
        /**
         * The events of the class with an entry in the reference: `{access, href}` by name.
         * @member {Object} documentedEvents={}
         */
        documentedEvents: {},
        /**
         * The entry of a class record: the path of the example's page and the class name of its view.
         * @member {Object|null} example=null
         */
        example: null,
        /**
         * True only for a public Engine class with its own example.
         * @member {Boolean} experimentEnabled=false
         */
        experimentEnabled: false,
        /**
         * An explicitly shared, untrusted recipe, restored only after the control values have bound.
         * @member {String|null} experimentRecipe=null
         */
        experimentRecipe: null,
        /**
         * @member {Object|String|null} layout='fit'
         * @reactive
         */
        layout: 'fit',
        /**
         * True lists the protected events too.
         * @member {Boolean} showProtected_=false
         * @reactive
         */
        showProtected_: false,
        /**
         * The page which can show the component in a window of its own. Null for a host without such a page.
         * @member {String|null} windowUrl=null
         */
        windowUrl: null
    }

    /**
     * The fields for the `configs`. They exist as long as the component does.
     * @member {Docs.view.ExampleControls|null} controls=null
     */
    controls = null
    /**
     * What the instances of the class fire. Without a `classId` there is no such list.
     * @member {Docs.view.ExampleEvents|null} eventList=null
     */
    eventList = null
    /**
     * The result of restoring an incoming recipe, or an explicit clipboard action.
     * @member {String} experimentStatus=''
     */
    experimentStatus = ''
    /**
     * The exact live recipe to which the last experiment status belongs.
     * @member {String|null} experimentStatusRecipe=null
     */
    experimentStatusRecipe = null

    /**
     * Triggered after the showProtected config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowProtected(value, oldValue) {
        let {eventList} = this;

        if (eventList) {
            eventList.showProtected = value
        }
    }

    /**
     * @summary Describes what stands on the stage.
     * @param {Neo.core.Base}               View      Main view of the example.
     * @param {Neo.component.Base|Object} [component] What a workbench shows.
     * @returns {Object}
     * @protected
     */
    createView(View, component) {
        let view = View.prototype;

        if (!component) {
            return {module: View}
        }

        return {
            module: Container,
            // The sheets of a workbench style its component too, and nothing creates the workbench here
            additionalThemeFiles: ['Neo.examples.ConfigurationViewport', view.className],

            cls: [
                ...View.config.cls || [],
                // With a width of its own it doesn't fill the stage, so it stands in the middle too
                ...component.width || !view.isWideComponent(component.module?.prototype ?? component) ? ['neo-stage-compact'] : []
            ],
            items : [view.createExampleContainer([component])],
            layout: 'fit'
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let {controls, eventList} = this;

        super.destroy(...args);

        // The page refers to them until they leave it, the same way as the stage
        controls?.destroy(...args);
        eventList?.destroy(...args)
    }

    /**
     * @summary Builds a portable recipe for this exact public Engine example, without inspecting its runtime data.
     * @returns {Object} `{recipe, unsupported}`
     */
    getExperimentRecipe() {
        let me = this;

        if (!me.experimentEnabled || !me.controls || !me.classId?.startsWith('Neo.') || me.example?.module !== me.classId) return {recipe: null};

        let {entries, unsupported} = me.controls.getExperimentChanges(),
            recipe                 = !unsupported && encodeExperiment(me.classId, me.example.path, entries);

        return {recipe: recipe || null, unsupported: unsupported || entries.length > 0 && !recipe}
    }

    /**
     * @summary Loads the example. A page which the visitor leaves meanwhile destroys the stage first.
     * @protected
     */
    async initAsync() {
        await super.initAsync();
        this.isDestroyed || await this.loadExample()
    }

    /**
     * @summary Imports the classes of the example, puts its component on the stage and creates the controls.
     * @returns {Promise<void>}
     * @protected
     */
    async loadExample() {
        let me                 = this,
            {configs, example} = me,
            {path, view}       = example;

        try {
            let [Controls] = await me.trap(Promise.all([
                    configs.length && import('./ExampleControls.mjs'),
                    Neo.currentWorker.importApp(path.replace(/index\.html$/, 'app.mjs')),
                    me.mountedPromise
                ])),
                View           = Neo.ns(view),
                workbench      = View.prototype,
                config         = workbench.createExampleComponent?.(),
                // Creation consumes the config, so the copy comes first
                authoredConfig = Neo.clone(config, true, true),
                root           = me.add(me.createView(View, config)),
                component      = config ? root.items[0].items[0] : root;

            if (Controls) {
                me.controls = Neo.create(Controls.default, {
                    authoredConfig,
                    component,
                    configs,
                    listeners: {change: () => me.fire('exampleChange')},
                    parent   : me.parent,
                    workbench
                })
            }

            if (me.experimentRecipe !== null) {
                let entries = decodeExperiment(me.experimentRecipe, me.classId, example.path);

                me.experimentStatus = me.experimentEnabled && me.classId?.startsWith('Neo.') && example.module === me.classId &&
                    entries && me.controls?.restoreExperiment(entries)
                    ? 'Shared configuration restored.'
                    : 'This shared configuration could not be fully restored.';

                me.experimentStatusRecipe = me.getExperimentRecipe().recipe
            }

            if (me.eventList) {
                me.eventList.view = component
            }

            me.fire('exampleChange')
        } catch (error) {
            if (error !== Neo.isDestroyed) {
                console.error(`${view} does not run on the class page`, error);
                me.fire('exampleError', {error})
            }
        }
    }

    /**
     * @summary Creates the list of events with the stage, so its place is there before the example has loaded, and
     * prepares the way into another window.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        // The other window loads no code editor, so an example with one stays here
        if (me.windowUrl && Neo.currentWorker.isSharedWorker && !me.example.needs?.includes('MonacoEditor')) {
            me.plugins = [{module: Popout, url: me.windowUrl}];
            me.on({popin: me.onPopin, popout: me.onPopout, scope: me})
        }

        if (me.classId) {
            me.eventList = Neo.create(ExampleEvents, {
                appName      : me.appName,
                classId      : me.classId,
                documented   : me.documentedEvents,
                parentId     : me.parentId,
                showProtected: me.showProtected,
                windowId     : me.windowId
            })
        }
    }

    /**
     * @summary Takes the note away, since the component is back.
     * @protected
     */
    onPopin() {
        let me = this;

        me.remove(me.getItem('away'));
        me.fire('exampleChange')
    }

    /**
     * @summary Leaves a note for the component. In the other window it stands on a stage with the same styles.
     * @param {Object}             data
     * @param {Neo.container.Base} data.target The main view of the other window.
     * @protected
     */
    onPopout({target}) {
        let me = this;

        target.additionalThemeFiles = [me.className];
        Neo.currentWorker.insertThemeFiles(target.windowId, me.__proto__);
        target.addCls('docs-example-stage');

        me.add({
            module   : Component,
            cls      : ['stage-away'],
            reference: 'away',
            text     : 'The same instance runs in its own window now. Close that window to bring it back.'
        });

        me.fire('exampleChange')
    }

    /**
     * @summary Moves the component into a window of its own, or back.
     */
    toggleWindow() {
        let popout = this.getPlugin('popout');

        popout.target ? popout.close() : popout.open()
    }
}

/**
 * Fires when the component stands on the stage, and after each change of one of the `configs`.
 * @event exampleChange
 */

/**
 * Fires when the example could not be loaded or created, so the page can offer its link instead.
 * @event exampleError
 * @param {Object} data
 * @param {Error}  data.error
 */

export default Neo.setupClass(ExampleStage);
