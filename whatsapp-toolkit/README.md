# WhatsApp Toolkit – imbbloh

Tampermonkey script for WhatsApp Business Web: a slim bar above the message box with quick replies (with photos) and an orders overview built from order notes.

## Install (once per browser)

1. Tampermonkey → install [`loader.user.js`](https://imbbloh.github.io/acc/whatsapp-toolkit/loader.user.js).
2. Turn off any other "WhatsApp Toolkit" script.
3. Reload WhatsApp Web.

The loader downloads `whatsapp-toolkit.user.js` from this folder every time WhatsApp Web opens, so a push here reaches every browser on its next reload (GitHub can take a few minutes to serve a new version). If GitHub can't be reached, the last downloaded copy is used.

Orders, replies, photos and settings are stored in each browser, not in this repo.

## Orders on your phone

`orders.html` is a read-only orders page for the iPhone. It reads the orders summary the toolkit puts in your private sync Gist (sync must be on in at least one laptop's toolkit).

1. One-time: in this repo on GitHub go to **Settings → Pages**, set **Branch: main**, folder **/(root)**, and **Save**.
2. On the iPhone open **https://imbbloh.github.io/acc/whatsapp-toolkit/orders.html** in Safari, paste your sync token once, then **Share → Add to Home Screen**.

Tap a buyer to change their status or send the collection message (opens WhatsApp with the text filled in and marks the order Ready). Changes are written to your sync Gist, so the laptops pick them up too.

No order data is stored in this repo; the page fetches it from your private Gist with your token.
