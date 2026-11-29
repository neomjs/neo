import Component           from '../../../../src/controller/Component.mjs';
import SourceViewComponent from "./SourceViewComponent.mjs";

/**
 * @class Docs.view.classdetails.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Component {
    static config = {
        /**
         * @member {String} className='Docs.view.classdetails.MainContainerController'
         * @protected
         */
        className: 'Docs.view.classdetails.MainContainerController'
    }

    /**
     *
     * @param {Object} data
     */
    onHeaderClick(data) {
        Neo.Main.setRoute({
            value: `/viewSource/${this.component.structureData.className}`
        })
    }

    /**
     *
     * @param {Neo.collection.Base} store
     */
    onMutateItems(store) {
        let me              = this,
            countConfigs    = 0,
            countEvents     = 0,
            countMethods    = 0,
            countPrivates   = 0,
            countProtecteds = 0,
            countStatics    = 0;

        store.forEach(item => {
            if (item.kind === 'function') {
                countMethods++
            } else if (item.kind === 'member') {
                countConfigs++
            } else {
                countEvents++
            }

            if (item.access === 'private') {
                countPrivates++
            } else if (item.access === 'protected') {
                countProtecteds++
            }

            if (item.scope === 'static') {
                countStatics++
            }
        });

        me.getReference('showConfigs')         .text = 'Configs '   + countConfigs;
        me.getReference('showMethods')         .text = 'Methods '   + countMethods;
        me.getReference('showEvents')          .text = 'Events '    + countEvents;
        me.getReference('showPrivateMembers')  .text = 'Private '   + countPrivates;
        me.getReference('showProtectedMembers').text = 'Protected ' + countProtecteds;
        me.getReference('showStaticMembers')   .text = 'Static '    + countStatics
    }

    /**
     *
     * @param {Object} data
     */
    onScrollIntoView(data) {
        let me     = this,
            button = Neo.getComponent(data.target.id);

        Neo.main.addon.HighlightJS.scrollIntoView({
            text   : button.reference === 'showCssVariables' ? 'CSS variables' : button.reference.substr(4),
            vnodeId: me.component.vdom.id
        })
    }

    /**
     *
     * @param {Object} data
     */
    onSearchFieldChange(data) {
        this.getReference('classdetails-memberslist').filterMembersQuery = data.value
    }

    /**
     * @summary Updates the CSS variables section shortcut after loading or filtering the reference.
     * @param {Object} data Total and visible hook counts.
     */
    onThemeHooksChange({count, total}) {
        this.getReference('showCssVariables').set({
            ariaLabel: 'CSS variables ' + count,
            disabled : !count,
            hidden   : !total
        })
    }

    /**
     *
     * @param {Object} data
     */
    onToggleMembers(data) {
        let button      = Neo.getComponent(data.target.id),
            membersList = this.getReference('classdetails-memberslist');

        button.iconCls = button.checked ? 'fa fa-square' : 'fa fa-check-square';
        button.checked = !button.checked;

        membersList[button.reference] = button.checked
    }
}

export default Neo.setupClass(MainContainerController);
