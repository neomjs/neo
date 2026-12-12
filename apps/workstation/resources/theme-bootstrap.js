/** @summary Sets the staged window color scheme before Workstation's module loader starts. */
(() => {
    const
        schemes = Object.freeze({
            'neo-theme-blue-slate-dark': 'dark',
            'neo-theme-blue-slate-light': 'light'
        }),
        defaultTheme   = 'neo-theme-blue-slate-dark',
        params         = new URLSearchParams(location.search),
        requestedTheme = params.get('theme'),
        // A launcher in another theme carries its scheme: a light Portal opens Workstation light
        carriedTheme   = Object.keys(schemes).find(name => requestedTheme?.endsWith('-' + schemes[name])),
        theme          = Object.hasOwn(schemes, requestedTheme)
            ? requestedTheme
            : carriedTheme ?? defaultTheme,
        meta           = document.createElement('meta');

    // The App Worker resolves its theme from this query, so it has to read the class this window wears
    if (carriedTheme && theme !== requestedTheme) {
        params.set('theme', theme);
        history.replaceState(history.state, '', `${location.pathname}?${params}${location.hash}`)
    }

    meta.name    = 'color-scheme';
    meta.content = schemes[theme];
    document.currentScript.before(meta);

    globalThis.WorkstationBootstrap = Object.freeze({
        colorScheme: meta.content,
        defaultTheme,
        schemes,
        shell      : Boolean(globalThis.neoShell) || /\bElectron\//i.test(globalThis.navigator?.userAgent ?? ''),
        theme
    })
})()
