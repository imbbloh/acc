# Cloud watcher (Oracle Cloud Always Free or Google Cloud free e2-micro)

Keeps WhatsApp Web open on a free cloud server with the toolkit in **watcher mode**, so the phone orders page stays up to date without a laptop. It reads only and never sends messages. It shows as one of your WhatsApp **Linked devices**.

## Set up (once, about 30–60 min)

1. **Sign up** at https://www.oracle.com/cloud/free/ and pick **Singapore** as your home region. The card is only for verification.
2. **Create the server:** Menu → Compute → Instances → **Create instance**.
   - Image: **Canonical Ubuntu 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, **1 OCPU, 3 GB memory** (marked "Always Free-eligible")
   - Networking: keep the defaults (a public IP is assigned)
   - SSH keys: **Generate a key pair for me** → **Save private key** (keep this file safe)
   - **Create**. If it says "Out of capacity", try again later or pick another availability domain.
3. **Connect** from Windows (PowerShell), using the IP shown on the instance page:
   `ssh -i "$HOME\Downloads\ssh-key-XXXX.key" ubuntu@<public IP>`
   (type `yes` the first time; if Windows complains about key permissions, use Oracle's **Cloud Shell** instead.)
4. **Install** by pasting this, then paste your sync token when asked:
   `curl -fsSL https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher/install.sh | sudo bash`
5. **Link WhatsApp:** open the orders page **on a laptop**. It shows a QR code within a minute or two. On your phone: WhatsApp → Settings → **Linked devices → Link a device** → scan it.
6. The orders page now shows **☁️ Cloud watcher online**.

## Google Cloud instead of Oracle

1. Sign up at https://console.cloud.google.com (card for verification; you get a 90-day trial credit). To keep the server after 90 days, choose **Activate full account** – the free e2-micro stays free, and a **budget alert of $1** (Billing → Budgets & alerts) warns you if anything ever costs money.
2. **Compute Engine → VM instances → Create instance** (enable the API if asked):
   - Region **us-west1 (Oregon)** (free tier is US-only: us-west1, us-central1, us-east1)
   - Machine type **E2 → e2-micro**
   - Boot disk → **Change** → **Ubuntu 24.04 LTS (x86/64)**, disk type **Standard persistent disk**, **30 GB**
   - **Create** (the price estimate shown ignores the free tier)
3. Click **SSH** next to the instance (opens a terminal in your browser) and run the same install line as step 4 above.
4. Link WhatsApp as in step 5.

The e2-micro has 1 GB of memory, so the installer adds swap and runs Chromium in a lean mode; it may be slower to start.

## Updates
The watcher updates itself: every 10 minutes it checks this repo, reloads WhatsApp Web when the toolkit changed, and replaces itself and restarts when the watcher changed. To force it now: `curl -fsSL https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher/update.sh | sudo bash`

## Good to know
- WhatsApp allows **4 linked devices** besides your phone (e.g. 2 laptops + iPad + watcher).
- Open WhatsApp on your phone at least every ~14 days, or linked devices get logged out. If that happens the page shows the QR again.
- Unread chats are skipped so they stay unread; they're checked once you've read them.
- Status: `sudo systemctl status imb-watcher` · logs: `sudo journalctl -u imb-watcher -f` · restart: `sudo systemctl restart imb-watcher`
- Remove: `sudo systemctl disable --now imb-watcher`, then unlink it under Linked devices on your phone.

## Health report

The watcher writes `watcher-health.txt` to a separate, unlisted Gist every few minutes: state, version, last check, list counts and fixed reasons. It never contains buyer names, numbers, addresses, items or messages. Copy its link from the orders page → settings.
