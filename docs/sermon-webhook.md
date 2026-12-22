# SERMON webhook

Central receives signed Facebook and Instagram comments and messages at
`https://us-central1-crosspointe-central.cloudfunctions.net/centralSermonWebhook`.
The function is part of the main Firebase deployment. Only a real request
and a verified inbox reply confirm end-to-end delivery.

## Configuration

The production workflow runs `functions/scripts/prepare-sermon-release.mjs`
after authentication. It reads the existing function configuration because
Firebase replaces environment variables on a dotenv deployment. The script
carries forward the following selectors when missing from the release
environment.

- `SERMON_FACEBOOK_POST_ID` is the full Page post ID, including its Page prefix.
- `SERMON_INSTAGRAM_MEDIA_ID` is the Reel's numeric media ID.
- `SERMON_YOUTUBE_VIDEO_ID` is the 11-character ID of the full sermon.

Blank selectors disable the original pilot mappings. Central checks saved
links first. See [Social replies](social-replies.md) for fallback behavior.

Main runs the script with `--preserve-live-sermon`. The deployed
`centralSermonWebhook` is the source of truth for existing live delivery,
its UTC activation time and the three optional routes. The script uses the same
settings for the receiver and editor. It never promotes a test session to live.
Without that option, the script defaults to off.

- To pause all replies, set the receiver's `SERMON_REPLY_MODE` to `off`.
  Keep `centralSermonLinksApi` in sync so staff see the pause.
- To pause only the unlinked post fallback or incoming messages, set
  `SOCIAL_SERMON_FALLBACK` or `SOCIAL_SERMON_DMS` to `false` respectively.
- Set `SOCIAL_KEYWORD_REPLIES=false` to pause other keywords. Each enabled
  rule applies to top-level comments on all posts and Reels and plain DMs
  on the platforms selected in Keyword Manager.
  SMS-only entries, draft workflows and signup delivery stay separate.
- Omit these switches and `SERMON_REPLY_FROM` from the shared release
  environment to inherit the production settings. A local off setting takes
  precedence. Check project-specific dotenv overrides before manual deployments.
- To resume, set live mode and a fresh UTC activation time on the receiver and
  editor. Never place tester IDs, activation timestamps or Meta credentials in
  shared release files. The receiver binds `SERMON_META_APP_SECRET`,
  `SERMON_META_VERIFY_TOKEN` and `SERMON_META_PAGE_TOKEN` from Secret Manager.

## Verification

Run the same checks locally from the repository root with dependencies installed.

```sh
./node_modules/.bin/firebase emulators:exec --project demo-sermon --only firestore "node --test functions/conversations/*.test.js test/sermon-release.test.mjs"
```

After deployment, confirm the selectors, mode, cutoff, routes and secret bindings match the
intended configuration. An unverified GET must return 403 and an unsigned POST
must return 401. These checks do not send messages. Avoid logging webhook
payloads, verification URLs, credentials or commenter identifiers.

The receiver uses an atomic create in `centralSermonReceipts` to skip replays.
A duplicate receipt must not trigger another delivery. Follow the published
[privacy and deletion instructions](https://central.crosspointe.tv/privacy#meta-data-deletion)
for data requests. Keep the receipt collection server-only.

See the [Social replies guide](social-replies.md) for the editor, custom keywords, signup controls and separate launch checks.
