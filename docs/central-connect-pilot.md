# Central Connect · CrossPointe campus presence

## Preparing a church test · December 17, 2026

**Current scope** is the [local fictional preview](../tools/central-connect/REGISTRATION.md) and home testing with approval. The [home checkpoint](central-connect-home-checkpoint.md) separates physical results from simulated ones. The plan below is a proposal for a future campus window. No change to the normal guest experience is authorized by this document.

The [home launcher](../tools/central-connect/run-home-https.mjs) checks a wired home address, gateway and private DNS. The [HTTPS flow](../tools/central-connect/home-https.mjs) and [portal](../tools/central-connect/portal.mjs) require the home origin. The [guest verifier](../tools/central-connect/https-guest.mjs) checks a home subnet, Hogwarts when supplied and one configured AP. It does not establish the church guest network identity. The [Gringotts admin app](../tools/central-connect/truenas/GRINGOTTS.md) is a separate simulation with no guest authorization or registration service.

### Before a campus window

1. With permission, inspect the church console settings without changing them. Confirm the site, installed Network version, guest SSID and network mapping, AP groups, portal scope, DNS and isolation policies. Check whether a temporary test SSID and its landing page can be limited to one AP and a separate test network without changing the existing guest portal. If portal settings are shared and changes would affect regular guests, stop at read-only review.
2. Check the installed controller's API documentation for a reliable way to confirm the intended network from controller data. Plan separate credentials with only the required access. Keep credentials, addresses, controller identifiers and device data out of the repository. No guest list or device lookup is needed for the settings review.
3. Test a separate campus configuration offline with fictional controller responses. Require a verified site, test network, permitted AP, current wireless guest connection and matching peer. Reject incomplete or conflicting results, another SSID on the same AP, changed connections and repeated grants. Retain the existing home checks. Validate the new registration flow on a physical phone at home, including the 20-minute threshold.
4. Prepare a wired test host and a trusted campus HTTPS name. Document exactly what needs pre-login access and how to restore the previous settings. Keep administration and Gringotts off the guest-facing listener. Agree on the operator, time, test device, pass duration and rollback before any network change.

### Proposed first supervised campus window

Use one consenting adult, one phone with private addressing enabled, one isolated test SSID, one AP and fictional details only. Keep normal guest Wi-Fi unchanged. First verify the expected HTTPS page with submissions disabled. Confirm no certificate warning and no change to the ordinary guest experience. If a grant is explicitly approved, verify exactly one authorization for the test connection, internet with cellular off and the correct local registration. No real People access, subscriptions or attendance publishing. Do not remove existing passes without separate approval.

Stop if any other user is affected, scope is unclear or the grant cannot be confirmed. Restore the saved settings, remove temporary access and stop test listeners. Verify the normal guest portal and record only the outcomes. Schedule roaming between APs and return after pass expiry as separate tests.

## Decision to test

Can the existing guest network recognize an enrolled adult's phone on a return visit without another sign-in, with the phone's normal privacy settings? Test this before building a captive portal. A portal adds an enrollment step and can affect everyone who needs internet access. It cannot establish how long an enrolled phone stayed or whether the same person carried it back.

