import Component            from '../../../src/component/Base.mjs';
import Image                from '../../../src/component/Image.mjs';
import Container            from '../../../src/container/Base.mjs';
import Button               from '../../../src/button/Base.mjs';
import Range                from '../../../src/form/field/Range.mjs';
import ProjectionController from './ProjectionController.mjs';

/**
 * @class Umbra.view.ProjectionScreen
 * @extends Neo.container.Base
 * @summary A live inspection instrument. Its owner-specific provider survives a native tear-out.
 */
class ProjectionScreen extends Container {
    static config = {
        /** @member {String} className='Umbra.view.ProjectionScreen' */
        className: 'Umbra.view.ProjectionScreen',
        /**
         * @member {String[]} cls=['umbra-projection']
         */
        cls: ['umbra-projection'],
        /** @member {Object} controller The instrument's display and turntable controls. */
        controller: ProjectionController,
        /** @member {Object[]} items Live projection and protected-plate measurement. */
        items: [
            {
                module: Component,
                cls   : ['umbra-register'],
                bind  : {text: (data) => data.title + ' · ' + (data.followLamp ? data.angle + '°' : data.pinned + ' plate')}
            },
            {
                module: Container,
                cls   : ['umbra-screen-modes'],
                layout: 'base',
                items : [
                    {module: Button, text: 'Pinned plate', handler: 'onPin', bind: {pressed: (data) => !data.followLamp}},
                    {module: Button, text: 'Follow turntable', handler: 'onFollow', bind: {pressed: 'followLamp'}}
                ]
            },
            {
                module: Image,
                bind  : {
                    alt: (data) =>
                        data.followLamp ? 'Live shadow at ' + data.angle + ' degrees' : data.pinned + ' pinned shadow',
                    src: (data) => (data.followLamp ? data.shadow : data.pinPlate)
                }
            },
            {
                module           : Range,
                labelText        : 'Projection angle (°)',
                labelPosition    : 'top',
                showResultInLabel: true,
                minValue         : 0,
                maxValue         : 90,
                stepSize         : 1,
                useInputEvent    : true,
                bind             : {hidden: (data) => !data.followLamp, value: 'angle'},
                listeners        : {change: 'onTurn'}
            },
            {
                module: Component,
                role  : 'status',
                bind  : {text: (data) => `${data.pinned} pinned · ${data.pinnedError} changed cells`}
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(ProjectionScreen);
