import Base     from '../component/Base.mjs';
import NeoArray from '../util/Array.mjs';

/**
 * @summary Shows a status label with its leading state icon and an optional trailing icon.
 * Configure a `sideIcon*` for any state that needs a trailing icon. The icon toggles can hide either slot.
 * @class Neo.component.StatusBadge
 * @extends Neo.component.Base
 */
class StatusBadge extends Base {
    /**
     * Valid values for state
     * @member {String[]} states=['alert','error','info','neutral','success']
     * @protected
     * @static
     */
    static states = ['alert', 'error', 'info', 'neutral', 'success']

    static config = {
        /**
         * @member {String} className='Neo.component.StatusBadge'
         * @protected
         */
        className: 'Neo.component.StatusBadge',
        /**
         * @member {String} ntype='status-badge'
         * @protected
         */
        ntype: 'status-badge',
        /**
         * @member {String[]} baseCls=['neo-status-badge']
         * @protected
         */
        baseCls: ['neo-status-badge'],
        /**
         * @member {String[]} currentStateIcon=null
         */
        currentStateIcon: null,
        /**
         * @member {String[]|null} currentSideIcon=null
         */
        currentSideIcon: null,
        /**
         * Hides the leading state icon.
         * @member {Boolean} deactivateStateIcons_=false
         * @reactive
         */
        deactivateStateIcons_: false,
        /**
         * Hides the configured trailing icon.
         * @member {Boolean} deactivateSideIcons_=false
         * @reactive
         */
        deactivateSideIcons_: false,
        /**
         * @member {String} iconAlert_
         * @default 'fa fa-triangle-exclamation'
         * @reactive
         */
        iconAlert_: 'fa fa-triangle-exclamation',
        /**
         * @member {String} iconError_
         * @default 'fa fa-xmark'
         * @reactive
         */
        iconError_: 'fa fa-xmark',
        /**
         * @member {String} iconInfo_
         * @default 'fa fa-info'
         * @reactive
         */
        iconInfo_: 'fa fa-info',
        /**
         * @member {String} iconNeutral_
         * @default 'fa fa-circle'
         * @reactive
         */
        iconNeutral_: 'fa fa-circle',
        /**
         * @member {String} iconSuccess_
         * @default 'fa fa-check'
         * @reactive
         */
        iconSuccess_: 'fa fa-check',
        /**
         * @member {String} labelAlert_='Alert'
         * @reactive
         */
        labelAlert_: 'Alert',
        /**
         * @member {String} labelError_='Error'
         * @reactive
         */
        labelError_: 'Error',
        /**
         * @member {String} labelInfo_='Info'
         * @reactive
         */
        labelInfo_: 'Info',
        /**
         * @member {String} labelNeutral_='Neutral'
         * @reactive
         */
        labelNeutral_: 'Neutral',
        /**
         * @member {String} labelSuccess_='Success'
         * @reactive
         */
        labelSuccess_: 'Success',
        /**
         * Trailing icon classes for the alert state.
         * @member {String|String[]|null} sideIconAlert_=null
         * @reactive
         */
        sideIconAlert_: null,
        /**
         * Trailing icon classes for the error state.
         * @member {String|String[]|null} sideIconError_=null
         * @reactive
         */
        sideIconError_: null,
        /**
         * Trailing icon classes for the info state.
         * @member {String|String[]|null} sideIconInfo_=null
         * @reactive
         */
        sideIconInfo_: null,
        /**
         * Trailing icon classes for the neutral state.
         * @member {String|String[]|null} sideIconNeutral_=null
         * @reactive
         */
        sideIconNeutral_: null,
        /**
         * Trailing icon classes for the success state.
         * @member {String|String[]|null} sideIconSuccess_=null
         * @reactive
         */
        sideIconSuccess_: null,
        /**
         * @member {String} state_='neutral'
         * @reactive
         */
        state_: 'neutral',
        /**
         * @member {Object} _vdom
         */
        _vdom:
            {
                type: 'div', cn: [
                    {tag: 'span', cls: ['neo-state-glyph']},
                    {tag: 'span', cls: ['neo-state-text']},
                    {tag: 'span', cls: ['neo-state-glyph']}
                ]
            }
    }

    /**
     * Triggered after the deactivateStateIcons config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetDeactivateStateIcons(value, oldValue) {
        this.updateStateIconNode(this.currentStateIcon)
    }

    /**
     * @summary Refreshes the trailing slot without clearing its configured icon.
     * @protected
     */
    afterSetDeactivateSideIcons() {
        this.updateSideIconNode(this.currentSideIcon)
    }

    /**
     * Triggered after the StateIcon config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSideIcon(value, oldValue) {
        this.updateSideIconNode(value, oldValue)
    }

    /**
     * Triggered after the iconAlert config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetIconAlert(value, oldValue) {
        if (this.state === 'alert') {
            this.updateStateIconNode(value)
        }
    }

    /**
     * Triggered after the iconError config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetIconError(value, oldValue) {
        if (this.state === 'error') {
            this.updateStateIconNode(value)
        }
    }

    /**
     * Triggered after the iconInfo config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetIconInfo(value, oldValue) {
        if (this.state === 'info') {
            this.updateStateIconNode(value)
        }
    }

    /**
     * Triggered after the iconNeutral config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetIconNeutral(value, oldValue) {
        if (this.state === 'neutral') {
            this.updateStateIconNode(value)
        }
    }

    /**
     * @summary Refreshes the trailing icon when alert is the active state.
     * @param {String|String[]|null} value
     * @protected
     */
    afterSetSideIconAlert(value) {
        if (this.state === 'alert') {
            this.updateSideIconNode(value)
        }
    }

