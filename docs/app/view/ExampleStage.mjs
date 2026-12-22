import Container from '../../../src/container/Base.mjs';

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
         * The entry of a class record: the path of the example's page and the class name of its view.
         * @member {Object|null} example=null
         */
        example: null,
        /**
         * @member {Object|String|null} layout='fit'
         * @reactive
         */
        layout: 'fit'
    }

    /**
     * @summary Describes what stands on the stage.
     * @param {Neo.core.Base} View Main view of the example.
     * @returns {Object}
     * @protected
     */
    createView(View) {
        let view = View.prototype,
            component;

        if (!view.createExampleComponent) {
            return {module: View}
        }

        component = view.createExampleComponent();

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
     * @summary Loads the example. A page which the visitor leaves meanwhile destroys the stage first.
     * @protected
     */
    async initAsync() {
        await super.initAsync();
        this.isDestroyed || await this.loadExample()
    }

    /**
     * @summary Imports the classes of the example and puts its component on the stage.
     * @returns {Promise<void>}
     * @protected
     */
    async loadExample() {
        let me           = this,
            {path, view} = me.example;

        try {
            await me.trap(Promise.all([
                Neo.currentWorker.importApp(path.replace(/index\.html$/, 'app.mjs')),
                me.mountedPromise
            ]));

            me.add(me.createView(Neo.ns(view)))
        } catch (error) {
            if (error !== Neo.isDestroyed) {
                console.error(`${view} does not run on the class page`, error);
                me.fire('exampleError', {error})
            }
        }
    }
}

/**
 * Fires when the example could not be loaded or created, so the page can offer its link instead.
 * @event exampleError
 * @param {Object} data
 * @param {Error}  data.error
 */

export default Neo.setupClass(ExampleStage);
