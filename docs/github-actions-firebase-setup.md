# GitHub Actions and Firebase deployments

| Workflow | `main` | `dev` |
| --- | --- | --- |
| [Deploy Firebase](../.github/workflows/firebase-deploy.yml) on push or manual dispatch | Live Hosting, Functions, Firestore and Storage | Hosting preview only |
| [Deploy Firebase Hosting](../.github/workflows/firebase-hosting-deploy.yml) on manual dispatch | Live Hosting only | Hosting preview only |

A push to `main` whose head commit message starts with `Deploy Next Steps pilot`
runs the targeted pilot job instead. It deploys two Functions and skips Hosting.
The two workflows share a queue for each channel. A preview cannot replace a
pending production run in the [GitHub concurrency queue](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).

## Preview scope

Both preview paths build and test before cloud authentication. The
[configuration script](../scripts/prepare-dev-preview.mjs) generates
`.firebase.dev.generated.json` from the static Hosting settings. It rejects
additional sites, frameworks, deployment hooks and pinned backend rewrites.
[Firebase can deploy pinned Functions with Hosting](https://firebase.google.com/docs/hosting/full-config#rewrite-functions).
The command fixes the channel to `dev` with a 30-day expiry and disables
Firebase Auth domain synchronization with `--no-authorized-domains`.

**The preview uses the [real project backend](https://firebase.google.com/docs/hosting/test-preview-deploy#preview-channels).**
Signed-in edits, messages and integrations can affect production. Test writes
with the local emulators. The guard covers these workflows. It does not restrict
the shared service account's IAM permissions or direct Firebase CLI commands.
Use a fresh run from the updated branch. Re-running an older workflow can
execute its original backend deployment steps.

## What You Need

Both workflows use `FIREBASE_SERVICE_ACCOUNT_CROSSPOINTE_CENTRAL`.
Only production backend releases read `FIREBASE_FUNCTIONS_ENV`.
The retired `FIREBASE_FUNCTIONS_ENV_DEV` secret has no effect.

## Secret 1: Firebase Service Account JSON

This is the full JSON key for a Google Cloud service account that can deploy the Firebase project.

### Create The Service Account

1. Open the Google Cloud Service Accounts page for the project:
   - `https://console.cloud.google.com/iam-admin/serviceaccounts?project=crosspointe-central`
2. Click `Create service account`.
3. Name it something clear like:
   - `github-actions-deploy`
4. Click `Create and continue`.
5. Grant only the permissions needed for the intended release. Review the
   operations in the selected workflow with the project administrator.
6. Click `Continue`.
7. Skip the optional user access step unless you specifically need it.
8. Click `Done`.

### Create The JSON Key

1. Click the new service account email address.
2. Open the `Keys` tab.
3. Click `Add key`.
4. Click `Create new key`.
5. Choose `JSON`.
6. Click `Create`.
7. A JSON file will download to your machine.

Treat that file like a password. Do not commit it to Git. Do not paste it into chat.

## Secret 2: Non-Sensitive Functions Environment File

This is the exact full content of your local `functions/.env` file.

The workflow writes that secret back into `functions/.env` during deployment.
Sensitive server credentials must not be included in this file. They are stored
in Google Cloud Secret Manager and bound to only the functions that use them.

The expected keys are shown in:

- `functions/.env.example`

At the time of writing, those keys are:

- `CENTRAL_GOOGLE_WEB_CLIENT_ID`
- `CENTRAL_GMAIL_CLIENT_ID`
- `CENTRAL_GMAIL_SENDER_EMAIL`
- `CENTRAL_ADMIN_URL`
- `CENTRAL_ADMIN_INVITE_TTL_DAYS`
- `PCO_TIMEZONE`
- `PCO_CENTRAL_TAG_NAME`
- `PCO_CENTRAL_FEATURED_TAG_NAME`
- `PCO_CENTRAL_REGISTRATION_CATEGORY_NAME`
- `PCO_WAYFINDER_PRIORITY_TAG_NAME`
- `PCO_CALENDAR_LOOKAHEAD_DAYS`
- `PCO_REQUEST_MIN_INTERVAL_MS`
- `PCO_SERVICE_TYPES`
- `SUNDAY_MODE_START_HOUR`
- `SUNDAY_MODE_END_HOUR`
- `SUNDAY_SERVICE_DURATION_MINUTES`
- `YOUVERSION_APP_KEY`
- `YOUVERSION_DEFAULT_BIBLE_ID`

Important:

- Use the real local `functions/.env`, not the example file by itself.
- Paste the full file contents into the GitHub secret exactly as multi-line text.
- Do not include `PCO_APP_ID`, `PCO_SECRET`, Gmail client secrets, refresh
  tokens, or any other server credential.
- Follow `docs/functions-secrets.md` to create and rotate deployed secrets.

## Add The Secrets To GitHub

Open the repository Actions secrets page:

- `https://github.com/tdickey-stack/crosspointe-central/settings/secrets/actions`

Then add these two repository secrets.

### Add `FIREBASE_SERVICE_ACCOUNT_CROSSPOINTE_CENTRAL`

1. Click `New repository secret`.
2. Name: `FIREBASE_SERVICE_ACCOUNT_CROSSPOINTE_CENTRAL`
3. Value: paste the entire downloaded JSON file contents.
4. Click `Add secret`.

### Add `FIREBASE_FUNCTIONS_ENV`

1. Click `New repository secret`.
2. Name: `FIREBASE_FUNCTIONS_ENV`
3. Value: paste the exact full contents of `functions/.env`.
4. Click `Add secret`.

## Verify a preview

1. After installing the locked dependencies, run
   `node --test test/firebase-preview.test.mjs`. This performs no deployment.
2. For an intended preview, select `dev` in [Actions](https://github.com/tdickey-stack/crosspointe-central/actions)
   or push the reviewed commit to `dev`. Confirm only the preview path ran.
3. Verify the dev channel release and its files. Compare live Hosting,
   Function revisions, Firestore indexes and rules, Storage rules and Auth
   domains with their pre-release values.
4. If Firebase recreates an expired channel, check the new hostname against
   authorized domains before relying on sign-in. Review any domain change
   separately with the project administrator.

## If It Fails

### Failure: missing secret

Usually means one of these does not exist in GitHub or is misspelled:

- `FIREBASE_SERVICE_ACCOUNT_CROSSPOINTE_CENTRAL`
- `FIREBASE_FUNCTIONS_ENV`

### Failure: invalid JSON or auth error

Usually means the service account JSON was pasted incorrectly, or the downloaded key does not match the intended Firebase project.

### Failure: permission denied during deploy

Identify the failing operation and review the required permission with the project administrator. A preview should never require backend deployment permissions.

### Failure: functions config or runtime error

Usually means `FIREBASE_FUNCTIONS_ENV` is missing a required key or contains a typo.

## Security Cleanup After It Works

Once deploys are working:

1. Keep the JSON key stored securely.
2. Delete unused older keys from the service account.
3. Consider tightening the service account permissions later.
4. Rotate the key if you think it was exposed.

## Useful Links

- Firebase CLI CI authentication:
  - `https://firebase.google.com/docs/cli#use_the_cli_with_ci_systems`
- GitHub repository secrets:
  - `https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets`
- Google Cloud service account keys:
  - `https://cloud.google.com/iam/docs/keys-create-delete`
- GitHub Action used by this repo:
  - `https://github.com/google-github-actions/auth`
