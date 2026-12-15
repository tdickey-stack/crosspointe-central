# Central Connect home checkpoint · December 15, 2026

Resume in the local `codex/central-connect` worktree. See [the home pilot guide](../tools/central-connect/HOTSPOT.md). Keep these checks on the home UDM Pro with fictional guests. Leave the church network, Planning Center and production reporting out of the test.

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

## Next home step

Use [the display and grant guides](../tools/central-connect/HOTSPOT.md) separately. Reverify the guest subnet, wired route, AP and phone before any new window. Keep real guest data off HTTP. Prepare a trusted HTTPS endpoint on the Mac that can be reproduced on TrueNAS. Verify certificate trust and pre-login reachability on the iPhone. Separately resolve the hidden-key startup failure and check what the local UniFi API can independently confirm about the current guest, site, VLAN and AP. Investigate the missing SSID and AP mismatch before enabling a grant from an automatic join. Keep the existing grant checks in place. Never assume the preview or an untrusted redirect authorizes a device.
