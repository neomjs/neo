import Component from '../../../src/component/Base.mjs';

/**
 * @summary The studio camera toolbar and the instructions shown in its place on the optical bench.
 * @class Neo.examples.worker.threeShadows.CameraControls
 * @extends Neo.component.Base
 */
class CameraControls extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.CameraControls'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.CameraControls'
    }

    /**
     * @summary Keeps the controls in step with the currently visible desk.
     * @param {Object} state Current camera pose, tour state, mode and whether the edition contains bronze.
     */
    display({hasBronze, hunting, playing, pose}) {
        let me      = this,
            control = ({action, attrs={}, label}) => ({
                id  : me.id + '-' + action,
                tag : 'button',
                type: 'button',
                text: label,
                data: {shadowAction: action},
                ...attrs
            });

        me.getVdomRoot().cn = hunting
            ? [{tag: 'span', text: 'Turn the casting to reproduce the target shadow.'}]
            : [
                control({action: 'hunt', attrs: {disabled: !hasBronze}, label: 'Play shadow hunt'}),
                control({action: 'play', label: playing ? 'Stop rotation' : 'Play rotation'}),
                control({action: 'orbit', attrs: {'aria-pressed': String(pose === 'orbit')}, label: 'Orbit'}),
                {tag: 'span', cls: ['ts-drag-note'], text: 'Drag the sculpture to turn it.'}
            ];
        me.update()
    }
}

export default Neo.setupClass(CameraControls);
