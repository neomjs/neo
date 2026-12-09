import ComponentColumn from './Component.mjs';
import IconComponent   from '../../component/Icon.mjs';

/**
 * @summary Renders a FontAwesome or CSS icon inside a grid cell.
 *
 * @class Neo.grid.column.Icon
 * @extends Neo.grid.column.Component
 */
class Icon extends ComponentColumn {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.Icon'
         * @protected
         */
        className: 'Neo.grid.column.Icon',
        /**
         * @member {String|null} cellIconCls=null
         */
        cellIconCls: null,
        /**
         * @member {Object} defaults
         * @protected
         */
        defaults: {
            module: IconComponent
        },
        /**
         * @member {String} type='icon'
         * @protected
         */
        type: 'icon'
    }

    /**
     * @param {Object} config
     * @param {Record} record
     * @returns {Object}
     */
    applyRecordConfigs(config, record) {
        let me          = this,
            value       = me.getRecordValue(record),
            cellIconCls = me.cellIconCls;

        if (cellIconCls) {
            return {
                cellIconCls,
                hidden: !value,
                ...config
            }
        }

        return {
            cellIconCls: value,
            hidden     : !value,
            ...config
        }
    }
}

export default Neo.setupClass(Icon);
