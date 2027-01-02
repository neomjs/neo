import BaseDialog                from './Base.mjs';
import SearchFilter              from '../collection/SearchFilter.mjs';
import Component                 from '../component/Base.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import Text                      from '../form/field/Text.mjs';
import List                      from '../list/Base.mjs';
import {resolveCallback}         from '../util/Function.mjs';

/**
 * @summary A searchable dialog that resolves command handlers in the owning component's controller.
 * @class Neo.dialog.CommandPalette
 * @extends Neo.dialog.Base
 */
class CommandPalette extends BaseDialog {
    static config = {
        /**
         * @member {String} className='Neo.dialog.CommandPalette'
         * @protected
         */
        className: 'Neo.dialog.CommandPalette',
        /**
         * @member {String} ntype='command-palette'
         * @protected
         */
        ntype: 'command-palette',
        /**
         * @member {String[]} cls=['neo-command-palette']
         */
        cls: ['neo-command-palette'],
        /**
         * Commands with a stable `id`, a display `name`, and the host controller method's name in `handler`.
         * Set `available` to false to keep a command visible without enabling it.
         * @member {Object[]} commands_
         * @reactive
         */
        commands_: {[isDescriptor]: true, clone: 'deep', value: []},
        /**
         * @member {Object} containerConfig
         */
        containerConfig: {layout: {ntype: 'vbox', align: 'stretch', gap: '10px'}},
        /**
         * @member {Object} headerConfig
         */
        headerConfig: {actions: ['close']},
        /**
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                query: {
                    module     : Text,
                    [mergeFrom]: 'searchFieldConfig',
                    hideLabel  : true,
                    listeners  : {change: 'up.onQueryInput'},
                    reference  : 'query'
                },
                choices: {
                    module        : List,
                    displayField  : 'label',
                    itemRole      : 'option',
                    itemsFocusable: false,
                    keepFocusIndex: true,
                    listeners     : {itemClick: 'up.onAction'},
                    reference     : 'choices',
                    role          : 'listbox',
                    store         : {
                        model: {fields: [
                            {name: 'id',       type: 'String'},
                            {name: 'name',     type: 'String'},
                            {name: 'label',    type: 'String'},
                            {name: 'disabled', type: 'Boolean'}
                        ]},
                        filters: [{module: SearchFilter, ownerRole: 'palette-query', fields: ['name'], value: ''}]
                    },
                    vdom: {'aria-label': 'Commands'}
                },
                searchStatus: {
                    module   : Component,
                    reference: 'searchStatus',
                    role     : 'status',
                    vdom     : {tag: 'p', 'aria-live': 'polite'}
                }
            }
        },
        /**
         * @member {Boolean} modal=true
         */
        modal: true,
        /**
         * @member {String} query_=''
         * @reactive
         */
        query_: '',
        /**
         * @member {Object} searchFieldConfig_
         * @reactive
         */
        searchFieldConfig_: {[isDescriptor]: true, merge: 'deep', value: {placeholderText: 'Type a command'}},
        /**
         * @member {String} title='Commands'
         */
        title: 'Commands',
        /**
         * @member {Boolean} trapFocus=true
         */
        trapFocus: true
    }

    /**
     * @summary Publishes the host's commands in the List's owned Store.
     * @param {Object[]} value The command descriptors
     * @protected
     */
    afterSetCommands(value) {
        let me      = this,
            choices = me.getReference('choices');

        if (choices) {
            choices.store.data = value.map(({available, id, name}) => ({
                id, name,
                disabled: available === false,
                label   : available === false ? `${name} (unavailable)` : name
            }));
            me.syncSearchStatus(choices)
        }
    }

    /**
     * @summary Starts keyboard interaction in the search field once the dialog mounts.
     * @param {Boolean} value Whether the dialog is mounted
     * @param {Boolean} oldValue Previous mount state
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        value && this.getReference('query')?.focus()
    }

    /**
     * @summary Synchronizes the editable search field and the command filter.
     * @param {String} value Search text
     * @protected
     */
    afterSetQuery(value) {
        let me      = this,
            choices = me.getReference('choices'),
            field   = me.getReference('query');

        if (choices && field) {
            if (field.value !== value) {
                field.value = value
            }

            choices.store.filters.find(filter => filter.ownerRole === 'palette-query').value = value;
            me.syncSearchStatus(choices)
        }
    }

    /**
     * @summary Closes the palette and invokes the enabled command in its owning controller.
     * @param {Object} data List activation data
     * @returns {*}
     * @protected
     */
    onAction(data) {
        let me       = this,
            {record} = data,
            fn, handler, scope;

        if (!record || record.disabled) return;

        handler = me.commands.find(command => command.id === record.id)?.handler;
        if (!handler) return;

        // 'up.' starts at the parent of the scope, and the host is the parent of the palette.
        scope = Neo.isString(handler) && handler.startsWith('up.') ? me : me.parentComponent ?? me;

        ({fn, scope} = resolveCallback(handler, scope));

        if (Neo.isFunction(fn)) {
            me.close();
            return fn.call(scope, data)
        }
    }

    /** @summary Connects the search field to the List's keyboard navigation and initial command data. */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            choices = me.getReference('choices'),
            query   = me.getReference('query');

        choices.navigator = {eventSource: query.getInputElId(), nextKey: 'ArrowDown', previousKey: 'ArrowUp', wrap: true};

        Object.assign(query.getInputEl(), {
            role               : 'combobox',
            'aria-autocomplete': 'list',
            'aria-controls'    : choices.id,
            'aria-expanded'    : 'true',
            'aria-label'       : 'Search commands'
        });

        me.afterSetCommands(me.commands);
        me.afterSetQuery(me.query)
    }

    /**
     * @summary Sends native input changes through the reactive query.
     * @param {Object} data Field change data
     * @protected
     */
    onQueryInput({value}) {
        this.query = value
    }

    /**
     * @summary Announces the result count or the reason the list is empty.
     * @param {Neo.list.Base} choices The filtered command list
     * @protected
     */
    syncSearchStatus(choices) {
        let count = choices.store.getCount();

        this.getReference('searchStatus').text = count
            ? `${count} ${count === 1 ? 'command' : 'commands'}`
            : this.query ? 'No matching commands' : 'No commands'
    }
}

export default Neo.setupClass(CommandPalette);
