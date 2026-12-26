# Cloud watcher (Oracle Cloud Always Free)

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

## Good to know
- WhatsApp allows **4 linked devices** besides your phone (e.g. 2 laptops + iPad + watcher).
- Open WhatsApp on your phone at least every ~14 days, or linked devices get logged out. If that happens the page shows the QR again.
- Unread chats are skipped so they stay unread; they're checked once you've read them.
- Status: `sudo systemctl status imb-watcher` · logs: `sudo journalctl -u imb-watcher -f` · restart: `sudo systemctl restart imb-watcher`
- Remove: `sudo systemctl disable --now imb-watcher`, then unlink it under Linked devices on your phone.
