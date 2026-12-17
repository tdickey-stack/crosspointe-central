# Central Connect home checkpoint · December 17, 2026

Resume in the local `codex/central-connect` worktree. Start with the [fictional registration walkthrough](../tools/central-connect/REGISTRATION.md) on the Mac. For an approved physical test use the [trusted home HTTPS guide](../tools/central-connect/HTTPS.md) and the home UDM Pro only. Fictional guest testing remains separate from the operator-only read-only People self-test. Keep the church network, production reporting, real profile changes and messaging out of the pilot.

## What worked

- With the Mac on Ethernet, the iPhone on trusted Wi-Fi reached a one-use page on the wired address at TCP 43880. The iPhone also reached that page from Hogwarts **before signing in**, with a phone-only Hotspot → Internal TCP rule and the wired Mac’s single IP in the Walled Garden. The Mac recorded a TCP connection, an HTTP request and the correct one-use path. The phone displayed “Wired Mac reached.”
- Clearing just the test phone’s prior guest authorization and rejoining Hogwarts triggered the built-in Diagon Alley page automatically. Keep cellular off during the test and verify the phone’s current private Wi-Fi address and IP on both the phone and the home console before each run.
- With an active guest pass, the wired test timed out from Hogwarts even with the phone-only rule above the default policies. A regular HTTPS website loaded. Post-authorization restrictions include private address ranges. These observations do not identify the exact blocking layer or establish which pre-login exception was necessary on its own.
- Earlier attempts with the Mac on Wi-Fi also timed out from Hogwarts. The successful wired result justifies a supervised pre-login test. It does not establish that the Mac can serve a success screen after guest authorization.

## Branded portal result

The second wired test started with the phone’s guest authorization inactive. UniFi redirected Safari to the CrossPointe portal over the wired connection. The user submitted the fictional Jordan profile. Central Connect confirmed a connected guest, a sample match, a device link and both messaging opt-ins off. UniFi independently recorded a new API pass for that phone from 1:14 PM to 2:14 PM Central. A fresh external HTTPS page loaded on Hogwarts with cellular off after cleanup.

The home dashboard was local. This short run did not reach the 20-minute attendance threshold. No real profiles, communications or production Scoreboard writes were involved.

## Restored state after the Safari test

- Reopened the home console’s landing page settings and verified Diagon Alley with Show Landing Page and Encrypted URL on, External Portal Server off, the Walled Garden empty and the three original post-authorization restrictions intact.
- Removed the temporary firewall rule. The four original Hotspot → Internal policies remained. Verified both Mac listeners were closed. Left the single guest pass to expire normally.

## Automatic iPhone presentation · December 15 afternoon

**Confirmed on the physical iPhone.** With Safari closed, the operator saw “Welcome to CrossPointe” appear automatically on joining Hogwarts. This was a display-only test with disabled controls. The earlier Safari test remains the evidence for a submitted fictional form and a confirmed API grant. We have not yet combined automatic presentation with authorization.

