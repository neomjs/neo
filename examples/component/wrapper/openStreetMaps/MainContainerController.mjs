import ComponentController from '../../../../src/controller/Component.mjs';

/**
 * @class Neo.examples.component.wrapper.osmMaps.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.wrapper.OpenStreetMaps.MainContainerController'
         * @protected
         */
        className: 'Neo.examples.component.wrapper.OpenStreetMaps.MainContainerController'
    }

    /**
     * True while a map zoom level gets written into the zoom field
     * @member {Boolean} isSyncingMapZoom=false
     * @protected
     */
    isSyncingMapZoom = false

    /**
     * @summary Rounds a map zoom level to the zoom field's `stepSize` and clamps it into the field's value range.
     *
     * OpenLayers reports fractional zoom levels while wheel or pinch zooming.
     * @param {Number}                value
     * @param {Neo.form.field.Number} field
     * @returns {Number|null} null for a non-finite value
     */
    normalizeMapZoom(value, field) {
        if (!Number.isFinite(value)) {
            return null
        }

        let {maxValue, minValue, stepSize} = field,
            base                           = minValue ?? 0,
            step                           = stepSize || 1;

        value = base + Math.round((value - base) / step) * step;

        if (Neo.isNumber(maxValue)) {
            value = Math.min(value, maxValue)
        }

        if (Neo.isNumber(minValue)) {
            value = Math.max(value, minValue)
        }

        return value
    }

    /**
     * @param {Object} data
     */
    onFlyToButtonClick(data) {
        this.getReference('openstreetmaps-component').panTo({lat: 37.655, lng: -122.4175})
    }

    /**
     * @param {Object} data
     */
    onFlyToIcelandButtonClick(data) {
        this.getReference('openstreetmaps-component').panTo({ lat: 64.963051,lng: -19.020835})
    }

    /**
     * Shows whether the earthquake data loaded, is empty or could not be loaded
     * @param {Object} data
     * @param {Number} [data.count]
     * @param {String} data.status 'loaded', 'empty' or 'failed'
     */
    onMapDataLoad(data) {
        this.getReference('data-status').text = {
            empty : 'No earthquakes recorded',
            failed: 'Earthquake data could not be loaded',
            loaded: `${data.count} earthquakes`
        }[data.status]
    }

    /**
     * @summary Shows the map zoom level inside the zoom field as a valid field value.
     * @param {Object} data
     * @param {Number} data.value
     */
    onMapZoomChange(data) {
        let me    = this,
            field = me.getReference('zoom-field'),
            value = me.normalizeMapZoom(data.value, field);

        if (value !== null) {
            me.isSyncingMapZoom = true;

            try {
                field.value = value
            } finally {
                me.isSyncingMapZoom = false
            }
        }
    }

    /**
     * @param {Object} data
     */
    onRemoveMarkerButtonClick(data) {
        let button = data.component,
            map    = this.getReference('openstreetmaps-component');

        if (button.mode === 'hide') {
            button.set({
                iconCls: 'fa fa-location-dot',
                mode   : 'show',
                text   : 'Show marker'
            });

            map.hideMarker('-13')
        } else {
            button.set({
                iconCls: 'fa-solid fa-trash',
                mode   : 'hide',
                text   : 'Hide marker'
            });

            map.showMarker('-13')
        }
    }

    /**
     * @summary Applies zoom field edits to the map.
     *
     * Changes caused by `onMapZoomChange()` are skipped: writing the rounded level back would snap a smooth wheel zoom.
     * @param {Object} data
     * @param {Number} data.value
     */
    onZoomFieldChange(data) {
        let me    = this,
            value = me.normalizeMapZoom(data.value, data.component);

        if (!me.isSyncingMapZoom && value !== null) {
            me.getReference('openstreetmaps-component').zoom = value
        }
    }
}

export default Neo.setupClass(MainContainerController);
