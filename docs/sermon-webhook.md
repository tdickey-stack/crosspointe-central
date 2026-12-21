# SERMON webhook

Central receives signed Facebook Page feed and Instagram comment events at
`https://us-central1-crosspointe-central.cloudfunctions.net/centralSermonWebhook`.
The function is part of the main Firebase deployment. Normal releases keep
automatic replies off. A successful deployment verifies the endpoint, but
only an actual comment received from Meta can verify delivery.

## Configuration

The production workflow runs `functions/scripts/prepare-sermon-release.mjs`
after authentication. It reads the existing function configuration because
Firebase replaces environment variables on a dotenv deployment. The script
carries forward only the following selectors when missing from the release
environment.

- `SERMON_FACEBOOK_POST_ID` is the full Page post ID, including its Page prefix.
- `SERMON_INSTAGRAM_MEDIA_ID` is the Reel's numeric media ID.
- `SERMON_YOUTUBE_VIDEO_ID` is the 11-character ID of the full sermon.

Blank IDs disable their original pilot mappings. Stored clip links and the
optional [latest sermon routes](social-replies.md) operate independently. Keep `SERMON_REPLY_MODE=off` in shared releases. Never place
the Meta credentials, tester identifiers or reply activation time in the
shared release environment. The function binds `SERMON_META_APP_SECRET`,
`SERMON_META_VERIFY_TOKEN` and `SERMON_META_PAGE_TOKEN` from Secret Manager.

Use the main workflow for production. For a manual Functions deployment that
includes the receiver, supply the same selectors and off mode in the ignored
Functions environment or run the preparation script with Google application
credentials. Check for project-specific dotenv overrides. For first-time setup
in an empty project, configure the receiver and secrets before using the
production preservation step.

## Verification

Run the same checks locally from the repository root with dependencies installed.

```sh
./node_modules/.bin/firebase emulators:exec --project demo-sermon --only firestore "node --test functions/conversations/*.test.js test/sermon-release.test.mjs"
```

After deployment, confirm the selectors, off mode and secret bindings match the
intended configuration. An unverified GET must return 403 and an unsigned POST
must return 401. These checks do not send messages. Avoid logging webhook
payloads, verification URLs, credentials or commenter identifiers.

The receiver uses an atomic create in `centralSermonReceipts` to skip replays.
A duplicate receipt must not trigger another delivery. Follow the published
[privacy and deletion instructions](https://central.crosspointe.tv/privacy#meta-data-deletion)
for data requests. Keep the receipt collection server-only.

See the [Social replies guide](social-replies.md) for the proposed editor, custom keywords, signup controls and separate launch checks.
