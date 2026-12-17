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
     * @param {Object} data
     */
    onMapZoomChange(data) {
        this.getReference('zoom-field').value = data.value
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
     * @param {Object} data
     */
    onZoomFieldChange(data) {
        this.getReference('openstreetmaps-component').zoom = data.value
    }
}

export default Neo.setupClass(MainContainerController);
