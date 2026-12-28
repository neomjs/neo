/**
 * @summary Boots the browser-readable board only after the visitor allows it.
 *
 * This document's `neo-config.json` opts into `webMcp: 'read'`, so no Neo module may load before the choice.
 * The file is a resource, because the App and Data worker builds bundle every `.mjs` file below `examples/`.
 */
const choice      = document.querySelector('.sales-pipeline-choice'),
      allow       = choice.querySelector('.sales-pipeline-choice-allow'),
      decline     = choice.querySelector('.sales-pipeline-choice-decline'),
      unsupported = choice.querySelector('.sales-pipeline-choice-unsupported'),
      supported   = typeof document.modelContext?.registerTool === 'function',
      theme       = new URLSearchParams(location.search).get('theme');

// Both boards open in the theme the catalog passed
decline.search = location.search;

if (theme) {
    choice.style.colorScheme = /-light$/.test(theme) ? 'light' : 'dark'
}

allow.hidden       = !supported;
unsupported.hidden = supported;

allow.addEventListener('click', () => {
    choice.remove();
    import('../../../../../src/MicroLoader.mjs')
}, {once: true});

// The choice is the landing frame. The app has no theme until the visitor starts it.
choice.toggleAttribute('data-neo-landing-ready', true);
