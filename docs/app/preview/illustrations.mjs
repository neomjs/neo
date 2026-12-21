/**
 * @module Docs.preview.illustrations
 * @summary Inline the artwork with the reader so compiled and installed hosts need no workspace asset paths.
 */

export const logo = 'data:image/svg+xml,' + encodeURIComponent(`<svg width="100%" height="100%" viewBox="0 0 157 157" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xml:space="preserve" xmlns:serif="http://www.serif.com/" style="fill-rule:evenodd;clip-rule:evenodd;">
    <path d="M8.841,127.508L33.676,144.928L33.675,105.744L33.675,94.343L43.023,100.871L112.335,149.272L135.026,135.569L8.841,46.576L8.841,127.508Z" style="fill:white;fill-rule:nonzero;stroke:#3E63DD;stroke-width:11.89px;"/>
    <path d="M144.867,30.661L120.032,13.241L120.033,52.425L120.034,63.826L110.686,57.298L41.374,8.897L18.682,22.6L144.867,111.593L144.867,30.661Z" style="fill:white;fill-rule:nonzero;stroke:#3E63DD;stroke-width:11.89px;"/>
</svg>`);

export const architecture = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 310" fill="none">
<defs>
 <linearGradient id="top" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#bffbff"/><stop offset=".31" stop-color="#68b7ff"/><stop offset=".6" stop-color="#446efa"/><stop offset="1" stop-color="#8055e9"/></linearGradient>
 <linearGradient id="lip"><stop stop-color="#7489fe"/><stop offset=".49" stop-color="#2349c8"/><stop offset=".5" stop-color="#67ceff"/><stop offset="1" stop-color="#284cd2"/></linearGradient>
 <linearGradient id="sheet" x1="0" x2="0.9" y1="0" y2="0.8"><stop stop-color="#97b9ff" stop-opacity=".85"/><stop offset=".52" stop-color="#5257e0" stop-opacity=".5"/><stop offset="1" stop-color="#36c8ff" stop-opacity=".75"/></linearGradient>
 <linearGradient id="edge"><stop stop-color="#c1ccff"/><stop offset=".4" stop-color="#76abff"/><stop offset=".65" stop-color="#a8f3ff"/><stop offset="1" stop-color="#6b76f2"/></linearGradient>
 <pattern id="grid" width="46" height="24" patternUnits="userSpaceOnUse"><path d="M0 0l46 24M46 0L0 24" stroke="#bfdcff" stroke-opacity=".3" stroke-width=".75"/><circle cx="23" cy="12" r="1" fill="#befaff" opacity=".8"/></pattern>
 <radialGradient id="shine"><stop stop-color="#63d3ff" stop-opacity=".84"/><stop offset="1" stop-color="#5a89ff" stop-opacity="0"/></radialGradient>
 <filter id="blur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="11"/></filter>
 <path id="silhouette" d="M138 0q-10 -5 0 -11l122 -64q11 -6 22 0l122 64q10 6 0 11L282 64q-11 6 -22 0Z"/>
 <path id="front" d="M133 -5l0 10q0 3 6 6l121 64q11 6 22 0l121 -64q6 -3 6 -6V-5l-5 5L282 64q-11 6 -22 0L138 0z"/>
 <g id="deck">
  <use href="#front" fill="url(#lip)" stroke="url(#edge)" stroke-width="1.1"/>
  <use href="#silhouette" fill="url(#sheet)" stroke="url(#edge)" stroke-width="1.4"/>
  <use href="#silhouette" fill="url(#grid)" />
  <path d="M150 -6l121 64 122 -64" stroke="#bafcff" stroke-opacity=".68" stroke-width="1"/>
  <path d="M286 66l8 -4m5 -3 4 -2m5 -3 4 -2m5 -3 4 -2" stroke="#c6ffff" stroke-width="2.2" stroke-linecap="round"/>
 </g>
 <g id="port"><circle r="7" stroke="#a9ddff" stroke-opacity=".43"/><circle r="3.1" fill="#d2fbff"/></g>
</defs>
<ellipse cx="273" cy="154" rx="219" ry="138" fill="url(#shine)" opacity=".55"/>
<g stroke="#c0ebff" opacity=".62">
 <path d="M245 42L88 124H32m174 3L61 203v45m195 -7L182 280H81m261 -134 92 -48V54l37 -20h53M325 229l68 35h74l60 31M308 81l91 -47h47" stroke-width="1.25"/>
 <path d="M270 236V24m-134 50v147m271 -134v134M76 85l399 209M31 273l473 -247" stroke-dasharray="3 5"/>
</g>
<g><use href="#port" x="32" y="124"/><use href="#port" x="61" y="248"/><use href="#port" x="81" y="280"/><use href="#port" x="434" y="54"/><use href="#port" x="467" y="264"/><use href="#port" x="446" y="34"/></g>
<g transform="translate(0 217)"><use href="#silhouette" transform="translate(0 12)" fill="#060e52" opacity=".6" filter="url(#blur)"/><use href="#deck"/></g>
<g transform="translate(0 167)"><use href="#silhouette" transform="translate(0 18)" fill="#1c2bb0" opacity=".8" filter="url(#blur)"/><use href="#deck"/></g>
<g transform="translate(0 108)">
 <use href="#silhouette" transform="translate(0 21)" fill="#12288c" opacity=".76" filter="url(#blur)"/>
 <use href="#front" fill="url(#lip)" stroke="url(#edge)" stroke-width="1.25"/>
 <use href="#silhouette" fill="url(#top)" stroke="#d7faff" stroke-width="2"/>
 <use href="#silhouette" fill="url(#grid)" opacity=".38"/>
 <path d="M148 -6l123 65 123 -65" stroke="#e0faff" opacity=".62"/><path d="M159 -6l112 -57 111 57" stroke="#e0faff" opacity=".5"/>
 <g transform="matrix(.59 -.06 .06 .49 221 -35)" fill="#4282ed" stroke="white" stroke-width="11.9" stroke-linejoin="round"><path d="M9 128l25 17V94l78 55 23-14L9 47Z"/><path d="M145 31l-25-18v51L41 9 19 23l126 89Z"/></g>
</g>
<g transform="translate(80 52) scale(.21)"><use href="#deck"/></g>
<g transform="translate(397 186) scale(.28)"><use href="#deck"/></g>
<g stroke="#c7ffff" stroke-width="1.4"><path d="M137 77h-10m5 -5v10M451 128h-10m5 -5v10M91 166H81m5 -5v10M376 273h-10m5 -5v10"/></g>
</svg>`);