The original one-week offline pilot contains a calculation, sample dashboard and proposed Reporting observations. It has no network collector, authentication, storage, PCO lookup or publishing path. The separate [52-week fictional dashboard](../tools/central-connect/README.md#offline-attendance-dashboard) saves registrations, review decisions and attendance locally in the browser. Both exercises use fictional adults and run locally. Nothing in this directory is served by Firebase Hosting.

Run from the checkout with the project's dependencies installed. Open the resulting HTML file directly.

```sh
node --test tools/central-connect/*.test.mjs
node tools/central-connect/build-preview.mjs /tmp/central-connect.html
```

Change the duration, simulate a missing reading and expand the Reporting section. The counts in this exercise have no relationship to actual CrossPointe attendance.

## First on-campus trial

1. Keep the existing password and guest experience. Use the UDM Pro running UniFi Network 11.1.65 and only the dedicated guest network among the six campus networks. In Network → Integrations, confirm the local API's site, connected-client fields, guest network identifier and available permissions. Check that a known test phone can be positively scoped to that guest network. A client type of Wi-Fi alone is insufficient. Stop if the network cannot be distinguished or only broad admin access is available. Keep API credentials local and out of chat.
2. Use an isolated custom app on TrueNAS 25.10.3 with limited local read access. No public management endpoints, host storage mounts or inbound internet access are needed for the trial. Avoid giving the guest network access to TrueNAS. Use test participants who volunteer and understand the purpose. Start with opaque study IDs, no PCO writes. Enroll each adult's chosen phone in person using the private address shown for this network. Confirm possession and allow immediate withdrawal. Do not change device privacy settings.
3. Query only explicitly enrolled phones on the dedicated network at five-minute intervals. Verify that the controller drops a disconnected phone promptly. Test sleep, a quick parking lot visit, roaming between two of the eight APs, reconnecting with active authorization, a later weekday return, two phones per participant, expired consent, a changed private address and controller downtime. Avoid storing names, browsing traffic, IP addresses, AP history and room assignments.
4. Compare qualifying days to a separate participant-kept arrival/departure log for two Sundays and at least two weekdays. Record matched visits, missed returns, spurious visits, unknown periods and registration prompts. Compare 10, 20, 30 and 45 minutes. A sampled connection can outlast the person or vanish when a phone sleeps. Check both iOS and Android. Pause if any opted-out or wrong-network device qualifies. Delete trial mappings and test logs at the end of the exercise.
5. If repeat recognition fails, offer a voluntary check-in via QR or short link. A changed address requires fresh enrollment. Do not infer identity from device names, location patterns or household membership.

[UniFi's local API guide](https://help.ui.com/hc/en-us/articles/30076656117655-Getting-Started-with-the-Official-UniFi-API) describes the console-specific documentation. [Connected clients](https://developer.ui.com/network/v10.6.102/getconnectedclientoverviewpage) illustrates filtering, subject to the installed version. [TrueNAS custom apps](https://www.truenas.com/docs/scale/25.10/scaleuireference/apps/) support Docker images. Check private address behavior on [Apple](https://support.apple.com/en-us/102509) and [Android](https://source.android.com/docs/core/connect/wifi-mac-randomization-behavior) devices.

## Local calculation contract

- The adapter must confirm controller health, the intended site and the guest network before supplying a successful snapshot. Use a UTC epoch millisecond slot aligned to five minutes. Mark a slot incomplete on a timeout, ambiguous scope, stale result, missing page or inability to verify an enrollment. Never fill gaps using the next poll. A successful empty snapshot establishes zero observed devices.
- Supply a fresh random device token for each enrollment and a participant token shared by that person's enrolled devices. Require verified adult status and explicit opt-in, with effective time inclusive and expiry exclusive. On withdrawal stop collection, invalidate the mapping and clear pending identifiable data. Do not log the mapping or include it in Central. The model assumes a trusted adapter has verified these facts.
- Start at 20 minutes. Five consecutive sightings of one phone span 20 minutes. A short visit between polls may be missed. Do not stitch fragments from different devices together. Multiple qualifying phones or sessions count once per participant per local day. A new day resets the timer. Chicago daylight saving changes are covered by tests.
- Store only short-lived pilot state locally. Replay duplicate slots once. A conflicting slot or missing sample makes its day's count unknown. The pilot withholds the weekly report if even one slot is unknown. This deliberately strict test exposes poor coverage. Decide how to handle coverage in production using pilot results. An outage is never a zero.

## Central and PCO integration after the trial

Offer a voluntary adult enrollment with a clear explanation of repeat visit recognition, retention, withdrawal and a Wi-Fi-only option. Keep contact preferences separate. The current registration design uses no guest verification code. A match is an inference. Resolve a unique adult match or route ambiguous registrations to staff. Keep additions to existing contact details under separate manual review. A network connection by itself must never create or reactivate a profile. The [fictional decision rules](../tools/central-connect/REGISTRATION.md#decision-rules) run locally. Live People changes remain disabled. Keep the PCO mapping separate from the network-side token. Require re-enrollment on shared, sold or replaced devices.

If a portal is useful, pilot it on a separate test SSID first. UniFi's [guest event guide](https://help.ui.com/hc/en-us/articles/45781255653143-Automate-Hotspot-Guest-Management) lists Network 11.1.59 or newer plus a configured Hotspot. A signed portal sign-in can establish enrollment context. It does not certify a return visit or departure. Confirm callback semantics, consent, retry safety and a Wi-Fi fallback during service outages before changing the production SSID.

Send only approved aggregates over an authenticated outbound connection. For a closed Chicago Sunday–Saturday week, key each count by measure and closing Saturday. Include the threshold in the source. Preserve staff corrections on retry. The six proposed weekly measures are defined in `tools/central-connect/reporting.mjs`. Register them separately on a restricted Campus Presence board only after review. Review access and small-group disclosure risk before any publication. Keep them out of Total Sunday, children's counts, student counts and volunteer ratios.

A first Wi-Fi observation may belong to a longtime attender. Label it accordingly. For Plan A Visit, a later, separately consented matching step could compare opaque enrolled-person tokens against a dated list of verified planners inside a restricted process. Count each participating planner once within the agreed window and report match coverage separately. A missing Wi-Fi match means unknown. The weekly aggregates cannot recover individual identity or prove who attended a service. Use direct attendance evidence for confirmed visits.

## Home test before any campus trial

Follow the [one-phone home test](../tools/central-connect/README.md). Run simulation first. The separate local home server can also make a single-device filtered read against a configured home UDM Pro. It uses its own temporary metrics. Neither a phone match nor a changed IP substitutes for guest network verification in a later campus deployment.

Both the home session and the weekly offline preview render Central's existing Scoreboard component. Player and Coach receive aggregate observations directly. Neither test bundles the authenticated staff client. Production needs an independently provisioned campus sender, server-side authentication and authorization, validation of allowed metrics and dates, idempotent writes and preservation of staff corrections. Never give a home build the campus credentials.
