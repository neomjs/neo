import Component from '../../../src/component/Base.mjs';

/**
 * @class Neo.examples.worker.threeShadows.CameraControls
 * @extends Neo.component.Base
 * @summary The studio camera toolbar and the instructions shown in its place on the optical bench.
 */
class CameraControls extends Component {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.CameraControls' */
        className: 'Neo.examples.worker.threeShadows.CameraControls'
    };

    /**
     * @summary Keeps the controls in step with the currently visible desk.
     * @param {Object} state Current camera pose, tour state, mode and whether the edition contains bronze.
     */
    display({pose, playing, hunting, hasBronze}) {
        let me      = this,
            control = (label, action, attrs = {}) => ({
                id  : me.id + '-' + action, tag: 'button', type: 'button', text: label,
                data: {shadowAction: action}, ...attrs
            });

        me.getVdomRoot().cn = hunting
            ? [{tag: 'span', text: 'Turn the casting to reproduce the target shadow.'}]
            : [
                control('Play shadow hunt', 'hunt', {disabled: !hasBronze}),
                control(playing ? 'Stop rotation' : 'Play rotation', 'play'),
                control('Orbit', 'orbit', {'aria-pressed': String(pose === 'orbit')}),
                {tag: 'span', cls: ['ts-drag-note'], text: 'Drag the sculpture to turn it.'}
            ];
        me.update();
    }
}

export default Neo.setupClass(CameraControls);
