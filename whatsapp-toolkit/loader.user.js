// ==UserScript==
// @name         WhatsApp Toolkit - imbbloh (cloud)
// @namespace    imbbloh
// @version      1.0
// @description  Loads the latest WhatsApp Toolkit from GitHub every time WhatsApp Web opens, so every browser stays up to date without reinstalling.
// @match        https://web.whatsapp.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addElement
// @connect      raw.githubusercontent.com
// @run-at       document-idle
// @downloadURL  https://imbbloh.github.io/acc/whatsapp-toolkit/loader.user.js
// @updateURL    https://imbbloh.github.io/acc/whatsapp-toolkit/loader.user.js
// ==/UserScript==

(function () {
  'use strict';
  const URL = 'https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/whatsapp-toolkit.user.js';
  let ran = false;

  function run(code, from) {
    if (ran || !code) return; ran = true;
    try {
      // Run in the page itself, like a normal @grant none script.
      GM_addElement('script', { textContent: code + '\n//# sourceURL=whatsapp-toolkit.user.js' });
      console.log('[imbbloh loader] toolkit started from ' + from);
    } catch (e) {
      try { (0, eval)(code); console.log('[imbbloh loader] toolkit started from ' + from + ' (eval)'); }
      catch (e2) { console.log('[imbbloh loader] could not start the toolkit', e, e2); ran = false; }
    }
  }

  // If GitHub is slow or offline, fall back to the last copy downloaded on this browser.
  const fallback = setTimeout(() => run(GM_getValue('code', ''), 'saved copy (GitHub did not answer)'), 8000);

  GM_xmlhttpRequest({
    method: 'GET',
    url: URL + '?t=' + Math.floor(Date.now() / 60000),     // changes every minute, so a new push isn't served from an old cache
    timeout: 8000,
    onload: (r) => {
      clearTimeout(fallback);
      if (r.status === 200 && /==UserScript==/.test(r.responseText)) { GM_setValue('code', r.responseText); run(r.responseText, 'GitHub'); }
      else run(GM_getValue('code', ''), 'saved copy (GitHub answered ' + r.status + ')');
    },
    onerror: () => { clearTimeout(fallback); run(GM_getValue('code', ''), 'saved copy (GitHub unreachable)'); },
    ontimeout: () => { clearTimeout(fallback); run(GM_getValue('code', ''), 'saved copy (GitHub timed out)'); },
  });
})();
