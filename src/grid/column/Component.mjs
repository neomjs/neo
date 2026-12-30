import Column         from './Base.mjs';
import TreeBuilder    from '../../util/vdom/TreeBuilder.mjs';
import {isDescriptor} from '../../core/ConfigSymbols.mjs';

/**
 * @summary Renders a pooled Neo component inside each grid cell, recycling instances across rows on scroll.
 *
 * @class Neo.grid.column.Component
 * @extends Neo.grid.column.Base
 */
class Component extends Column {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.Component'
         * @protected
         */
        className: 'Neo.grid.column.Component',
        /**
         * The deepest chain of nested components any of this column's cells has reached, counting the
         * cell itself as 1. Read by `grid.View#syncBodies` to size the scroll transaction so it expands
         * the cells rather than stopping on them.
         *
         * Measured when a cell component is created rather than while scrolling: creation happens once
         * per pool slot, a scroll happens every frame.
         * @member {Number} cellDepth=1
         * @protected
         */
        cellDepth: 1,
        /**
         * The config of the component in each cell, or a function that returns it for a record. A handler in there runs for
         * the record that was under the pointer when it went down, also if the grid has sorted since.
         * @member {Function|Object|null} component=null
         */
        component: null,
        /**
         * @member {Object} defaults_
         * @protected
         * @reactive
         */
        defaults_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String} hideMode='visibility'
         */
        hideMode: 'visibility',
        /**
         * Components can delegate event listeners (or button handlers) into methods somewhere inside
         * the view controller or component tree hierarchy.
         *
         * In this case, it is helpful to know what the related record is, so we are adding the record
         * to the component as a property. By default, as 'record', but this config can change the property name.
         * @member {String} recordProperty='record'
         */
        recordProperty: 'record',
        /**
         * @member {String} rendererScope='this'
         * @protected
         */
        rendererScope: 'this',
        /**
         * @member {String} type='component'
         * @protected
         */
        type: 'component',
        /**
         * Set this config to true, in case you want to use 'bind' inside your cell based component.
         *
         * **Performance Warning (Static Bindings Only):**
         * Because grid cells are pooled and recycled during scrolling, `StateProvider` bindings are evaluated
         * exactly **once** when the component is first instantiated.
         *
         * Your `bind` functions must **never** rely on dynamically iterating `record` data from the `cellRenderer` scope.
         * Bindings are strictly for global or hierarchical UI state (e.g. `animateVisuals`).
         * For record-specific data, pass the values directly within the component config object, which is updated on every recycle.
         *
         * @member {Boolean} useBindings=false
         */
        useBindings: false
    }

    /**
     * @summary Maps record fields onto the pooled cell component config before `set()` or instantiation.
     * Override as needed inside class extensions; `data` provides `{component, record, row, ...}` when called from `cellRenderer`.
     * @param {Object} config
     * @param {Record} record
     * @param {Object} [data]
     * @returns {Object}
     */
    applyRecordConfigs(config, record, data) {
        return config
    }

    /**
     * @summary Creates or refreshes a cell component, reusing unchanged components during scrolling.
     * @param {Object}                 data                Cell render context
     * @param {Neo.grid.column.Base}   data.column         Column to render
     * @param {Number}                 data.columnIndex    Column position in this body
     * @param {Neo.component.Abstract} [data.component]    Existing pooled component
     * @param {String}                 data.dataField      Record field for this column
     * @param {Boolean}                [data.force=false]  Reapply grid, column or locale state even for an unchanged record.
     * @param {Neo.grid.Container}     data.gridContainer  Owning grid
     * @param {Object}                 data.record         Current row record
     * @param {Neo.grid.Row}           data.row            Owning row
     * @param {Number}                 data.rowIndex       Store index of the record
     * @param {Boolean}                [data.silent=false] Let the grid flush the component with its row.
     * @param {Neo.data.Store}         data.store          Grid store
     * @param {Number|String}          data.value          Current field value
     * @returns {Neo.component.Abstract} The new or reused cell component
     */
    cellRenderer(data) {
        let me                                                     = this,
            {component, force, gridContainer, record, row, silent} = data,
            {appName, windowId}                                    = gridContainer,
            {recordProperty}                                       = me,
            componentConfig                                        = me.component;

        if (!force && component && component[recordProperty] === record && component.lastRecordVersion === record.version) {
            return component
        }

        if (Neo.typeOf(componentConfig) === 'Function') {
            componentConfig = componentConfig(data)
        }

        componentConfig = me.applyRecordConfigs(componentConfig, record, data);
        componentConfig = {...componentConfig};

        if (component) {
            component.lastRecordVersion = record.version;

            delete componentConfig.className;
            delete componentConfig.module;
            delete componentConfig.ntype;

            componentConfig[recordProperty] = record;

            if (componentConfig.hideMode === undefined) {
                componentConfig.hideMode = me.hideMode
            }

            // **Prevent Stale State in Pooled Cells**
            // During grid scrolling (Row Pooling), existing cell components are recycled for new records.
            // If a new record is missing a data field, `record[dataField]` returns `undefined`.
            // The Neo.mjs config system's `set()` method ignores `undefined` values, meaning the
            // component would retain the old record's state, causing visual bugs (e.g., showing a
            // GitHub org from the previous row on a user who has no orgs).
            // Converting `undefined` to `null` forces the change detection to explicitly clear the state.
            for (let key in componentConfig) {
                if (componentConfig[key] === undefined) {
                    componentConfig[key] = null
                }
            }

            // Enforce static bindings on pooled components to prevent OOM leaks
            // Bindings belong to the global UI state, not iterating record state.
            delete componentConfig.bind;

            component.set(componentConfig, silent);

            if (componentConfig.items !== undefined) {
                me.cellDepth = Math.max(me.cellDepth, TreeBuilder.getComponentDepth(component))
            }
        } else {
            component = Neo.create({
                hideMode: me.hideMode,
                ...me.defaults,
                ...componentConfig,
                appName,
                parentComponent  : row,
                [recordProperty] : record,
                lastRecordVersion: record.version,
                theme            : row.theme,
                windowId
            });

            // Only create bindings ONCE upon component instantiation
            if (me.useBindings) {
                gridContainer.body.getStateProvider()?.createBindings(component)
            }

            // A cell may be a container whose children carry the record-derived content, and those
            // children sit one component boundary further from grid.View than the cell does. Publish the
            // reach here so the scroll transaction can be sized from what the cells actually are.
            me.cellDepth = Math.max(me.cellDepth, TreeBuilder.getComponentDepth(component))
        }

        return component
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me  = this,
            out = super.toJSON();

        out.recordProperty = me.recordProperty;
        out.useBindings    = me.useBindings;

        if (Neo.isObject(me.component)) {
            out.component = me.serializeConfig(me.component)
        }

        if (Neo.isObject(me.defaults)) {
            out.defaults = me.serializeConfig(me.defaults)
        }

        return out
    }
}

export default Neo.setupClass(Component);
