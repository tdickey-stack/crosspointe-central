# Central Connect · Home test for Mac and Windows

## Offline attendance dashboard

Open **Central Connect Dashboard.html** directly in a browser. This standalone fictional preview works offline without a launcher, server, credentials or network access. Its 52 weeks cover December 14, 2025 through December 12, 2026 in Central time. It never reads a registration database, device, controller, Planning Center account or production reports.

Use **Registrations → Register guest** for the [integrated guest and Planning Center review walkthrough](REGISTRATION.md#in-the-offline-dashboard). The badge counts registrations needing a match or a contact decision. Start with John Smith’s shared email or Sam Brooks’ proposed phone. Use **People** to follow the link back to a registration.

**Saved locally** means the browser has saved this file’s fictional directory, registration decisions, device links, visits and reporting settings. Reopen the same file at the same path in the same regular browser profile. A different browser, copy or profile can have a separate save. Private browsing and clearing browser storage can erase it. Use only fictional contacts. Anyone with this browser profile and file can see them.

Choose **Fictional data** in the header to check the last save time. **Reset fictional data** asks for confirmation before replacing this dashboard’s save with the starter data. Reloading keeps your changes. A storage warning means you should check the message before continuing. If another window changed the dashboard, reload to see its updates. An unreadable save remains untouched unless you confirm a reset.

1. **Overview** starts with the last 12 weeks at 20 uninterrupted minutes. Use the calendar for presets or custom dates. Choose Day, Week or Month to regroup the chart and the breakdown. Select any chart point to inspect its exact dates. Comparisons use an equally long preceding period when available.
2. **People** lists adults with qualifying visits in the selected range. Search for Jordan Taylor or choose Multiple devices. Open a name for dates, durations and device links. Forget device simulates a future unlink. It leaves historical counts intact. Use Undo to restore a forgotten link, including after reopening.
3. **Reports** shows distinct adults and person-days. First seen means the first qualifying observation in this sample. It cannot establish a first visit to church. Returning adults were observed before the selected range and again within it. Return rates count a later qualifying day within 7, 30, 60 or 90 days of a first observation. Each rate excludes people without a complete follow-up window by the selected end date. Try **26 weeks** to see all four rates.
4. Print a report or download aggregate CSVs. The attendance CSV includes a separate **Full range** row with distinct adults. Filter that row out before summing period rows. Adults can appear in more than one period. The return rates CSV includes eligible and pending counts. Both files exclude names and device identifiers.
5. **Scoreboard** uses Central Reporting’s Player and Coach modes with only the six fictional Campus Presence measures. Select a Saturday, or open any complete Sunday–Saturday row from Reports and choose Open Scoreboard. No observations are published.

To rebuild from the repository root with the project dependencies installed, run `node tools/central-connect/build-preview.mjs "/tmp/Central Connect Dashboard.html" --dashboard`. The Mac home package also includes the file. Keep real data in the separate, authenticated tools.

## Other previews and supervised tests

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
