# Central Connect · Test your own CrossPointe profile

The [trusted HTTPS self-test](HTTPS.md#read-only-self-test) uses the automatic phone portal and the operator’s own People profile. The [HTTP hotspot pilot](HOTSPOT.md) uses fixed fictional profiles. The following instructions cover the separate desktop tools.

This is a one-hour, one-phone test on a computer you control. The form opens on that computer. It uses the phone you select in Terminal. It cannot change Wi-Fi settings, send messages or create or edit profiles.

1. In the [Planning Center developer account](https://api.planningcenteronline.com/oauth/applications), select CrossPointe Church. Under Personal Access Tokens create a temporary token for your own account. Name it Central Connect Home Test. Keep its Application ID and Secret private. The earlier OAuth client ID is separate. The token inherits your permissions. This launcher issues only GET requests. See [authentication](https://api.planningcenteronline.com/docs/overview/authentication).
2. Leave your Mac on the trusted LAN. Join your home guest network on your phone. Check its current IPv4 address and its private Wi-Fi MAC address for that network.
3. Open **Match-My-Profile.command** on your Mac or **Match-My-Profile.cmd** on Windows. Type **MY PHONE**. Enter the home console IPv4, site ID (blank for one site), phone IPv4, phone Wi-Fi MAC, the full path to the previously verified public certificate and your home UniFi integration key. See [home setup](README.md).
4. After the phone is confirmed, paste the personal token Application ID and Secret into the separate hidden prompts. The browser never needs those credentials. No keys are saved by Connect.
5. When Terminal displays the address, open [Match my profile](http://127.0.0.1:43724/) on that same Mac. Enter your own first and last name as recorded in People, one email and one US phone number from your profile. Confirm the adult and device statement. Review the required attendance notice and choose **Agree and check my profile**. The email and text boxes are independent, optional test choices. They do not change subscriptions.
6. Look for **Profile matched** and **Device linked for this test**. Check [the local Scoreboard](http://127.0.0.1:43724/scoreboard). Your phone is checked once per minute. The existing 20-minute rule applies. The test link clears when removed, when you stop the process with Control+C or after an hour. Revoke your temporary token in Planning Center when finished.

A different account, mismatched details, another candidate including a shared phone, an incomplete API response or a disconnected device prevents automatic linking. A match reflects only records your account can see. Review other profiles manually. This test never creates one. For questions about the data or deletion, contact [CrossPointe](https://www.crosspointe.tv/contact). Do not post keys or personal details in chat.


## Try the guest form

On a Mac open **Preview.command**. On Windows open **Guest-Portal.cmd** and press Enter. With Node.js 24 or newer you can also run `node run-portal.mjs` in the kit folder. Open [the local form](http://127.0.0.1:43723/) on the same computer. No Planning Center login or client ID is needed.

Use fictional details. The preview simulates verification and keeps its sample directory in memory for one hour. No texts, email, Planning Center updates or network changes occur. Use **Try another guest** to clear the device link and local readings while keeping the sample directory. Ctrl+C stops the test and discards the directory.

| First and last name | Email | US phone | Expected result |
| --- | --- | --- | --- |
| Jordan Taylor | jordan@example.com | 615-555-0101 | Active profile matched |
| Alex Rivera | alex@example.com | 615-555-0103 | New profile on first submission, existing profile on repeat |
| Casey Lee | casey@example.com | 615-555-0102 | Inactive profile held for review |
| Jordan Taylor | jordan@example.com | 615-555-0103 | Conflicting details held for review |

Check the adult and device confirmation. The attendance agreement is required. Leave both optional communication boxes blank on the first pass, then try one of them. The local test result shows the selection. [The local Scoreboard](http://127.0.0.1:43723/scoreboard) measures visits only after a confirmed match or creation. Each simulated second represents one minute. Remove the link to stop counting. The guest-facing hotspot page omits the local results.

## Use your own phone with sample profiles

Stop the preview first. Connect your phone to home guest Wi-Fi while the computer stays on your trusted home LAN. Open **Guest-Portal.command** or **Guest-Portal.cmd** and type **MY PHONE**. Follow the [original guide](README.md) for the controller IP, site, phone IP, private Wi-Fi address, verified certificate and hidden UniFi key. Use the full path to the verified certificate from the original home test. This kit contains no certificate or credentials.

Open the form on your computer. Profile matching still uses the fictional directory. Only phone presence comes from UniFi. The launcher performs read-only checks once a minute. It cannot open a captive portal on your phone. The previous OAuth test on port 43722 remains separate.

## Server integration

The source-only HTTPS hotspot listener is for one isolated test phone. It requires a trusted certificate, an allowed AP and SSID, the original client IPv4 address, UniFi controller verification and a server registration handler. It can grant the verified guest 60 minutes of Wi-Fi after a valid form. It does not start automatically. Do not point a router at the desktop preview.

For live testing, supply the registration handler from `createChurchRegistration` with a limited server-side People access token, a trusted, session-bound contact verifier, a durable reservation store, a receipt store and a restricted staff review queue. The guest-facing application never receives the token. The original OpenID-only client cannot search People. See [Planning Center authentication](https://api.planningcenteronline.com/docs/overview/authentication).

Validate directory visibility and lookup behavior against known test records before enabling creation. Creation defaults off. A verified contact with a unique full name, email and phone match to the same active adult can be linked after accepting the attendance notice. Shared identifiers, partial matches, inactive profiles and children require review. New profile creation requires no matches and a durable reservation covering both contact channels. Staff must reconcile partial results before releasing a reservation. Person, email and phone creation are separate requests. No existing profile is changed.

Before a campus trial, implement verified contact ownership and revocation, address shared devices and minors, and decide how long to retain data. Record opt-in requests independently, preserve existing unsubscribes, and apply [Planning Center’s text consent guidance](https://help.planningcenter.com/en/139181-gather-consent-to-text.html) before enabling any messaging. The test copy and checkboxes do not subscribe anyone.

## Build from source

With root dependencies installed, run `npm ci --prefix tools/central-connect --ignore-scripts`, then `node --test tools/central-connect/*.test.mjs` and `node tools/central-connect/package-home.mjs /path/to/new-folder`. The personal profile mode is restricted to GET requests. The church registration service and hotspot listener are separate.
