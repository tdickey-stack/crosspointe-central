# Team & Permissions emulator rehearsal

Run from the repository root with Node 22, Java 21, the web and Functions dependencies installed, and the Firestore emulator cached. A checkout with commit `d4b48a6` in its local Git history provides the baseline rules.

```sh
node scripts/permissions-rehearsal/run.mjs
```

The launcher starts fresh Authentication and Firestore emulators for `demo-central-roles` on loopback ports 19129 and 18129. It uses a temporary configuration and home. The check verifies the project and both emulator addresses before creating any SDK instances. All ten accounts and every document are synthetic. The launcher discards temporary data and logs.

## What it verifies

- The baseline rules reproduce the shared Planner and Annual Planner grant. Applying the checkout’s `firestore.rules` preserves legacy profiles and separates the planners when an explicit Annual Planner grant exists. It also restricts the raw bulletin settings document to active accounts that satisfy the Print Mode email policy and have Print Mode access, including the legacy Settings fallback. The tests cover an outside account with an explicit grant, the tester exception, a lookalike domain and missing credentials.
- The two volunteers sign in and use the Promotion Planner persistence layer to load the workspace, save a versioned playbook, and create, edit, and reopen a campaign. Their Admin navigation shows Overview, Notifications, Domino Calendar and Promotion Planner.
- Six staff profiles receive Scoreboard and giving read access from their account type. The Reporting handler returns synthetic giving data and denies saving observations, creating boards, changing layouts and featuring metrics. Two existing reporting managers retain their permissions.
- The mixed profile keeps Studio, both planners, view-only Keyword Manager, Print Mode and Embeds, plus its existing proposal and inbox permissions. The test covers restricted team management, independent push and SMS permissions, Planner brief authorization and section-scoped change review.
- All ten profiles pass through the Team editor, the Functions update handler and Firestore. An administrator cannot disable their own account or remove their own Team access. The Functions page-access normalizer and user and invite serializers are exercised directly with older forms, legacy invitation grants and explicit permission changes. The same authenticated sessions test revocation, missing profiles and restoration of the original emulator documents and rules.

The check uses the checkout’s Annual Planner permission helper, Admin navigation and Functions authorization handlers. It invokes the change review handler in-process for denied decisions and allowed rejections. The audit sink in that handler is a local test capture. Hosted browser flows, invitation delivery and external notification providers require separate verification. The launcher operates only on the local demo project.

## Shared backend

Deploy the rules and both user management handlers before enabling the new editor. The list response advertises permissionsVersion 2. An older server leaves the editor in preview mode. No script here migrates live profiles. Existing profiles retain their inherited Annual Planner level until a separate choice is saved. Assign Staff or Volunteer explicitly after review.
