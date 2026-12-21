# WhatsApp Toolkit – imbbloh

Tampermonkey script for WhatsApp Business Web: a slim bar above the message box with quick replies (with photos) and an orders overview built from order notes.

## Install (once per browser)

1. Tampermonkey → install [`loader.user.js`](https://imbbloh.github.io/acc/whatsapp-toolkit/loader.user.js).
2. Turn off any other "WhatsApp Toolkit" script.
3. Reload WhatsApp Web.

The loader downloads `whatsapp-toolkit.user.js` from this folder every time WhatsApp Web opens, so a push here reaches every browser on its next reload (GitHub can take a few minutes to serve a new version). If GitHub can't be reached, the last downloaded copy is used.

Orders, replies, photos and settings are stored in each browser, not in this repo.
