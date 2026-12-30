import ComponentController from '../../../../src/controller/Component.mjs';

/**
 * @summary Copies a question, shows or hides the questions, and ends the browser's access to the board.
 * @class Neo.examples.board.salesPipeline.browserReads.GuideContainerController
 * @extends Neo.controller.Component
 */
class GuideContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.board.salesPipeline.browserReads.GuideContainerController'
         * @protected
         */
        className: 'Neo.examples.board.salesPipeline.browserReads.GuideContainerController'
    }

    /**
     * @summary Starts with the questions closed on a phone, where the deals need the height.
     */
    onComponentConstructed() {
        super.onComponentConstructed();
        this.setState('questionsVisible', !(Neo.config.viewportWidth <= 650))
    }

    /**
     * @summary Copies the pressed question and reports whether the clipboard took it.
     * @param {Object}          data
     * @param {Neo.button.Base} data.component The pressed question
     */
    async onCopyQuestion({component}) {
        let me               = this,
            {text, windowId} = component,
            copied           = false;

        try {
            copied = await Neo.main.DomAccess.writeClipboardText({text, windowId}) === true
        } catch {
            // A closed or unavailable window does not confirm a write.
        }

        if (!me.isDestroyed) {
            me.setState('copyStatus', copied ? `Copied: ${text}` : 'Your browser blocked the copy. Type the question instead.')
        }
    }

    /**
     * @summary Reloads the document, which retires its tools and returns to the choice. A link away would leave a
     * sharing page in the back-forward cache.
     */
    onStopSharing() {
        Neo.Main.reloadWindow({windowId: this.component.windowId})
    }

    /**
     * @summary Shows or hides the questions.
     */
    onToggleQuestions() {
        let me = this;

        me.setState('questionsVisible', !me.getState('questionsVisible'))
    }
}

export default Neo.setupClass(GuideContainerController);
