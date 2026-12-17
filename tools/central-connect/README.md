# Central Connect · Home test for Mac and Windows

For [persistent recognition on Hogwarts](REGISTRATION.md#returning-guests-on-hogwarts), use **Start-HTTPS-Returns.command** only during an approved home test. It uses real UniFi guest passes and fictional profiles. It saves phone links separately from the browser preview.

For the [saved returning-phone walkthrough](REGISTRATION.md#saved-returning-phone-walkthrough), open **Preview-Returns.command** on the Mac. Test reconnects, simulated pass expiry, new private addresses, review decisions and daily attendance across restarts. This preview saves only built-in fictional examples locally. Run one preview at a time.

For the **fictional registration and matching preview**, start [Preview-Registration.command](REGISTRATION.md). It includes a guest form and a private staff review dashboard. No home controller or Planning Center credentials are needed.

For the **custom captive portal**, start with the [Mac preview and supervised Hogwarts test](HOTSPOT.md). Use **Check-Hotspot.command** to check automatic display without credentials or a Wi-Fi grant. **Home-Hotspot.command** is the separate one-phone authorization test. The desktop reader instructions below are separate.

For the supervised automatic HTTPS sign-in using your own People profile, open **Start-HTTPS-Self.command** and follow the [read-only self-test](HTTPS.md#read-only-self-test). **Start-HTTPS-Guests.command** keeps the separate fictional group test. The older **Match-My-Profile.command** uses a [desktop form](PORTAL.md).

Run this on demand on a computer on your trusted home LAN. Put only your own phone on the **home guest Wi-Fi**. Leave guest isolation on. The computer needs access to the UDM Pro. The phone needs no access to the computer or console.

## Start the guest form

Open **Preview.command** on a Mac or follow the [Guest Wi-Fi instructions](PORTAL.md).

## Original phone reader

1. Install [Node.js 24](https://nodejs.org/en/download) if needed. Extract the full ZIP. The packaged version needs no npm install.
2. Open **Start-Mac.command** on Mac or **Start-Windows.cmd** on Windows. Alternatively, from Terminal or PowerShell in the extracted folder run `node run-home.mjs --setup`.
3. Press Enter for simulation. Open [the local Scoreboard](http://127.0.0.1:43721/) on this computer. Each second represents one minute. Within about 30 seconds you should see a 20-minute qualification, a disconnect, a return and a missing reading. Switch between Player Mode and Coach Mode. Simulation never contacts UniFi.
4. Stop with **Ctrl+C** in the terminal. Closing the browser alone leaves the test running. It stops automatically after an hour. Nothing runs at startup. Restart to run a new test.

## Test your own phone

- Confirm that you are working with your **home** UDM Pro. In UniFi Network 11.1.65 check **Integrations → Documentation** for the local [connected clients endpoint](https://help.ui.com/hc/en-us/articles/45781245308183-Authorize-Hotspot-Guests-from-an-External-Portal) and MAC-address filter. Use a home-only integration key with read-only permissions. If unavailable, stick to simulation.
- Find the console's private IPv4 address. If you use a locally issued console certificate, obtain a verified copy of the console's public leaf certificate in PEM format. Confirm its SHA-256 fingerprint independently with the known console before using it. Never supply a private key. With no certificate file the app uses normal Node TLS verification including IP matching. Leave certificate verification enabled.
- Connect your phone to the guest Wi-Fi. Open that network's details on the phone. Note its current IPv4 address and its private Wi-Fi address for that network. Confirm both on the home console. Leave private addressing enabled. The test checks those two identifiers on the selected site. You confirm the network yourself. It does not enforce an SSID filter.
- Restart the launcher and type **MY PHONE**. Answer the prompts on your computer only. Leave the site ID blank if the console manages one site. For multiple sites, use the home site's ID from the local API's GET /v1/sites response. Use a full path if providing a certificate. The key prompt is hidden. Never send keys, device details or screenshots of your client list in chat.
- The session starts only after a matching wireless client is returned. The phone is checked once a minute. Leave your phone locked for 20 minutes. See if the timer qualifies. Turn Wi-Fi off on the phone and wait for a disconnected reading. Reconnect to the guest network and look for one return. Check how long UniFi takes to reflect each change. If the phone changes address, stop and verify again. Revoke temporary keys when done.

## Understanding the readings

A successful empty response means the registered address was absent from UniFi's connected list. A different IP, incomplete response or error shows unknown. A gap over 90 seconds breaks continuity. A device's connection alone cannot confirm a person's arrival or departure.

The test feeds three temporary measures to a local copy of Central Scoreboard. The weekly preview uses separate fictional data with six Campus Presence measures. Neither screen writes to CrossPointe, Planning Center or Firebase. Test results are held in memory only. UniFi may keep its usual logs. Anyone with local access to this computer may see the temporary values during the session.

## From source

Use the project's development dependencies to run from source. Build a fresh portable folder with `node tools/central-connect/package-home.mjs /path/to/new-folder`. Test with `node --test tools/central-connect/*.test.mjs` from the repository root.

## Guest portal

For the separate guest experience, see [the portal guide](PORTAL.md). Start with **Guest-Portal.command** or **Guest-Portal.cmd**. The local portal runs on port 43723.
