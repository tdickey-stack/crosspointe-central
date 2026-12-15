# Central Connect Admin 0.3.0 on Gringotts

## Open the dashboard

1. Connect this paired Mac to the trusted church LAN. Double-click **Open-Connect-Admin.command** and leave its Terminal window open. It uses Node 24 or newer. No TrueNAS password or SSH session is needed.
2. Once Terminal confirms the connection, open [Central Connect on Gringotts](http://127.0.0.1:43885/admin). The page should say **Gringotts · Administration**. Enter **connect-admin** and the separate Central Connect password. Never enter a TrueNAS or Planning Center password.
3. The admin session lasts 30 minutes. Refreshing the page requires signing in again. A new session replaces the previous one. Sign out and press Control+C in the launcher window when finished. This leaves the NAS service running.

**Simulation only.** This instance has its own SQLite database and audit history. It starts with 56 fictional adults at 20 minutes. Changing the minimum to 45 minutes should give 41 adults with all devices active. Open the Scoreboard sample again after changing the minimum. History identifies the account that applied a change. Return to 20 minutes when finished. There is no publishing, guest authorization, controller access or PCO connection.

## Operation

The Mac viewer listens only on 127.0.0.1 port 43885 and sends requests to 192.168.1.4 port 43885 over authenticated TLS. The browser sees local HTTP on this Mac. The private client key stays in the signed-in Mac user's Library/Application Support/CrossPointe Central Connect/gringotts-admin folder. Do not share that folder. The launcher files alone cannot pair another Mac. No system trust settings were changed. Paired access includes the fictional aggregate and sample Scoreboard views. A password is additionally required for admin records and changes.

The TrueNAS custom app is **central-connect-admin**. Keep **central-connect** (0.1.0) separate. The new app runs as 43782:43782. Only admin-simulation is writable. The read-only admin-auth folder holds the server credentials, client certificate and salted password verifier. Both reside inside the encrypted Gringotts/central-connect dataset. Keep the parent root-only. The published port is restricted to the NAS LAN address. Keep guest Wi-Fi unchanged. Stop only central-connect-admin in TrueNAS Apps to withdraw access. If a key is lost, stop the app and re-pair before restarting.

## Maintenance

Renew both certificates before **December 15, 2027**. Generate a new private key on each endpoint and exchange public certificates over an authenticated administrative connection. Preserve the IP subject alternative name 192.168.1.4 on the server certificate and the matching serverAuth and clientAuth purposes. Keep private files at 0600 and folders at 0700. For a password reset, run Pair-Admin.command with the username and a new private output path from the source directory. Replace only account.json in admin-auth with the generated verifier under owner 43782 and restart the admin app. Recheck access denial, sign-in and history. Never put keys or password material in Compose, the image or source control.

This is a single-operator pilot. Review backup and recovery, individual staff access and retention before introducing real data. There is no live mode switch.
