import ComponentColumn   from './Component.mjs';
import IconLinkComponent from './component/IconLink.mjs';

/**
 * @summary Renders a LinkedIn profile link icon inside a grid cell.
 *
 * @class Neo.grid.column.LinkedIn
 * @extends Neo.grid.column.Component
 */
class LinkedIn extends ComponentColumn {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.LinkedIn'
         * @protected
         */
        className: 'Neo.grid.column.LinkedIn',
        /**
         * Defaults to `'fa-brands fa-linkedin'`.
         * @member {String|null} cellIconCls
         */
        cellIconCls: 'fa-brands fa-linkedin',
        /**
         * @member {Object} defaults
         * @protected
         */
        defaults: {
            module: IconLinkComponent
        },
        /**
         * @member {String} type='linkedin'
         * @protected
         */
        type: 'linkedin'
    }

    /**
     * @param {Object} config
     * @param {Record} record
     * @returns {Object}
     */
    applyRecordConfigs(config, record) {
        let me  = this,
            url = me.getRecordValue(record);

        if (url && !url.startsWith('http')) {
            url = `https://www.linkedin.com/in/${url}/`
        }

        return {
            cellIconCls: me.cellIconCls,
            url,
            ...config
        }
    }
}

export default Neo.setupClass(LinkedIn);
