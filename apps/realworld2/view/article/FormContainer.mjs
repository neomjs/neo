import ChipField from '../../../../src/form/field/Chip.mjs';
import Container from '../../../../src/form/Container.mjs';
import TextArea  from '../../../../src/form/field/TextArea.mjs';
import Toolbar   from '../../../../src/toolbar/Base.mjs';
import TextField from '../../../../src/form/field/Text.mjs';

/**
 * @summary Article editor form with title, description, body and tag fields.
 * @class RealWorld2.view.article.FormContainer
 * @extends Neo.form.Container
 */
class FormContainer extends Container {
    static config = {
        /**
         * @member {String} className='RealWorld2.view.article.FormContainer'
         * @protected
         */
        className: 'RealWorld2.view.article.FormContainer',
        /**
         * @member {Object} itemDefaults
         */
        itemDefaults: {
            style: {
                maxWidth: '500px'
            }
        },
        /**
         * @member {Array} items
         */
        items: [{
            module       : TextField,
            labelPosition: 'inline',
            labelText    : 'Article Title',
            name         : 'title'
        }, {
            module       : TextField,
            labelPosition: 'inline',
            labelText    : 'What\'s this article about?',
            name         : 'description'
        }, {
            module       : TextArea,
            labelPosition: 'inline',
            labelText    : 'Write your article (in markdown)',
            name         : 'body'
        }, {
            module       : ChipField,
            displayField : 'name',
            labelPosition: 'inline',
            labelText    : 'Enter Tags',
            name         : 'tags',
            reference    : 'tags',
            store        : [],
            valueField   : 'id'
        }, {
            module: Toolbar,
            items : ['->', {
                text: 'Publish Article'
            }],
            style: {
                maxWidth: '500px',
                padding : 0
            }
        }],
        /**
         * @member {Object} layout
         */
        layout: {ntype: 'base'}
    }
}

export default Neo.setupClass(FormContainer);
