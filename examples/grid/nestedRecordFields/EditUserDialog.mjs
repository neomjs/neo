import Button       from '../../../src/button/Base.mjs';
import CheckBox     from '../../../src/form/field/CheckBox.mjs';
import CountryField from '../../../src/form/field/Country.mjs';
import DateField    from '../../../src/form/field/Date.mjs';
import Dialog       from '../../../src/dialog/Base.mjs';
import TextField    from '../../../src/form/field/Text.mjs';

/**
 * @summary Modal form dialog for editing a partner row's nested `user` and `address` fields with explicit Save/Cancel
 * commit semantics, keyboard focus trapping, focus restoration to the actual opener, and a position kept
 * inside the viewport when the window narrows while it is open.
 * @class Neo.examples.grid.nestedRecordFields.EditUserDialog
 * @extends Neo.dialog.Base
 */
class EditUserDialog extends Dialog {
    /**
     * @summary Resolves the initial and live presentation from the owning viewport's width.
     * @param {Number} width
     * @returns {String}
     */
    static getPresentation(width) {
        return width <= 600 ? 'sheet' : 'dialog'
    }

    static config = {
        className     : 'Neo.examples.grid.nestedRecordFields.EditUserDialog',
        closeAction   : 'hide',
        cls           : ['neo-edit-partner-dialog'],
        /**
         * Keeps the dialog inside its boundary container when the window narrows while it is open
         * ({@link Neo.dialog.Base#keepInBoundary}).
         * @member {Boolean} keepInBoundary=true
         * @reactive
         */
        keepInBoundary: true,
        keys          : {
            Enter : 'onKeyDownEnter',
            Escape: 'onKeyDownEscape'
        },
        modal: true,
        /**
         * Partner contact record currently being edited.
         * @member {Object|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @summary Applies the new presentation to the existing editor when the owning viewport crosses the breakpoint.
         * @member {Object} responsive
         */
        responsive: {
            compact: {presentation: 'sheet'},
            wide   : {presentation: 'dialog'}
        },
        /**
         * @summary Uses the same width decision for live resizes and initial opening.
         * @member {Object} responsiveConfig
         */
        responsiveConfig: {
            compact: ({width}) => EditUserDialog.getPresentation(width) === 'sheet',
            wide   : ({width}) => EditUserDialog.getPresentation(width) === 'dialog'
        },
        title    : 'Edit Partner Contact',
        trapFocus: true,

        style: {
            maxHeight: 'calc(100dvh - 24px)',
            width    : 'min(420px, calc(100vw - 24px))'
        },

        containerConfig: {
            cls       : ['neo-edit-partner-dialog-body'],
            layout    : {ntype: 'vbox', align: 'stretch'},
            scrollable: 'y'
        },

        itemDefaults: {
            flex      : 'none',
            labelWidth: 108,
            width     : '100%'
        },

        items: [{
            module   : TextField,
            labelText: 'First Name',
            reference: 'firstname-field'
        }, {
            module   : TextField,
            labelText: 'Last Name',
            reference: 'lastname-field'
        }, {
            module   : TextField,
            labelText: 'City',
            reference: 'city-field'
        }, {
            module    : CountryField,
            bind      : {store: 'stores.countries'},
            labelText : 'Country',
            reference : 'country-field',
            valueField: 'code'
        }, {
            module   : TextField,
            labelText: 'Organization',
            reference: 'organization-field'
        }, {
            module   : DateField,
            labelText: 'Renewal Date',
            reference: 'date-field'
        }, {
            module   : CheckBox,
            cls      : ['neo-edit-partner-dialog-selected'],
            labelText: 'Selected Row',
            reference: 'selected-field'
        }, {
            ntype : 'container',
            cls   : ['neo-edit-partner-dialog-actions'],
            layout: {ntype: 'hbox', align: 'center', pack: 'end'},
            width : '100%',

            items: [{
                module   : Button,
                handler  : 'up.onCancelButtonClick',
                reference: 'cancel-button',
                text     : 'Cancel'
            }, {
                module   : Button,
                cls      : ['neo-dialog-save-button'],
                handler  : 'up.onSaveButtonClick',
                reference: 'save-button',
                text     : 'Save'
            }]
        }]
    }

    /**
     * Populates draft form fields whenever `record` changes without mutating the record until Save.
     * @param {Record|null} value
     * @param {Record|null} oldValue
     * @protected
     */
    async afterSetRecord(value, oldValue) {
        if (value) {
            await this.timeout(20);
            this.populateFields(value)
        }
    }

