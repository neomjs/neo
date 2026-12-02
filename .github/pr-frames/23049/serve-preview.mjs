import {readFile}      from 'node:fs/promises';
import {resolve}       from 'node:path';
import {pathToFileURL} from 'node:url';

// Run from the Engine checkout. Only this loopback origin receives the extra Portal theme pair.
const {createFileServer} = await import(pathToFileURL(resolve('buildScripts/util/fileServer.mjs')));
const server             = createFileServer();
const config             = JSON.parse(await readFile('apps/portal/neo-config.json', 'utf8'));
config.themes.push('neo-theme-emmy-light', 'neo-theme-emmy-dark');
const [serveCheckout] = server.listeners('request');
server.removeListener('request', serveCheckout);
server.on('request', (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/apps/portal/neo-config.json') {
        response.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'});
        response.end(JSON.stringify(config));
        return;
    }
    if (url.pathname === '/amber-light' || url.pathname === '/amber-dark') {
        const theme = url.pathname.endsWith('light') ? 'neo-theme-emmy-light' : 'neo-theme-emmy-dark';
        response.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        response.end('<!doctype html><title>Amber Thread Portal preview</title><script>localStorage.setItem("portalTheme",'+JSON.stringify(theme)+');location.replace("/examples/grid")</script>');
        return;
    }
    serveCheckout.call(server, request, response);
});
server.listen(23055, '127.0.0.1', () => console.log('Portal preview on http://127.0.0.1:23055/amber-light and /amber-dark'));