    /**
     * @summary Refreshes the trailing icon when error is the active state.
     * @param {String|String[]|null} value
     * @protected
     */
    afterSetSideIconError(value) {
        if (this.state === 'error') {
            this.updateSideIconNode(value)
        }
    }

    /**
     * @summary Refreshes the trailing icon when info is the active state.
     * @param {String|String[]|null} value
     * @protected
     */
    afterSetSideIconInfo(value) {
        if (this.state === 'info') {
            this.updateSideIconNode(value)
        }
    }

    /**
     * @summary Refreshes the trailing icon when neutral is the active state.
     * @param {String|String[]|null} value
     * @protected
     */
    afterSetSideIconNeutral(value) {
        if (this.state === 'neutral') {
            this.updateSideIconNode(value)
        }
    }

    /**
     * @summary Refreshes the trailing icon when success is the active state.
     * @param {String|String[]|null} value
     * @protected
     */
    afterSetSideIconSuccess(value) {
        if (this.state === 'success') {
            this.updateSideIconNode(value)
        }
    }

    /**
     * Triggered after the labelAlert config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLabelAlert(value, oldValue) {
        if (this.state === 'alert') {
            this.updateLabelNode(value)
        }
    }

    /**
     * Triggered after the labelError config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLabelError(value, oldValue) {
        if (this.state === 'error') {
            this.updateLabelNode(value)
        }
    }

    /**
     * Triggered after the labelInfo config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLabelInfo(value, oldValue) {
        if (this.state === 'info') {
            this.updateLabelNode(value)
        }
    }

    /**
     * Triggered after the labelNeutral config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLabelNeutral(value, oldValue) {
        if (this.state === 'neutral') {
            this.updateLabelNode(value)
        }
    }

    /**
     * Triggered after the labelSuccess config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLabelSuccess(value, oldValue) {
        if (this.state === 'success') {
            this.updateLabelNode(value)
        }
    }


    /**
     * Triggered after the state config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetState(value, oldValue) {
        let me        = this,
            isEmpty   = !value || value === '',
            vdomRoot  = me.getVdomRoot(),
            labelNode = vdomRoot.cn[1];

        me.removeAddCls('neo-state-' + oldValue, 'neo-state-' + value);

        labelNode.removeDom = isEmpty;

        if (!isEmpty) {
            let showLabel     = '';
            let showStateIcon = '';
            let showSideIcon  = '';

            switch (value) {
                case 'alert':
                    showLabel     = me.labelAlert;
                    showStateIcon = me.iconAlert;
                    showSideIcon  = me.sideIconAlert;
                    break;
                case 'error':
                    showLabel     = me.labelError;
                    showStateIcon = me.iconError;
                    showSideIcon  = me.sideIconError;
                    break;
                case 'info':
                    showLabel     = me.labelInfo;
                    showStateIcon = me.iconInfo;
                    showSideIcon  = me.sideIconInfo;
                    break;
                case 'neutral':
                    showLabel     = me.labelNeutral;
                    showStateIcon = me.iconNeutral;
                    showSideIcon  = me.sideIconNeutral;
                    break;
                case 'success':
                    showLabel     = me.labelSuccess;
                    showStateIcon = me.iconSuccess;
                    showSideIcon  = me.sideIconSuccess;
                    break;
            }

            labelNode.text = showLabel;

            me.updateStateIconNode(showStateIcon);
            me.updateSideIconNode(showSideIcon)
        }

        me.update()
    }

    /**
     * Triggered after the StateIcon config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetStateIcon(value, oldValue) {
        this.updateStateIconNode(value, oldValue)
    }

    /**
     * Triggered before the state config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetState(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'state')
    }

    /**
     * Convenience shortcut
     * @returns {Object}
     */
    getSideIconNode() {
        return this.getVdomRoot().cn[2]
    }

    /**
     * Convenience shortcut
     * @returns {Object}
     */
    getStateIconNode() {
        return this.getVdomRoot().cn[0]
    }

    /**
     * Convenience shortcut
     * @returns {Object}
     */
    updateLabelNode(value) {
        let labelNode = this.getVdomRoot().cn[1];

        labelNode.text      = value;
        labelNode.removeDom = !Boolean(value);

        this.update()
    }

    /**
     * @summary Updates the trailing icon classes and removes the node when the slot is empty or hidden.
     * @param {String|String[]|null} value
     */
    updateSideIconNode(value) {
        let me           = this,
            iconNode     = me.getSideIconNode(),
            currentValue = me.currentSideIcon;

        if (value && !Array.isArray(value)) {
            value = value.split(' ').filter(Boolean)
        }

        if (currentValue && !Array.isArray(currentValue)) {
            currentValue = currentValue.split(' ').filter(Boolean)
        }

        NeoArray.remove(iconNode.cls, currentValue);
        NeoArray.add(iconNode.cls, value);

        iconNode.removeDom = !value?.length || me.deactivateSideIcons;

        me.currentSideIcon = value;
        me.update()
    }

    /**
     * Convenience shortcut
     * @returns {Object}
     */
    updateStateIconNode(value) {
        let me           = this,
            iconNode     = me.getStateIconNode(),
            currentValue = me.currentStateIcon;

        if (value && !Array.isArray(value)) {
            value = value.split(' ').filter(Boolean)
        }

        if (currentValue && !Array.isArray(currentValue)) {
            currentValue = value.split(' ').filter(Boolean)
        }

        NeoArray.remove(iconNode.cls, currentValue);
        NeoArray.add(iconNode.cls, value);

        iconNode.removeDom = !value || value === '' || me.deactivateStateIcons;

        me.currentStateIcon = value;
        me.update()
    }

}

export default Neo.setupClass(StatusBadge);
