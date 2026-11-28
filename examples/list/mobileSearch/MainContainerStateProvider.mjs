import Provider from '../../../src/state/Provider.mjs';

/**
 * @summary Holds the filter query, selected chip tags, live match count, and stores for the mobile search example.
 *
 * @class Neo.examples.list.mobileSearch.MainContainerStateProvider
 * @extends Neo.state.Provider
 */
class MainContainerStateProvider extends Provider {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.mobileSearch.MainContainerStateProvider'
         * @protected
         */
        className: 'Neo.examples.list.mobileSearch.MainContainerStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            activeTags: [],
            matchCount: 10,
            query     : ''
        },
        /**
         * @member {Object} formulas
         * @reactive
         */
        formulas: {
            hasFilters: data => Boolean(data.query) || data.activeTags.length > 0,
            isEmpty   : data => data.matchCount === 0,
            statusText: data => data.matchCount === 1 ? '1 place found' : `${data.matchCount} places found`
        },
        /**
         * @member {Object} stores
         * @reactive
         */
        stores: {
            chips: {
                data: [
                    {id: 'Coffee',  label: 'Coffee'},
                    {id: 'Quiet',   label: 'Quiet'},
                    {id: 'Transit', label: 'Transit'},
                    {id: 'Outdoor', label: 'Outdoor'}
                ],
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',    type: 'String'},
                        {name: 'label', type: 'String'}
                    ]
                }
            },
            places: {
                data: [{
                    area   : 'Docklands',
                    id     : 'harbor-roasters',
                    meta   : '180 m · Open until 18:00',
                    name   : 'Harbor Roasters',
                    summary: 'Single-origin pour-overs at long oak tables facing the water.',
                    tags   : ['Coffee', 'Quiet']
                }, {
                    area   : 'Old Town',
                    id     : 'linden-reading-room',
                    meta   : '320 m · Open until 21:00',
                    name   : 'Linden Reading Room',
                    summary: 'Sunlit mezzanine desks two minutes from the central tram stop.',
                    tags   : ['Quiet', 'Transit']
                }, {
                    area   : 'South Basin',
                    id     : 'canal-pier-kiosk',
                    meta   : '410 m · Open until 19:00',
                    name   : 'Canal Pier Kiosk',
                    summary: 'Espresso bar and timber benches beside the ferry landing.',
                    tags   : ['Coffee', 'Outdoor', 'Transit']
                }, {
                    area   : 'Greenhouse Quarter',
                    id     : 'botanical-courtyard',
                    meta   : '540 m · Open until 20:00',
                    name   : 'Botanical Courtyard',
                    summary: 'Shaded fern pergola with stone seating and drinking fountain.',
                    tags   : ['Quiet', 'Outdoor']
                }, {
                    area   : 'Rail Yard',
                    id     : 'foundry-espresso',
                    meta   : '260 m · Open until 17:30',
                    name   : 'Foundry Espresso',
                    summary: 'Quick counter service right across from platform one.',
                    tags   : ['Coffee', 'Transit']
                }, {
                    area   : 'West Park',
                    id     : 'meadow-pavilion',
                    meta   : '690 m · Open until 22:00',
                    name   : 'Meadow Pavilion',
                    summary: 'Open timber shelter surrounded by wildflowers and bike racks.',
                    tags   : ['Outdoor']
                }, {
                    area   : 'Riverfront',
                    id     : 'lantern-tea-house',
                    meta   : '350 m · Open until 20:30',
                    name   : 'Lantern Tea & Coffee',
                    summary: 'Walled garden patio with roasted oolong and batch brew.',
                    tags   : ['Coffee', 'Quiet', 'Outdoor']
                }, {
                    area   : 'Market Cross',
                    id     : 'arch-arcade-cafe',
                    meta   : '140 m · Open until 18:30',
                    name   : 'Arch Arcade Cafe',
                    summary: 'Covered stone walkway tables above the underground concourse.',
                    tags   : ['Coffee', 'Transit']
                }, {
                    area   : 'University Hill',
                    id     : 'cedar-library-annex',
                    meta   : '610 m · Open until 21:30',
                    name   : 'Cedar Library Annex',
                    summary: 'Acoustic timber study booths overlooking the cedar grove.',
                    tags   : ['Quiet']
                }, {
                    area   : 'East Quay',
                    id     : 'bridgehead-terrace',
                    meta   : '480 m · Open until 19:30',
                    name   : 'Bridgehead Terrace',
                    summary: 'Breezy river deck steps from the light-rail interchange.',
                    tags   : ['Outdoor', 'Transit']
                }],
                filters: [{
                    filterBy: ({item, value}) => {
                        let query = value?.query || '',
                            tags  = value?.tags  || [];

                        return !(
                            tags.every(tag => item.tags.includes(tag)) &&
                            (!query || [item.name, item.area, item.summary, ...item.tags]
                                .some(field => field.toLowerCase().includes(query)))
                        )
                    },
                    property: 'mobileSearch',
                    value   : {query: '', tags: []}
                }],
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'area',    type: 'String'},
                        {name: 'id',      type: 'String'},
                        {name: 'meta',    type: 'String'},
                        {name: 'name',    type: 'String'},
                        {name: 'summary', type: 'String'},
                        {name: 'tags',    type: 'Array'}
                    ]
                }
            }
        }
    }
}

export default Neo.setupClass(MainContainerStateProvider);