    /**
     * @summary Restores focus to the row or floating Edit button that opened the dialog as it leaves the DOM.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        return this.animateTarget || super.getFocusReturnTarget()
    }

    /**
     * Discards draft edits and hides the dialog.
     */
    onCancelButtonClick() {
        this.populateFields(this.record);
        this.closeOrHide()
    }

    /**
     * Submits the form on `Enter` inside plain text inputs and leaves the sheet grip, buttons and picker fields
     * (`Country`, `Date`) to handle their own keyboard input.
     * @param {Object} data
     */
    onKeyDownEnter(data) {
        let me      = this,
            pathIds = new Set((data?.path || []).map(node => node.id)),
            skipIds = [
                me.down({reference: 'cancel-button'})?.id,
                me.down({reference: 'country-field'})?.id,
                me.down({reference: 'date-field'})?.id,
                me.down({ntype: 'sheet-handle'})?.id,
                me.headerToolbar?.id
            ];

        if (skipIds.some(id => id && pathIds.has(id))) {
            return
        }

        me.onSaveButtonClick()
    }

    /**
     * Commits draft field edits back to `this.record` via `record.set(...)`, updating nested `user` and `address`
     * objects and marking changed grid cells via `trackModifiedFields`, then closes the dialog.
     */
    onSaveButtonClick() {
        let me     = this,
            record = me.record;

        if (!record) {
            return
        }

        let firstname    = me.down({reference: 'firstname-field'}).value ?? '',
            lastname     = me.down({reference: 'lastname-field'}).value ?? '',
            city         = me.down({reference: 'city-field'}).value ?? '',
            rawCountry   = me.down({reference: 'country-field'}).value,
            country      = Neo.isRecord(rawCountry) ? rawCountry.code : (rawCountry?.code || rawCountry || ''),
            organization = me.down({reference: 'organization-field'}).value ?? '',
            date         = me.down({reference: 'date-field'}).getSubmitValue?.() || me.down({reference: 'date-field'}).value || '',
            selected     = Boolean(me.down({reference: 'selected-field'}).checked),
            updates      = {},
            userDiff     = {},
            addressDiff  = {};

        if (firstname !== record['user.firstname']) {
            userDiff.firstname = firstname
        }
        if (lastname !== record['user.lastname']) {
            userDiff.lastname = lastname
        }
        if (Object.keys(userDiff).length > 0) {
            updates.user = {...record.user, ...userDiff}
        }

        if (city !== record['address.city']) {
            addressDiff.city = city
        }
        if (country && country !== record['address.country']) {
            addressDiff.country = country
        }
        if (Object.keys(addressDiff).length > 0) {
            updates.address = {...record.address, ...addressDiff}
        }

        if (organization !== record.organization) {
            updates.organization = organization
        }
        if (date && date !== record.date) {
            updates.date = date
        }

        if (Object.keys(updates).length > 0) {
            record.set(updates)
        }

        if (selected !== Boolean(record['annotations.selected'])) {
            let store = me.getStateProvider().getStore('mainStore');

            if (!selected) {
                record.set({annotations: {selected: false}})
            } else {
                store.forEach(item => {
                    if (Boolean(item['annotations.selected']) !== (item === record)) {
                        item.set({annotations: {selected: item === record}})
                    }
                })
            }
        }

        me.closeOrHide()
    }

    /**
     * Copies values from `record` into the form controls without writing back to the store.
     * @param {Record|null} record
     */
    populateFields(record) {
        if (!record) {
            return
        }

        let me = this;

        me.down({reference: 'firstname-field'})   .value   = record['user.firstname'];
        me.down({reference: 'lastname-field'})    .value   = record['user.lastname'];
        me.down({reference: 'city-field'})        .value   = record['address.city'];
        me.down({reference: 'country-field'})     .value   = record['address.country'];
        me.down({reference: 'organization-field'}).value   = record.organization;
        me.down({reference: 'date-field'})        .value   = record.date;
        me.down({reference: 'selected-field'})    .checked = Boolean(record['annotations.selected'])
    }

    /**
     * Restores the draft fields from the record before the dialog mounts, in case a previous open left edits
     * behind: the dialog takes focus into `First Name` as it mounts, so a later reset would erase what is typed.
     * @param {...*} args
     */
    show(...args) {
        this.populateFields(this.record);
        super.show(...args)
    }
}

export default Neo.setupClass(EditUserDialog);
