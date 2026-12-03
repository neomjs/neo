import Button      from '../../../src/button/Base.mjs';
import Component   from '../../../src/component/Base.mjs';
import Container   from '../../../src/container/Base.mjs';
import Image       from '../../../src/component/Image.mjs';
import Sculpture   from './Sculpture.mjs';
import SliderField from '../../../src/form/field/Slider.mjs';

/**
 * @class Umbra.view.Turntable
 * @extends Neo.container.Base
 * @summary Permanent station beneath the floating projection instrument.
 */
class Turntable extends Container {
    static config = {
        /** @member {String} className='Umbra.view.Turntable' */
        className: 'Umbra.view.Turntable',
        /**
         * @member {String[]} cls=['umbra-turntable']
         */
        cls: ['umbra-turntable'],
        /** @member {Object[]} items Solid, lamp projection and rotation control. */
        items: [
            {
                module: Container,
                cls   : ['umbra-film'],
                layout: 'base',
                items : [
                    {
                        module: Container,
                        cls   : ['umbra-solid'],
                        layout: 'base',
                        items : [
                            {module: Component, cls: ['umbra-film-label'], text: 'Sculpture'},
                            {
                                module: Sculpture,
                                alt   : 'Oblique view of the current sculpture. Drag horizontally to turn.',
                                bind  : {src: 'form'}
                            }
                        ]
                    },
                    {
                        module: Container,
                        cls   : ['umbra-lamp'],
                        layout: 'base',
                        items : [
                            {module: Component, cls: ['umbra-film-label'], text: 'Shadow screen'},
                            {module: Image, alt: 'Shadow from the rotating sculpture', bind: {src: 'shadow'}}
                        ]
                    }
                ]
            },
            {
                module: Container,
                cls   : ['umbra-turn-controls'],
                layout: 'base',
                items : [
                    {
                        module       : SliderField,
                        labelPosition: 'top',
                        minValue     : 0,
                        maxValue     : 90,
                        step         : 1,
                        bind         : {labelText: data => `Turntable · ${data.angle}°`, value: 'angle'},
                        listeners    : {change: 'onAngle'},
                        sliderConfig : {
                            ariaLabel         : 'Turntable',
                            tooltipMode       : 'active',
                            tooltipFormatter  : ({value}) => value + '°',
                            valueTextFormatter: ({value}) => value + ' degrees'
                        }
                    },
                    {module: Button, text: 'Cat', handler: 'onCat'},
                    {module: Button, text: 'Teapot', handler: 'onPot'},
                    {module: Button, text: 'Open projection', handler: 'onOpenProjection'}
                ]
            },
            {
                module: Component,
                cls   : ['umbra-caption'],
                text  : 'For a second display, open the projection and drag its title bar past the workspace edge.'
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(Turntable);
