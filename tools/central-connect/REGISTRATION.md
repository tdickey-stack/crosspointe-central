# Central Connect · Guest registration preview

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
| Sam Brooks · Missing phone | Already linked. Approve or decline the phone in Contact updates. |
| Jordan Taylor · Different email | The original address stays. Only explicit approval adds the new one as another address. |
| Liz Miller · Recorded nickname | Matches Elizabeth with her saved nickname. |
| John Smith · Shared family email | Compare both records. Staff must decide. Linking alone never approves new contact information. |
| Jordan Taylor · Name only | Wait 20 seconds. Link to an existing person, create a distinct fictional adult, or dismiss an invalid submission. |
| Casey Lee or Morgan Reed | Existing inactive or child profiles cannot be automatically or manually linked. |
| Simulate outage in staff review | Submit two Alex registrations in a fresh run. Both remain pending. Resume the directory to retry in order. |

The preview treats each submission as a separate phone connected continuously for 20 simulated minutes, one second per minute. A qualifying phone with no profile counts under unresolved attendance. Resolving it moves its visit to the linked profile and recomputes the number of distinct qualifying profiles. Repeat phones for one profile cannot inflate that number. Dismissed submissions do not count. These are local test totals for the current run.

Use **Return to review** to correct an automatic or manual link. This removes the attribution and pending contact suggestions. Staff can now relink or dismiss the visit. Previously approved directory edits and fictional profiles remain intact.

## Decision rules

- Require an unambiguous active adult with matching full name and at least one matching contact. Compare recorded given names, nicknames and secondary contact values too. A missing or different contact always requires staff approval. Approval appends that specific value and preserves existing contact details.
- Shared identifiers, split matches, name alone, contacts alone, inferred nicknames, close spelling, inactive records and children need review. A staff link can generate separate contact suggestions. Both communication preferences stay independent and cause no subscriptions or messages.
- Only a successful lookup without plausible candidates or overlapping unresolved details can create a fictional person automatically. This includes checking proposed contacts still awaiting staff approval. Manual creation rechecks the current directory. Conflicts with an existing matching name and contact block duplicate creation. Staff see a warning if a suggested contact is already listed on another profile.
- This preview does not verify ownership of an email, phone or device. A matching record is an inference. It is not proof of identity or personal attendance. Do not use it for production decisions.

## Separate supervised HTTPS test

**Start-HTTPS-Registration.command** is for a separately approved Hogwarts window only. It can authorize real guest Wi-Fi, while the People directory remains fictional. Follow the [HTTPS guide](HTTPS.md) for the wired Mac, DNS, certificate, controller and AP checks, existing passes, guest-wide scope, original settings and rollback. Never clear a pass without separate approval. Use only the hidden home UniFi key prompt. No PCO credentials are used.

The six-digit Mac code on the phone is the temporary shared home network safeguard, valid for ten minutes. Each independently verified guest may receive a 60-minute pass. Keep the separate ten-digit staff code on the Mac. [Registration review](http://127.0.0.1:43729/admin) replaces the original port 43727 dashboard in this mode. Each accepted registration requires a confirmed controller grant. Real-time observations use the existing once-a-minute connection checks, including for unresolved guests. Missing readings break continuity. This mode has no accelerated clock. Verify the grant independently in UniFi. Restore the original portal, Walled Garden, restrictions and firewall, then stop both Mac listeners (43880 and 43729). Timers cannot undo router settings or revoke passes.

The original fictional group and one-phone HTTPS launchers and the read-only self-test remain separate. The new preview has no switch to create or edit real PCO records.
