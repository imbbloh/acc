// ==UserScript==
// @name         WhatsApp Toolkit - imbbloh (cloud)
// @namespace    imbbloh
// @version      1.2
// @description  Loads the latest WhatsApp Toolkit from GitHub every time WhatsApp Web opens, so every browser stays up to date without reinstalling.
// @match        https://web.whatsapp.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addElement
// @connect      raw.githubusercontent.com
// @connect      api.github.com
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

  // The toolkit runs inside the page, where WhatsApp blocks requests to other sites. For sync it asks the loader to
  // talk to GitHub Gists for it – only gist addresses are passed on, nothing else.
  document.addEventListener('imb-net-req', (e) => {
    let q; try { q = JSON.parse(e.detail); } catch { return; }
    const reply = (d) => document.dispatchEvent(new CustomEvent('imb-net-res', { detail: JSON.stringify({ id: q.id, ...d }) }));
    if (!/^https:\/\/api\.github\.com\/gists(\/|\?|$)/.test(q.url || '')) return reply({ error: 'Address not allowed' });
    GM_xmlhttpRequest({ method: q.method, url: q.url, headers: q.headers, data: q.data, timeout: 15000,
      onload: (r) => reply({ status: r.status, text: r.responseText }),
      onerror: () => reply({ error: 'No connection to GitHub' }), ontimeout: () => reply({ error: 'GitHub timed out' }) });
  });

  // If GitHub is slow or offline, fall back to the last copy downloaded on this browser.
  const fallback = setTimeout(() => run(GM_getValue('code', ''), 'saved copy (GitHub did not answer)'), 12000);

  // Ask GitHub for the newest commit first and load the script at exactly that commit – that address is never served
  // from an old cache, so a push is live on the next reload. If the API doesn't answer, use the branch address.
  function latestUrl(cb) {
    GM_xmlhttpRequest({
      method: 'GET', url: 'https://api.github.com/repos/imbbloh/acc/commits/main', timeout: 4000,
      headers: { Accept: 'application/vnd.github.sha' },
      onload: (r) => cb(r.status === 200 && /^[0-9a-f]{40}$/.test(r.responseText.trim())
        ? URL.replace('/main/', '/' + r.responseText.trim() + '/') : URL + '?t=' + Math.floor(Date.now() / 60000)),
      onerror: () => cb(URL + '?t=' + Math.floor(Date.now() / 60000)),
      ontimeout: () => cb(URL + '?t=' + Math.floor(Date.now() / 60000)),
    });
  }

  latestUrl((url) => GM_xmlhttpRequest({
    method: 'GET',
    url,
    timeout: 8000,
    onload: (r) => {
      clearTimeout(fallback);
      if (r.status === 200 && /==UserScript==/.test(r.responseText)) { GM_setValue('code', r.responseText); run(r.responseText, 'GitHub'); }
      else run(GM_getValue('code', ''), 'saved copy (GitHub answered ' + r.status + ')');
    },
    onerror: () => { clearTimeout(fallback); run(GM_getValue('code', ''), 'saved copy (GitHub unreachable)'); },
    ontimeout: () => { clearTimeout(fallback); run(GM_getValue('code', ''), 'saved copy (GitHub timed out)'); },
  }));
})();
