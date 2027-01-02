import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import DealDesk            from './DealDesk.mjs';

/** @summary Mount the same application twice with independent stores and different grants. */
export const onStart = () => {
    for (let parentId of ['first', 'second']) {
        Neo.app({
            actionGrants: {person: parentId === 'first' ? [] : ['set']},
            mainView    : {module: DealDesk, theme: resolveStartTheme(Neo.config)},
            name        : 'DealActions',
            parentId
        })
    }
};