- Sorting Hat ran Network 11.1.65. We checked the wired route and console certificate, Portkey, the Hogwarts SSID and VLAN 5. Both iPhone switches were initially off. With Auto-Join on and Auto-Login off, the stock screen did not appear. After enabling Auto-Login and cycling Wi-Fi, Diagon Alley appeared automatically. This was a useful control. It does not establish the cause of all previous failures. [Apple’s captive network guide](https://support.apple.com/en-us/102554) covers both settings.
- Two tightly scoped attempts showed blank sheets. No connection from the expected phone IP reached the test listener. The phone and UniFi sometimes reported conflicting addresses or network membership. Several different client entries were observed. We did not establish that they were all the same device, change private addressing, clear uncertain passes or infer an identity from a name.
- With explicit approval, the next checks temporarily allowed Hogwarts to the single wired Mac on TCP 43880. The Walled Garden contained only the Mac, the external portal pointed to its HTTP URL and Encrypted URL was temporarily off. We left guest isolation and private network restrictions intact. A first address-independent listener rejected three redirects. The sheet appeared blank and closed.
- On the successful join, the diagnostic listener reported three sequences of `guest-tcp`, `different-ap`, `missing-ssid` and `unverified-preview-served`. The submitted AP parameter did not match the configured Portkey MAC after normalization. No raw redirect values were recorded, so the reason for that mismatch is unknown. The public, static response required no session and could not accept input. Do not treat an HTTP response or a probe count as proof of a visit.
- The home key setup passed site lookup once but failed the phone check. Later key attempts did not complete site lookup. The cause is unresolved. The successful display test required no credentials. No new API grant, profile lookup, link, attendance, messaging or production write occurred in this test.

## Restored after the automatic test

Verified Diagon Alley, Show Landing Page and Encrypted URL on, External Portal Server off, an empty Walled Garden and the original three private ranges. The four original Hotspot → Internal policies remained, with no temporary policy. Both Mac test ports were closed. The operator can restore cellular data and preferred Wi-Fi settings. Previously active controller passes were left alone.

## HTTPS preparation · December 15 evening

Sorting Hat now has a private A record for `wifi-home.crosspointe.tv` pointing to the Mac on Ethernet. The home resolver and Mac returned the wired address. The public authoritative lookup returned no A record. We verified Portkey's hardware address and the home gateway's pinned certificate again. The public certificate uses manual DNS-01.

The [HTTPS guide](../tools/central-connect/HTTPS.md) describes the separate Mac launcher, local settings and repeatable TrueNAS TLS boundary. The pilot requires a one-use Mac code and independent verification of each new wireless guest connection and AP. Repeated iOS probes can reuse an unsubmitted form. This does not change the HTTP adapters or enable production registration.

The local suite passed 150 tests, including grant concurrency, cancellation and certificate rejection. Chrome rendered the new form at phone and desktop widths. Leave the stock page active outside an approved testing window.

## Trusted certificate · confirmed on iPhone

- Let’s Encrypt issued a certificate for the exact home hostname. It expires March 15, 2027 at 7:52 PM Central. Renewal is manual. Keep the private home DNS record pointed at the current wired address and use the [HTTPS guide](../tools/central-connect/HTTPS.md) before expiry. No public A record or port forwarding is required.
- Sorting Hat cached a negative TXT answer during the first order. We retried using public resolvers and authoritative checks. We removed the temporary challenge value after issuance. Both public authoritative servers returned no TXT at the challenge name and no A record at the portal name.
- The Mac verified the full chain with the launcher and curl. The operator opened the check page on the physical iPhone on Wizarding World and saw “CrossPointe · HTTPS ready” without a warning. We stopped the check-only server. This establishes trust on the trusted LAN. Test pre-login guest DNS, the automatic sheet, the controller grant and internet access separately.

## First automatic HTTPS attempt

- The hidden integration-key prompt and home site lookup worked. During the approved window, only Hogwarts could reach the wired pilot via the temporary IPv4 TCP 43880 policy, with just the wired IP in the Walled Garden. The external URL used the trusted HTTPS hostname. Encrypted URL was temporarily off. The automatic CrossPointe sheet appeared on the iPhone, but its form was disabled. The Mac observed an empty filtered lookup followed by an identity mismatch. The initial diagnostic did not establish which field differed.
- The phone disconnected and rejoined under a different private address with a stock two-day pass. iOS reported success. Central Connect recorded no grant or link, and Sorting Hat showed no new API pass. We restored Diagon Alley and the original network settings and stopped the two Mac listeners. The operator confirmed the current address on the phone. We compared the guest and client views, ended only that existing pass with permission, and verified its end at 8:01 PM.
- The updated launcher can wait for the controller to catch up on a new join. Each attempt checks the same redirect and socket peer. Local diagnostics distinguish incomplete client fields, mismatches and AP verification failures. Delayed grant confirmation repeats only reads. Never repeat an uncertain authorization write.

## Automatic HTTPS authorization · verified December 15 evening

**The automatic iPhone path worked end to end.** We saw the controller initially omit an address, then report already-authorized guests. The phone joined through two more private addresses with earlier two-day stock passes. We confirmed the test-device connections using the operator’s address confirmation, live client and prior pass records. We ended only the corresponding old test passes. All three earlier test passes showed end times on December 15.

- With Safari closed and cellular data off, the iPhone joined Hogwarts, the automatic HTTPS form opened and the operator submitted the fictional Jordan guest. The operator intentionally selected both optional channels. Central Connect confirmed the sample match, link, both choices and the guest grant. No real contact, subscription, message, Planning Center action or production metric was created.
- Sorting Hat independently showed one new API pass from 8:13 PM to 9:13 PM Central. After rollback the operator loaded Example Domain over Hogwarts with cellular data off. The short session did not test the 20-minute threshold. The link and observations were in memory only.
- We reloaded and verified Diagon Alley, Show Landing Page and Encrypted URL on, External Portal Server off, the Walled Garden empty, the three original private ranges and four original Hotspot → Internal policies. We stopped the Mac listeners. The operator later approved ending this pass early for the two-phone test. The approved private DNS entry and Mac certificate remain for future supervised windows.

## iPhone and Android together · December 15, 2026

**Both physical phones completed the same supervised HTTPS window.** The operator verified both CrossPointe forms appeared and submitted both. Android opened the form automatically. The operator reported a good layout and no certificate issue.

- At 8:26 PM Central we verified the earlier iPhone API grant ended after approved removal. We used [Start-HTTPS-Guests.command](../tools/central-connect/HTTPS.md) and a shared ten-minute test code. No phone IP or private Wi-Fi address was configured in the launcher or the firewall rule.
- Both devices joined Hogwarts through Portkey. Sorting Hat recorded **two distinct API passes**, each from 8:32 PM to 9:32 PM Central. The launcher independently reported two confirmed grants, one linked match and one linked new fictional profile. Jordan on iPhone had email and SMS off. Alex on Android had both on, as the operator intended. The data was local and temporary. There were no messages, real subscriptions, Planning Center changes or production reporting writes.
- We restored and reloaded Diagon Alley with Show Landing Page and Encrypted URL on, External Portal Server off, the Walled Garden empty and all three private restrictions intact. We removed the temporary TCP 43880 policy, verified all four original Hotspot → Internal policies and stopped both Mac listeners. We left the two new passes to expire. With cellular data off after rollback, the operator loaded Example Domain on both devices.
- The loopback status now includes counts for each kind of current fictional profile link. All 163 automated tests passed, including two parallel submissions with distinct profile outcomes. This test covered overlapping physical sessions. The operator submitted them separately.
- After a Wi-Fi off/on cycle, the operator confirmed both phones got back online without another sign-in. Both existing API passes were still present. This verifies rejoining within the pass lifetime. It does not verify recognition after expiry or across private address changes.

## Supervised read-only self-match · December 17, 2026

**The operator’s existing CrossPointe People profile matched through the automatic HTTPS portal on a physical phone.** The new [Start-HTTPS-Self.command](../tools/central-connect/Start-HTTPS-Self.command) is installed in the existing Mac HTTPS kit. Use Start-HTTPS-Guests.command for the separate fictional group test.

- Before the approved window we checked the Mac’s wired route and private DNS, certificate hostname and expiry, closed ports, Sorting Hat on Network 11.1.65, Portkey, Hogwarts on VLAN 5 and the original portal and firewall settings. Earlier listed passes had expired. No pass was cleared. The launcher verified the home site, People organization, active adult token owner and served TLS chain. Credentials were entered in hidden Terminal prompts.
- We allowed only Hogwarts to the single wired Mac on IPv4 TCP 43880, added the Mac alone to the Walled Garden and used the trusted HTTPS URL with Encrypted URL temporarily off. No phone IP or MAC was configured. The operator saw the CrossPointe code screen. A transient missing-session diagnostic preceded a successful unlock and submission. The one-use Mac code opened the four contact fields for one verified guest session.
- The Mac reported one confirmed pass, an existing profile match, a temporary link and a connected reading with both optional choices off. UniFi independently listed **one API pass from 10:56 to 11:56 AM Central**. After rollback the operator loaded Example Domain on Hogwarts with cellular data off. We left the pass to expire normally.
- We restored and reloaded Diagon Alley with Show Landing Page and Encrypted URL on, External Portal Server off, an empty Walled Garden and all three original post-authorization restrictions. We removed the temporary policy and verified all four original Hotspot → Internal policies after reload. We stopped the self-test after the internet check, confirmed process exit and verified both Mac listeners closed. The short run did not test the 20-minute threshold.
- Implementation milestone `9f4a529`. All 171 Central Connect and TrueNAS simulation tests passed. Packaged startup was exercised with simulated services for all three grant modes. Chromium rendered the self-test at 320, 390, 412 and 1100 pixels wide. Automated tests cover stale cookies, simultaneous submissions, code expiry, malformed contact fields, GET-only People matching, ambiguous results, changed connections, failed grants and withdrawal during lookup.

Only the Mac sees the lookup outcome. The self-test checks exact owner details and other candidates visible to the token. It cannot verify contact ownership for general guests or rule out hidden duplicates. The confirmed Wi-Fi grant is independent of match success. No profile creation, edits, subscriptions, messages, durable links, production attendance or Reporting writes occurred.

## Fictional guest registration and staff review · December 17, 2026

**Installed on the Mac and tested locally.** Double-click `Preview-Registration.command` in `~/Applications/Central Connect HTTPS`. Sign in to [staff review](http://127.0.0.1:43729/admin) using the ten-digit staff code from that Terminal window. Open the [guest preview](http://127.0.0.1:43728/) and use one of 18 fictional examples. Both listeners are loopback only. Stop with Control+C or wait for the one-hour timeout. The directory, visits, audit trail and decisions live in memory for that run only.

- Guests enter first and last name, email and US phone, confirm adult/device eligibility and agree to attendance tracking. Email and SMS choices remain optional and independent. No guest identity challenge, login or contact verification is requested. The guest receives the same completion page for every successful outcome.
- A unique adult with a matching full name and at least one matching contact links automatically. A confident match to an inactive fictional adult reactivates that profile. Saved names, nicknames and secondary contacts count. Ambiguous matches, shared contacts, conflicting names, possible typos, inferred nicknames and child profiles require staff review. A clean lookup with no plausible candidate creates a fictional profile. Overlapping unresolved submissions and pending contact changes guard against duplicates. A simulated directory outage queues registrations for retry in submission order.
- Staff can compare ranked suggestions, search other profiles, link, create, dismiss or return a link to review. Every missing or different contact on an existing profile needs an independent approval. Approval adds only the reviewed value and preserves existing contacts. Staff see a warning if another profile already lists that contact. The guest lookup is an inference and does not establish identity.
- A provisional registration keeps the device and time while staff decide. Twenty seconds represent twenty minutes in the Mac preview. The staff totals distinguish unresolved qualifying registrations from unique qualifying profiles. Resolving a visit keeps its original start time. Multiple qualifying phones linked to one profile count once.
- All 196 Central Connect and TrueNAS tests passed. Packaged Chromium checks exercised guest and staff workflows at phone, tablet and desktop sizes, including the shared-family warning, approvals, correction of a link, simulated outages and attendance. Mock controller tests covered concurrent phones, an unconfirmed grant, 20 real-time minute intervals and withdrawal. No new home network window, Planning Center access, messages or live deployment were used for this milestone.

## Registration review follow-up · December 17 afternoon

Riley Stone now has a unique fictional address. Blair Davis is the explicit email-only collision with Jordan. Casey Lee demonstrates automatic reactivation after successful registration. A repeat registration matches the same active profile. Devon Price demonstrates a name-only match and the separate **Reactivate and link** staff confirmation. Both contact changes wait for their own decisions. Child records cannot be reactivated. A page request or Wi-Fi sighting alone has no effect. Returning a visit to review clears its attribution and leaves the directory status intact.

All 202 tests passed. The installed Mac preview passed a Chromium walkthrough of these scenarios at desktop and phone widths. No live PCO profile changes, Wi-Fi grants or deployments were made. See [church test preparation](central-connect-pilot.md#preparing-a-church-test--december-17-2026) before planning a campus window. The HTTPS launcher is home-specific.

## Saved returning-phone simulation · December 17, 2026

**Installed locally on the Mac.** Run [Preview-Returns.command](../tools/central-connect/Preview-Returns.command) in the existing Central Connect HTTPS kit. Follow the [saved walkthrough](../tools/central-connect/REGISTRATION.md#saved-returning-phone-walkthrough). The temporary registration preview still clears on exit. Only one launcher can occupy the two loopback ports at a time.

- This additional mode accepts the 18 fixed fictional registrations only. A server-generated browser cookie represents a phone. A private local SQLite database stores its digest, simulated pass and visit state, registration choices, directory edits and review activity. The staff code changes every launch. Neither browser sessions nor raw phone tokens are written to the database. Use **Reset saved preview** when finished.
- Sign-in starts a 60-second simulated pass. Disconnect and reconnect within the pass, end it early, or stop and restart the process. The same browser can reconnect without filling out the form. A new private address requires registration. The guest page automatically reflects staff disconnect, expiry and forgotten-phone actions without exposing match or contact decisions.
- The threshold is configurable from 10 to 45 simulated minutes, initially 20. Count each linked profile once per Chicago day across qualifying phones. Each device must qualify independently. A disconnect, restart or gap of more than five real seconds ends the stretch. The saved preview retains the longest uninterrupted stretch per device and day. No time is credited while stopped.
- All 212 tests passed. The packaged browser walkthrough used a separate test database and persistent test browser profile. It covered restarts, a fresh staff sign-in, a retained phone approval, a changed threshold, reconnection after pass expiry, private-address rotation, forgetting and reset. No home or church configuration, controller passes, real People records or deployed services changed.

## Persistent Hogwarts recognition · December 17, 2026

**Built and tested locally with a simulated controller.** The Mac kit now includes [Start-HTTPS-Returns.command](../tools/central-connect/Start-HTTPS-Returns.command). Follow the [returning guest walkthrough](../tools/central-connect/REGISTRATION.md#returning-guests-on-hogwarts). This separate HTTPS mode can grant real home Wi-Fi access and accepts only the 18 fictional profiles. The browser simulator and earlier temporary tests do not populate its database.

- The first accepted registration saves a device link only after controller confirmation. The key is scoped to the home site, Hogwarts and Portkey. A fresh IP, portal cookie or admission does not invalidate the link. A different private Wi-Fi address requires fresh registration. A recognized phone can use the welcome-back form without re-entering contact data. It still needs independent UniFi verification, the temporary Mac test code and agreement. Staff decisions and both optional preferences persist.
- A saved, encrypted client reference supports targeted read-only checks during the estimated remaining pass. If the controller cannot verify the device after restart, attendance stays unconfirmed. No offline time is credited. Confirmed visits qualify after 20 uninterrupted real minutes by default. Each Chicago day counts distinct qualifying profiles. Staff can adjust the minimum, forget a phone or reset the test. No control ends a real pass.
- All 226 automated tests passed. Mocked controller checks included active and expired passes, recovery after restart, stale forms, IP reuse, address rotation, staff reset during authorization, uncertain grants, a failed database write, and two phones for one person. A Chromium walkthrough covered the guest and staff views at phone, tablet and desktop widths with a temporary database. No network settings, real guest authorizations, People records, messages, live reporting or deployments changed.

## Next home step

Obtain fresh approval for a physical Hogwarts test with `Start-HTTPS-Returns.command`. Recheck active passes, Ethernet, DNS, certificate, controller, portal, guest subnet and network policies. Preserve private addressing. Never clear a pass without separate approval. Start with a new fictional registration and verify one pass. Restore the original settings immediately after sign-in. Leave the launcher running for the attendance check, then test disconnect and return on the same pass. Stop both listeners. After natural expiry, use a second approved window to test the short return form and verify rollback again.

The new registration and recognition mode has not yet run on a physical phone. Physical 20-minute qualification, rejoining during an active pass, recognition after expiry and private address rotation remain unverified in this mode. Keep real People access, production reporting, church network changes and deployment out of the home test.
