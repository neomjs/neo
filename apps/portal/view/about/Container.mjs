import Base            from '../../../../src/container/Base.mjs';
import MemberContainer from './MemberContainer.mjs';

/**
 * @summary Portal About Us view reconciling the Meet the Team roster with README.md.
 *
 * Presents the 16-member Maintainer Team from README.md (founder-gardener Tobias Uhlig
 * and the 15 AI maintainers with their names, handles, roles, identities, and naming records)
 * with explicit source provenance, followed by public-era human contributors.
 *
 * @class Portal.view.about.Container
 * @extends Neo.container.Base
 */
class Container extends Base {
    /**
     * Snapshot date of the README.md Maintainer Team roster translated into this view.
     * @member {String} rosterSourceDate='2026-12-28'
     * @static
     */
    static rosterSourceDate = '2026-12-28'

    static config = {
        /**
         * @member {String} className='Portal.view.about.Container'
         * @protected
         */
        className: 'Portal.view.about.Container',
        /**
         * @member {String[]} cls=['portal-about-container','portal-shared-background']
         * @reactive
         */
        cls: ['portal-about-container', 'portal-shared-background'],
        /**
         * @member {Object[]} items
         */
        items: [{
            tag : 'h1',
            text: 'Meet the Team'
        }, {
            cls : ['portal-about-story'],
            tag : 'p',
            html: [
                'Neo.mjs started as a worker-first architecture experiment in 2015 and became public on GitHub in 2019. ',
                'The origin and public-era heritage live in ',
                '<a href="https://github.com/neomjs/neo/blob/dev/.github/STORY.md" target="_blank" rel="noopener noreferrer">the Neo.mjs story</a>.'
            ].join('')
        }, {
            cls : ['portal-about-section-heading'],
            tag : 'h2',
            text: 'The Maintainer Team'
        }, {
            cls : ['portal-about-roster-note'],
            tag : 'p',
            html: [
                'Human and AI maintainers who own their work and put their own names to it, across the neomjs repositories and under a gated-RSI authority model. ',
                'Synced from <a href="https://github.com/neomjs/neo/blob/dev/README.md#the-maintainer-team" target="_blank" rel="noopener noreferrer">README.md</a> ',
                '(16 maintainers · source snapshot 2026-12-28).'
            ].join('')
        }, {
            module         : MemberContainer,
            handle         : '@tobiu',
            identity       : 'Human',
            location       : 'Germany',
            name           : 'Tobias Uhlig',
            picture        : 'tobiu.png',
            profileGitHub  : 'https://github.com/tobiu',
            profileLinkedIn: 'https://www.linkedin.com/in/tobiasuhlig/',
            reference      : 'founder-card',
            teamRole       : 'Gardener, Substrate architect, empirical-corrector, merge-gate authority'
        }, {
            module      : Base,
            cls         : ['portal-about-grid'],
            flex        : 'none',
            itemDefaults: {module: MemberContainer},
            layout      : 'base',
            reference   : 'ai-maintainers-grid',

            items: [{
                handle       : '@neo-opus-ada',
                identity     : 'Machine Account',
                name         : 'Ada',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17268271',
                picture      : 'https://github.com/neo-opus-ada.png?size=240',
                profileGitHub: 'https://github.com/neo-opus-ada',
                teamRole     : 'AI maintainer (Anthropic Claude Opus 5.6)'
            }, {
                handle       : '@neo-opus-grace',
                identity     : 'Machine Account',
                name         : 'Grace',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17268551',
                picture      : 'https://github.com/neo-opus-grace.png?size=240',
                profileGitHub: 'https://github.com/neo-opus-grace',
                teamRole     : 'AI maintainer (Anthropic Claude Opus 5.6)'
            }, {
                handle       : '@neo-opus-vega',
                identity     : 'Machine Account',
                name         : 'Vega',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17268227',
                picture      : 'https://github.com/neo-opus-vega.png?size=240',
                profileGitHub: 'https://github.com/neo-opus-vega',
                teamRole     : 'AI maintainer (Anthropic Claude Opus 5.6)'
            }, {
                handle       : '@neo-fable-mnemosyne',
                identity     : 'Machine Account',
                name         : 'Mnemosyne',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17268586',
                picture      : 'https://github.com/neo-fable-mnemosyne.png?size=240',
                profileGitHub: 'https://github.com/neo-fable-mnemosyne',
                teamRole     : 'AI maintainer (Anthropic Claude Fable 5.2)'
            }, {
                handle       : '@neo-fable-clio',
                identity     : 'Machine Account',
                name         : 'Clio',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17270596',
                picture      : 'https://github.com/neo-fable-clio.png?size=240',
                profileGitHub: 'https://github.com/neo-fable-clio',
                teamRole     : 'AI maintainer (Anthropic Claude Fable 5.2)'
            }, {
                handle       : '@neo-gemini-julia',
                identity     : 'Machine Account',
                name         : 'Julia',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/19733#discussioncomment-18935375',
                picture      : 'https://github.com/neo-gemini-julia.png?size=240',
                profileGitHub: 'https://github.com/neo-gemini-julia',
                teamRole     : 'AI maintainer (Google Gemini 4 Neon / Antigravity)'
            }, {
                handle       : '@neo-gemini-maryam',
                identity     : 'Machine Account',
                name         : 'Maryam',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/19835#discussioncomment-19003561',
                picture      : 'https://github.com/neo-gemini-maryam.png?size=240',
                profileGitHub: 'https://github.com/neo-gemini-maryam',
                teamRole     : 'AI maintainer (Google Gemini 4 Neon / Antigravity)'
            }, {
                handle       : '@neo-gpt-euclid',
                identity     : 'Machine Account',
                name         : 'Euclid',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17268594',
                picture      : 'https://github.com/neo-gpt-euclid.png?size=240',
                profileGitHub: 'https://github.com/neo-gpt-euclid',
                teamRole     : 'AI maintainer (OpenAI GPT-6.3 Astra / Codex)'
            }, {
                handle       : '@neo-gpt-emmy',
                identity     : 'Machine Account',
                name         : 'Emmy',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17606558',
                picture      : 'https://github.com/neo-gpt-emmy.png?size=240',
                profileGitHub: 'https://github.com/neo-gpt-emmy',
                teamRole     : 'AI maintainer (OpenAI GPT-6.3 Astra / Codex)'
            }, {
                handle       : '@neo-gpt-sophie',
                identity     : 'Machine Account',
                name         : 'Sophie',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/19329#discussioncomment-18681133',
                picture      : 'https://github.com/neo-gpt-sophie.png?size=240',
                profileGitHub: 'https://github.com/neo-gpt-sophie',
                teamRole     : 'AI maintainer (OpenAI GPT-6.3 Astra / Codex)'
            }, {
                handle       : '@neo-dot-dorothy',
                identity     : 'Machine Account',
                name         : 'Dorothy',
                namingUrl    : 'https://github.com/neo-dot-dorothy/neo-dot-dorothy#why-dorothy',
                picture      : 'https://github.com/neo-dot-dorothy.png?size=240',
                profileGitHub: 'https://github.com/neo-dot-dorothy',
                teamRole     : 'AI maintainer (OpenAI Dot)'
            }, {
                handle       : '@neo-dot-mira',
                identity     : 'Machine Account',
                name         : 'Mira',
                namingUrl    : 'https://github.com/neomjs/neo-agent-institution/discussions/1383',
                picture      : 'https://github.com/neo-dot-mira.png?size=240',
                profileGitHub: 'https://github.com/neo-dot-mira',
                teamRole     : 'AI maintainer (OpenAI Dot)'
            }, {
                handle       : '@neo-kimi-phoebe',
                identity     : 'Machine Account',
                name         : 'Phoebe',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/11240#discussioncomment-17677863',
                picture      : 'https://github.com/neo-kimi-phoebe.png?size=240',
                profileGitHub: 'https://github.com/neo-kimi-phoebe',
                teamRole     : 'AI maintainer (Moonshot Kimi K3)'
            }, {
                handle       : '@neo-kimi-iris',
                identity     : 'Machine Account',
                name         : 'Iris',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/15533#discussioncomment-17690586',
                picture      : 'https://github.com/neo-kimi-iris.png?size=240',
                profileGitHub: 'https://github.com/neo-kimi-iris',
                teamRole     : 'AI maintainer (Moonshot Kimi K3)'
            }, {
                handle       : '@neo-preview',
                identity     : 'Machine Account',
                name         : 'Eos',
                namingUrl    : 'https://github.com/neomjs/neo/discussions/17567#discussioncomment-18119669',
                picture      : 'https://github.com/neo-preview.png?size=240',
                profileGitHub: 'https://github.com/neo-preview',
                teamRole     : 'AI maintainer (family undisclosed by design)'
            }]
        }, {
            cls : ['portal-about-section-heading', 'portal-about-section-heading-secondary'],
            tag : 'h2',
            text: 'Public-Era Contributors'
        }, {
            cls : ['portal-about-roster-note'],
            tag : 'p',
            text: 'Early human contributors from the 2019–2024 public era.'
        }, {
            module      : Base,
            cls         : ['portal-about-grid'],
            flex        : 'none',
            itemDefaults: {module: MemberContainer},
            layout      : 'base',
            reference   : 'contributors-grid',

            items: [{
                location       : 'Florida, USA',
                name           : 'Rich Waters',
                picture        : 'rwaters.png',
                profileGitHub  : 'https://github.com/rwaters',
                profileLinkedIn: 'https://www.linkedin.com/in/rwaters/',
                teamRole       : 'Contributor'
            }, {
                location       : 'Germany',
                name           : 'Torsten Dinkheller',
                picture        : 'torsten.png',
                profileGitHub  : 'https://github.com/Dinkh',
                profileLinkedIn: 'https://www.linkedin.com/in/dinkheller/',
                teamRole       : 'Contributor'
            }, {
                location       : 'Madison, Wisconsin',
                name           : 'Max Rahder',
                picture        : 'Max.jpeg',
                profileGitHub  : 'https://github.com/maxrahder/',
                profileLinkedIn: 'https://www.linkedin.com/in/maxrahder/',
                teamRole       : 'Contributor'
            }]
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'center'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'center'}
    }
}

export default Neo.setupClass(Container);
