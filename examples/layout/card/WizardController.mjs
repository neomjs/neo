import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Moves the setup wizard between its steps. Its Back and Next buttons name their handlers, which are found here.
 *
 * @class Neo.examples.layout.card.WizardController
 * @extends Neo.controller.Component
 */
class WizardController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.layout.card.WizardController'
         * @protected
         */
        className: 'Neo.examples.layout.card.WizardController'
    }

    /**
     * @summary Shows a step: the buttons follow it, and the last step reads what the first two took.
     * @param {Number} index
     */
    goTo(index) {
        let me            = this,
            cardContainer = me.getReference('card-container'),
            last          = cardContainer.items.length - 1;

        if (index === last) {
            me.getReference('summary').text =
                `${me.getReference('workspace-name').value} is ready, and an invite goes to ${me.getReference('invite-email').value}.`
        }

        cardContainer.layout.activeIndex = index;
        me.getReference('prev-button').disabled = index === 0;
        me.getReference('next-button').disabled = index === last
    }

    /**
     * @summary Shows the next step.
     */
    onNextButtonClick() {
        this.goTo(this.getReference('card-container').layout.activeIndex + 1)
    }

    /**
     * @summary Shows the step before.
     */
    onPrevButtonClick() {
        this.goTo(this.getReference('card-container').layout.activeIndex - 1)
    }
}

export default Neo.setupClass(WizardController);
