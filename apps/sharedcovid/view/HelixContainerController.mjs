import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Controller for the SharedCovid helix container: handles the collapse, flip, follow-selection, range and sort controls.
 *
 * @class SharedCovid.view.HelixContainerController
 * @extends Neo.controller.Component
 */
class HelixContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='SharedCovid.view.HelixContainerController'
         * @protected
         */
        className: 'SharedCovid.view.HelixContainerController',
        /**
         * @member {Neo.component.Helix|null} helix_=null
         * @protected
         * @reactive
         */
        helix_: null
    }

    /**
     * Triggered when accessing the helix config
     * @param {Neo.component.Helix|null} value
     * @protected
     */
    beforeGetHelix(value) {
        if (!value) {
            this._helix = value = this.getReference('helix');
        }

        return value;
    }

    /**
     * {Object} data
     */
    onCollapseButtonClick(data) {
        let panel    = this.getReference('controls-panel'),
              expand = panel.width === 40;

        panel.width = expand ? 250 : 40;

        data.component.text = expand ? 'X' : '+';
    }

    /**
     * {Object} data
     */
    onFlipItemsButtonClick(data) {
        this.helix.flipped = !this.helix.flipped;
    }

    /**
     * {Object} data
     */
    onFollowSelectionButtonClick(data) {
        let button = data.component;

        if (button.iconCls === 'fa fa-square') {
            this.helix.followSelection = true;
            button.iconCls = 'fa fa-check-square';
        } else {
            this.helix.followSelection = false;
            button.iconCls = 'fa fa-square';
        }
    }

    /**
     * @param {Object} data
     */
    onRangefieldChange(data) {
        let name = data.component.name;

        if (['deltaY', 'maxOpacity', 'minOpacity'].includes(name)) {
            data.value /= 100;
        }

        this.helix[name] = data.value;
    }

    /**
     * @param {String} id
     */
    onRangefieldMounted(id) {
        let field = Neo.getComponent(id);

        this.helix.on(field.eventName, (value) => {
            value = Math.min(Math.max(value, field.minValue), field.maxValue);
            field.value = value;
        });
    }

    /**
     * @param {Object} data
     */
    onSortButtonClick(data) {
        this.helix.store.sorters = [{
            property : data.component.field,
            direction: 'DESC'
        }];
    }
}

export default Neo.setupClass(HelixContainerController);
