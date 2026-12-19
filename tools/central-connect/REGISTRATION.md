# Central Connect · Guest registration preview

## In the offline dashboard

Open **Central Connect Dashboard.html** from the Mac’s Central Connect HTTPS folder. Select **Registrations**. The fictional Planning Center directory, review queue, People, attendance reports and Scoreboard share one [browser-local save](README.md#offline-attendance-dashboard). This is a staff demonstration. Use only invented names, reserved example addresses and fictional US 555-01xx numbers. Keep this dashboard off the guest network.

Reopen the same file in the same regular browser profile to continue. The queue, decisions, optional preferences, attendance, threshold, directory pause and activity survive closing the browser. Each confirmed submission saves immediately, even before **Done**. The dashboard starts on Overview. Select **Fictional data → Reset fictional data** and confirm only when you want a fresh walkthrough. The original session-only dashboard cannot transfer unsaved entries.

1. Start in **Needs review**. Select John Smith, compare the two profiles sharing a family email, and link John after checking the differences. That visit now counts. His new phone stays in **Contact updates** until you explicitly approve or decline it. An approval keeps all original contact details. **Return to review** removes the visit’s attribution while retaining approved edits.
2. Try **Devon Price** for manual reactivation. **Morgan Reed** demonstrates the child-record restriction. **Blair Davis** shares Jordan’s address and needs a decision. **Riley Stone** has a separate email. Search the fictional directory to compare another record. A strong existing match prevents duplicate creation.
3. Choose **Register guest**. Try **Emery Walsh · New guest** or **Casey Lee · Inactive profile**. Confirm the adult and device statement and the attendance agreement. The two communication choices start unchecked and never send anything. The completion message stays the same for every matching outcome. **Done** returns to the latest submission. Alex Rivera already appears in the dashboard history and is a returning guest here.
4. Each submission simulates a different phone and a completed visit on the last day selected in Overview. Set its duration in the form. The review queue spans all dates. Qualifying, unresolved registrations stay separate from confirmed attendance. Once linked, the visit follows the common minimum and counts once per adult per day across phones. **View attendance** opens the profile across the full sample. **Stop visit counting** removes the submitted device and visit while preserving prior attendance from other devices.
5. Check **Activity** for staff decisions. **Simulate outage** pauses directory checks while the guest form stays available. **Resume directory** retries submissions in order. The dashboard and the Mac launchers below share the same fictional matching rules and maintain separate data.

## Separate Mac launchers

Choose one Mac launcher at a time. **Preview-Returns.command** saves fictional data across restarts and simulates a returning phone. **Preview-Registration.command** clears everything on exit and allows custom fictional input. Neither uses a controller, a live directory or any messaging service. The separate HTTPS test at the end of this guide requires approval.

## Saved returning-phone walkthrough

1. Double-click **Preview-Returns.command**. Sign in to [staff review](http://127.0.0.1:43729/admin) with the ten-digit code in that Terminal window. Open the [guest preview](http://127.0.0.1:43728/) in the same browser. Each browser profile represents a different phone.
2. Select **Sam Brooks · Missing phone** and agree to connect. Saved mode accepts only the 18 built-in examples. The staff dashboard shows Sam in **Contact updates**. Approve or decline the proposed number. Check **All registrations** for the visit and phone status. The staff page refreshes every five seconds.
3. Wait 20 seconds for one qualified profile. One real second represents one simulated minute. Try **Disconnect phone** in staff review. Within a few seconds the guest page offers **Reconnect**. A reconnect during the same pass keeps the original expiry. Two separate ten-minute connections never add up to a qualifying twenty-minute visit.
4. Choose **Expire pass**, or let the 60-second simulation run out. On the guest page choose **Reconnect**. The phone gets a fresh simulated pass on the same registration. Connections and reconnects increase, while one person still counts once for that Chicago day.
5. Stop with Control+C, relaunch **Preview-Returns.command** and open the same guest URL in the same browser. Use the new staff code to sign in again. The phone, fictional contact decisions, attendance minimum, pending reviews and directory state survive. Reconnecting is explicit. Time while the app is off never counts. Leaving the guest tab alone or closing it simulates a phone still connected until the pass expires.
6. Use **Use a new private address** to retire the current simulated identifier. The next registration starts from a blank form. Choose the same profile and let it qualify. The old and new devices can each have a visit, but the confirmed total for that profile remains one. To simulate two concurrent devices, use a second browser profile.

**Attendance minimum** recalculates saved visits at 10, 20, 30 or 45 minutes. The app retains the longest uninterrupted stretch per phone per Chicago day. Midnight starts a new day. A gap of more than five real seconds between simulator observations stops the current stretch at its last known reading. **Confirmed attendance** counts distinct linked profiles today. **Unresolved attendance** counts qualifying registrations awaiting a profile. Moving a registration to review removes its attribution until staff resolve it.

**Forget phone** removes recognition while retaining earlier visit history. **Stop visit counting** on the guest page removes the current registration, link and its visits. Directory edits and activity history remain until **Reset saved preview** restores the fictional directory, clears the saved preview and resets the minimum to 20. The launcher stops after one hour, or immediately with Control+C. Reset when finished. At most 250 registrations are accepted between resets.

The saved preview uses a private local SQLite file at `~/Library/Application Support/CrossPointe Central Connect/fictional-returns/returns.sqlite`. Only a digest of a random browser token is stored there. The browser cookie lasts up to 30 days. Clearing it requires a new registration and leaves earlier records on the Mac until reset. The cookie only models a phone in this preview. No real Wi-Fi identifiers are collected. This exercise cannot establish recognition by UniFi after a real pass expires or a private address changes.

## Temporary registration walkthrough

Use **Preview-Registration.command** on the Mac with Node.js 24 or newer. No Planning Center account, guest verification, network changes or live integration keys are needed. All profiles, contacts and visits are fictional. Both pages run on this Mac. Keep Terminal open.

1. Open [Registration review](http://127.0.0.1:43729/admin). Enter the ten-digit staff code printed in Terminal. This code is only for staff and expires with the process. A sign-in lasts 30 minutes. A new sign-in replaces the previous one.
2. Choose **Open fictional guest preview** or visit [Guest Wi-Fi](http://127.0.0.1:43728/). The example picker fills the four fields. Use only invented names, addresses at example.com, example.org or example.net and fictional US numbers ending in 555-0100 through 555-0199. Real contact details do not belong in this preview.
3. Confirm the adult/device statement and review the required attendance agreement. Leave both optional choices off or try them independently. Select **Agree and connect**. No guest code, login, email or text is required. The guest sees the same completion screen for every valid outcome. **Try another guest** keeps prior visits and starts a different simulated phone. **Stop visit counting** removes that registration and its local visit, leaving the fictional directory intact.
4. The review screen refreshes every five seconds. Use **All registrations** for automatic matches and new profiles, **Needs review** for ambiguous and pending registrations, **Contact updates** for proposed contact changes and **Activity** for the decision history. Compare ranked candidates or search other records. Confirm each staff decision. If the preview changes while you decide, refresh and review again.
5. Stop with Control+C. The process ends automatically after one hour. Restart to clear all sample changes and begin again. No contacts, IDs, links, preferences or visits are written to disk by the app. Nothing is sent to Planning Center, messaging services, Central Reporting or the church network.

## Suggested walkthrough

Start with a fresh run. Earlier staff decisions can affect later matches.

| Choose this example | What to check on the Mac |
| --- | --- |
| Jordan Taylor · Full match | Matched to the existing adult. No contact change. |
| Alex Rivera · New guest | One fictional profile is created. Submit again for a match on a second phone. |
| Riley Stone · Own email | A separate fictional profile is created with riley.stone@example.com. |
| Blair Davis · Shares Jordan’s email | Email alone suggests Jordan for staff review. It never links Blair automatically. |
| Sam Brooks · Missing phone | Already linked. Approve or decline the phone in Contact updates. |
| Jordan Taylor · Different email | The original address stays. Only explicit approval adds the new one as another address. |
| Liz Miller · Recorded nickname | Matches Elizabeth with her saved nickname. |
| John Smith · Shared family email | Compare both records. Staff must decide. Linking alone never approves new contact information. |
| Jordan Taylor · Name only | Wait 20 seconds. Link to an existing person, create a distinct fictional adult, or dismiss an invalid submission. |
| Casey Lee · Inactive profile | Look in All registrations for the Reactivated badge. Submit again and the same profile is already active. |
| Devon Price · Inactive, name only | Review both records and confirm **Reactivate and link** if they belong together. Email and phone stay in Contact updates until decided separately. |
| Morgan Reed · Child profile | Staff cannot link or reactivate a child record. |
| Simulate outage in staff review | Submit two Alex registrations in a fresh run. Both remain pending. Resume the directory to retry in order. |

The preview treats each submission as a separate phone connected continuously for 20 simulated minutes, one second per minute. A qualifying phone with no profile counts under unresolved attendance. Resolving it moves its visit to the linked profile and recomputes the number of distinct qualifying profiles. Repeat phones for one profile cannot inflate that number. Dismissed submissions do not count. These are local test totals for the current run.

Use **Return to review** to correct an automatic or manual link. This removes the attribution and pending contact suggestions. Staff can now relink or dismiss the visit. Previously approved directory edits, reactivations and fictional profiles remain intact.

## Decision rules

- Automatically link an unambiguous adult with matching full name and at least one matching contact. Compare recorded given names, nicknames and secondary contact values too. A missing or different contact always requires staff approval. Approval appends that specific value and preserves existing contact details.
- A successful registration meeting that same standard automatically reactivates an inactive fictional adult before linking the visit. Opening the form, detecting a device or matching just one field cannot reactivate anyone. Staff must explicitly confirm **Reactivate and link** for an ambiguous inactive adult. Activity records each reactivation. Child profiles stay ineligible.
- Shared identifiers, split matches, name alone, contacts alone, inferred nicknames, close spelling and children need review. A staff link can generate separate contact suggestions. Both communication preferences stay independent and cause no subscriptions or messages.
- Only a successful lookup without plausible candidates or overlapping unresolved details can create a fictional person automatically. This includes checking proposed contacts still awaiting staff approval. Manual creation rechecks the current directory. Conflicts with an existing matching name and contact block duplicate creation. Staff see a warning if a suggested contact is already listed on another profile.
- This preview does not verify ownership of an email, phone or device. A matching record is an inference. It is not proof of identity or personal attendance. Do not use it for production decisions.

## Separate supervised HTTPS test

**Start-HTTPS-Registration.command** is for a separately approved Hogwarts window only. It can authorize real guest Wi-Fi, while the People directory remains fictional. Follow the [HTTPS guide](HTTPS.md) for the wired Mac, DNS, certificate, controller and AP checks, existing passes, guest-wide scope, original settings and rollback. Never clear a pass without separate approval. Use only the hidden home UniFi key prompt. No PCO credentials are used.

The six-digit Mac code on the phone is the temporary shared home network safeguard, valid for ten minutes. Each independently verified guest may receive a 60-minute pass. Keep the separate ten-digit staff code on the Mac. [Registration review](http://127.0.0.1:43729/admin) replaces the original port 43727 dashboard in this mode. Each accepted registration requires a confirmed controller grant. Real-time observations use the existing once-a-minute connection checks, including for unresolved guests. Missing readings break continuity. This mode has no accelerated clock. Verify the grant independently in UniFi. Restore the original portal, Walled Garden, restrictions and firewall, then stop both Mac listeners (43880 and 43729). Timers cannot undo router settings or revoke passes.

The original fictional group and one-phone HTTPS launchers and the read-only self-test remain separate. The new preview has no switch to create or edit real PCO records.

## Accelerated iPhone check

**Start-HTTPS-Accelerated.command** runs the [supervised Hogwarts procedure](#returning-guests-on-hogwarts) below with one real five-minute pass per launch. Use a fresh launch and code for the return. Confirm actual expiry in Sorting Hat before rejoining. Keep credentials in the hidden Mac prompt and use only the built-in fictional samples. This launcher keeps the Mac awake while running.

The accelerated clock uses real UniFi readings every six seconds. Twenty uninterrupted test minutes take about two minutes on the clock. A gap over ten seconds breaks the streak. Portal codes, controller pass limits, staff sessions and grant retry protection stay on real time. This checks the qualification logic. A separate full-length run is needed to establish 20 minutes of physical presence.

The private database and key are in the separate `accelerated-hogwarts` folder beside `fictional-hogwarts`. The same deletion and privacy controls apply. Accelerated and regular visits cannot mix. Restore the original network settings, stop the launcher and check both ports after the test.

## Returning guests on Hogwarts

**Start-HTTPS-Returns.command** runs the supervised home pilot with real 60-minute passes and a private fictional directory. Use Node.js 24 or newer. The previous one-hour tests and the local browser preview cannot pre-enroll a phone in this pilot. The first visit needs a fictional registration.

1. Get approval for the testing window and the participating phones. Follow the [HTTPS guide](HTTPS.md) for the wired Mac, DNS, trusted certificate, controller, original policies and guest isolation. Confirm Hogwarts is the only guest network on the guest subnet through Portkey. UniFi can omit the SSID. Check active passes before touching the portal. Let a pass expire naturally unless the operator separately approves ending that specific pass. Leave private addressing enabled.
2. Start **Start-HTTPS-Returns.command** and enter the home integration key only at the hidden Mac prompt. After HTTPS verification, use the ten-digit staff code at [Registration review](http://127.0.0.1:43729/admin). Apply the approved temporary TCP 43880 exception, Walled Garden entry and HTTPS portal as described in the guide. The six-digit Mac code for phones lasts ten minutes. Five incorrect attempts close sign-in for this run.
3. With cellular off, join Hogwarts. Check for the trusted CrossPointe screen. Choose **Sam Brooks · Missing phone**, enter the Mac test code, confirm the adult and device statement, review the notice and choose **Agree and connect**. Only the 18 built-in samples can be submitted. Check for one API grant in UniFi and one registration in **All registrations**. Verify the proposed phone number stays in **Contact updates** until a staff decision. A captive sheet can close automatically.
4. Restore and verify Diagon Alley, Encrypted URL, the original Walled Garden, isolation, restrictions and firewall immediately after sign-in. Check a fresh internet page with cellular off. The Mac can keep checking the controller after rollback. To test attendance, leave the launcher running and wait for at least 20 uninterrupted minutes of confirmed readings before cycling Wi-Fi. Check **Current confirmed time**, **Longest confirmed visit today** and **Confirmed attendance**. The first qualifying observation can be a minute after the threshold.
5. **During a pass**, disconnect long enough to see **Away**, then rejoin. Expect the same registration, a fresh timer and no additional grant. The phone may go straight online. A supervised restart can also resume checks of an unexpired pass using read-only requests. Time while stopped never counts. If UniFi cannot resolve the saved client reference or its private address no longer matches, the dashboard stays unconfirmed. A restart alone never counts as a reconnect.
6. Stop with Control+C, verify both listeners closed and restore the phone’s usual settings. The launcher stops after one hour. Once the pass expires, repeat steps 1 and 2 in a **new approved window**. Join with the same private address and look for **Welcome back**. Enter the new Mac code, confirm the statement and choose **Agree and reconnect**. Expect one new API pass on the same registration with the original choices and staff decisions. The guest sees no profile details or contact form. Verify rollback again. If the private address changed, expect the first-visit form. A new device can match the same fictional person through registration.

Each device must qualify independently. Missing or invalid readings, a gap over 90 seconds, disconnects, changed associations and restarts break continuity. Only the longest uninterrupted stretch per phone per Chicago day counts. Staff can adjust the minimum to 10, 20, 30 or 45 minutes. A qualifying profile counts once that day across phones. Pass time is estimated from the request. Check UniFi for the authoritative result. After an uncertain write, inspect UniFi before retrying. A one-hour hold prevents another attempt for that device even across a restart or reset.

### Local storage and removal

The Mac keeps an owner-only SQLite database and a separate private key under `~/Library/Application Support/CrossPointe Central Connect/home-https/fictional-hogwarts/`. Keep both files private and together. A key or scope mismatch stops startup. The device code is a keyed digest of the verified private Wi-Fi address scoped to this site, Hogwarts and Portkey. The app does not save raw MAC or IP addresses, portal cookies or credentials in this database. It encrypts the controller client ID for active-pass checks and drops that reference on expiry at the next poll or startup. Each resumed check must resolve the device code and confirm a connected wireless guest, guest subnet, authorization and AP. The launcher never searches an unfiltered client list.

**Forget phone** stops monitoring and removes recognition while leaving the registration and past visits. **Stop visit counting**, when the guest page remains reachable, removes that registration and its visits. **Reset home test** clears the saved directory changes, links, attendance and staff history and restores the 20-minute minimum. Any outstanding failed-grant hold lasts only to its original deadline. None of these controls revokes a Wi-Fi pass. Reset after testing. UniFi retains its own logs. Device recognition cannot establish who is carrying a phone.
