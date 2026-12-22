import Container     from '../../../src/container/Base.mjs';
import ExampleEvents from './ExampleEvents.mjs';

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
         * @member {Object|String|null} layout='fit'
         * @reactive
         */
        layout: 'fit',
        /**
         * True lists the protected events too.
         * @member {Boolean} showProtected_=false
         * @reactive
         */
        showProtected_: false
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

        // The sheet of a workbench styles its component too, and nothing creates the workbench here
        Neo.currentWorker.insertThemeFiles(this.windowId, view);

        return {
            module: Container,
            cls   : [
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
     * @summary Creates the list of events with the stage, so its place is there before the example has loaded.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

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
