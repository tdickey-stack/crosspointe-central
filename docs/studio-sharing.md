# Studio sharing permissions

Studio checks the current account and project access on each protected image
request, including for projects opened from a direct share link. The first
production rollout completed on December 22, 2026 UTC. No backfill was needed.

| Current access | Open project and request its images | Edit project or change images |
| --- | --- | --- |
| Active owner, direct member or folder member with editing permission | Yes | Yes |
| Same relationship with Studio set to View | Yes | No |
| Inactive account, missing account or Studio set to None | No | No |
| Active Studio user without a project relationship | No | No |

Studio still falls back to Settings for older accounts when Studio is absent
or null. Explicit Studio `none` takes precedence. Accepting a new link still
requires editing access. Only the owner can create a link or delete a project.
An editor leaving a direct share keeps any independent folder access and vice
versa. A link's expiry or revocation stops future acceptance. It does not undo
an existing membership. A person who leaves can rejoin with a still-valid link.

**Image URLs have a separate lifetime.** These checks apply to subsequent
authenticated Storage operations, including requests for a download URL.
Previously issued download URLs can remain usable. Firebase describes the
tokens as long-lived and separately revocable. [Firebase download URL reference](https://firebase.google.com/docs/reference/android/com/google/firebase/storage/StorageReference)
Already downloaded files and cached copies cannot be recalled. This change
leaves the current image delivery and export paths intact. Rotating tokens
would require a separate migration for stored directory URLs and active designs.

## How the change works

[Firebase Storage permits two Firestore documents per rules evaluation](https://firebase.google.com/docs/storage/security/rules-conditions).
The [Storage rule](../storage.rules#L43) reads the project and current account.
The project stores separate optional `directMemberUids` and `folderMemberUids`
arrays. The [server](../studio-functions/direct-sharing.js) updates the direct
array and the existing membership record in one transaction. The membership
record still drives discovery and Firestore checks its project, member, owner
and edit permission. No creative revision or edit timestamp changes on join
or leave. Updating one path never grants or removes the other path.

[Firestore rules](../firestore.rules#L1960) prevent browser clients from
creating, replacing or removing either membership list. The UI already uses
the server for shared project deletion. Normal edits use partial updates.
The two [legacy upgrade paths](../src/studio/persistence.js#L1149) preserve
both lists from the transaction's current read. Project copies start private.

## First release order

Production has completed this transition. Follow these steps for any other
environment still using the previous sharing model. The full and preview
workflows can both publish Storage rules. Deploying an older branch could
restore the original access gap. Routine workflows do not run the separate
read-only check automatically.

1. Review the Studio changes separately from other audit changes in the same
   working tree. Confirm that no older release will overwrite shared rules or
   Studio Functions during the transition.
2. Publish the compatible Studio client and protected-field Firestore rules
   first. Keep existing Storage rules in place. A tab opened before this
   release can still make ordinary edits. Refresh old tabs before converting
   a directly shared legacy policy or social design. An old full replacement
   that drops the grants will fail atomically.
3. Update `studioLeaveProject` first and then `studioAcceptShare`. Wait for
   both deployments to complete and old requests to drain. An older leave
   handler only removes the discovery record and would leave an image grant.
4. Run `node scripts/studio-sharing.mjs` with the intended Firebase CLI session
   or application credentials. With no emulator configured, this checks
   `crosspointe-central` in read-only mode. It returns counts only. Verify
   the printed target and require `ready: true` immediately before continuing.
5. If missing grants are reported, review them before approving a backfill.
   The optional `node scripts/studio-sharing.mjs --apply` rechecks current
   memberships and projects in one transaction, adds only missing direct
   grants, then runs a fresh read-only check. It refuses all writes if it
   encounters malformed, extra, mismatched or orphaned grants. Resolve any
   conflicts before switching Storage. Never edit only one side of a grant.
6. Release Storage last. Check a controlled example with owner, editor, viewer,
   removal and restored permissions. Verify unrelated collaborators still have
   access and the design's content and revision are intact.

If a preflight check fails, hold Storage and keep the compatible writers and
client in place. If an access problem appears after release, inspect membership
parity and the current account first. Reverting to an older Storage rule would
restore the original access gap. Reverting only the writers would let the two
representations drift.

## Production verification

The staged release was built from `9b0391a` plus the Studio changes only.
Hosting version `df90c79984cd669c` changed just `/studio.html` and `/studio.js`.
The other 444 files and Hosting configuration matched the previous release.
The published Firestore and Storage rules matched the tested files. The new
leave and accept revisions each received 100% of traffic. The create-share
and delete-project revisions stayed in place.

- Before switching Storage and again after testing, the read-only check found
  79 projects, no direct memberships, no missing grants and no conflicts.
- [Firebase Rules simulations](https://firebase.google.com/docs/reference/rules/rest/v1/projects/test)
  used the source retrieved from the active rulesets with fictional users,
  projects and mocked document reads. All 20 Firestore and 72 Storage cases
  passed, including owner and collaborator access, downgrade, deactivation,
  folder access, removal and client attempts to change grants.
- The release's transaction handlers ran locally against temporary production
  Firestore records. Acceptance, repeated acceptance, downgrade, leaving,
  rejoining and revoked-link rejection worked. The revision, edit timestamp
  and separate folder grant stayed intact. All four test records were deleted
  and their absence was verified.
- The live Studio sign-in page loaded on desktop and mobile. The four sharing
  routes returned 401 on unauthenticated POST and 405 on GET. The signed-in
  HTTP flow was tested in emulators. No production user signed in for this
  test, and no existing designs or user records were modified.

## Repeatable tests

The isolated release passed 180 Studio Node tests and 48 rules tests.

- [Studio emulator tests](../test/studio-security-rules.test.mjs) cover
  deactivation, role changes, repeated and concurrent acceptance, leave,
  overlapping access, malformed grants, client tampering, real client upgrades,
  conflict handling and a repeatable backfill against fictional records.
- The [client save tests](../test/studio-document-save.test.mjs) exercise grants
  changing between the initial read and transaction. The [copy tests](../test/studio-duplicate-project.test.mjs)
  verify that membership lists stay with the original project.
- A local HTTP smoke test used demo Auth, Functions, Firestore and Storage.
  It verified owner-only sharing and deletion, acceptance, deactivation,
  view-only restrictions, leaving, rejoining, rejected revoked links and
  image cleanup. It used fictional accounts and projects.
- To repeat the repository tests, run `pnpm run test:studio-client`,
  `pnpm run test:studio-backend` and `pnpm run test:studio-rules` after
  [installing web dependencies](../README.md#local-development) and running
  `npm ci --prefix studio-functions`.
