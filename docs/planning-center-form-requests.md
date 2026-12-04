# Planning Center form intake for Central

## Scope

Central routes new Planning Center People form submissions to Promotion Planner
or Central Approvals. Creative Request intake starts when the updated
`planningCenterPlannerWebhook` is deployed. Historical submissions stay in
Planning Center.

Supported forms:

- **Event/Promo** (`930568`) creates a request at `/planner` only when
  field `7301964` selects Yes option `7963996` and field `7452308` selects Yes
  option `8136339`.
- **General Promotion** (`1229879`) creates a request at `/planner` for a
  promotion window without an event date.
- **Creative Request** (`1138857`) appears under **Creative requests** at
  `/approvals`. A creator can use the title and brief to start an approval
  package and assign reviewers when adding items.

The Event/Promo free-text date is preserved. Central fills the primary date
only when its conservative parser can understand the answer; otherwise the
request is marked for manual date review. The original answer remains visible.

## Data boundary

The webhook fetches the canonical `FormSubmission` and its
`FormSubmissionValue` answers from the People API. Planner stores the source
IDs, submitted time, and campaign planning answers. Approvals stores the source
IDs, submitted time, title, and a brief assembled from designated fields such
as the ministry, request type, due date, and description. Personal profile
fields, uploaded files, attachment URLs, and the raw payload stay out of the
import. The PCO due-date answer is preserved in the creative brief. The creator
chooses the approval package deadline in Central.

Requests use deterministic documents:

```text
centralPromotionRequests/pco_{formId}_{submissionId}
centralApprovalSources/pco_1138857_{submissionId}
```

Webhook redelivery therefore cannot create a duplicate source. Verify Creative
Request redelivery by checking that the request appears once in Approvals.
Converted campaigns also use a deterministic ID derived from the request,
making a conversion retry safe.

## Planning Center webhook

Use the existing subscription in Planning Center's Webhooks dashboard:

```text
https://api.planningcenteronline.com/webhooks
```

Confirm it subscribes to the People event for a newly created Form Submission.
The handler processes creation events for the three listed form IDs.

The active subscription (`887360`, verified December 3, 2026) uses this direct
callback URL. Keep the existing subscription and signing secret:

```text
https://us-central1-crosspointe-central.cloudfunctions.net/planningCenterPlannerWebhook
```

The equivalent Hosting route is:

```text
https://central.crosspointe.tv/api/webhooks/planning-center/forms
```

Confirm the named, least-privileged subscription owner can view all three forms.
Webhook deliveries inherit that user's visibility. The People API credentials
used by Central also need access to read all three forms' submissions.
The current integration credentials can read Creative Request `1138857`, and
the active subscription's signing secret matches Central's configured secret.

Planning Center displays an authenticity secret for the subscription. Store it
as the Firebase Functions secret `PCO_WEBHOOK_AUTHENTICITY_SECRET`; never put it
in `.env`, source control, or a browser bundle.

```bash
npx -y firebase-tools@latest functions:secrets:set \
  PCO_WEBHOOK_AUTHENTICITY_SECRET --project crosspointe-central
```

The function also binds the existing `PCO_APP_ID` and `PCO_SECRET` values so it
can fetch the canonical submission. Local emulator values belong in ignored
`functions/.secret.local`.

Deploy the function, Hosting rewrite, and Firestore rules before sending a test
delivery. If Planning Center requires the subscription to exist before it
reveals its authenticity secret, first deploy with a temporary random secret,
then replace it with the displayed secret and redeploy the webhook function
before testing or enabling the subscription.

## Processing behavior

1. Require POST and verify `X-PCO-Webhooks-Authenticity` against the exact raw
   body using HMAC-SHA256 and constant-time comparison.
2. Accept Form Submission created deliveries for the three supported forms.
3. Fetch the canonical submission plus submission values from the People API.
4. Apply the two option-ID eligibility checks for Event/Promo and
   conservatively parse its free-text date. Normalize General Promotion as a
   promotion window and Creative Request as an approval source.
5. Create the deterministic request document if it does not already exist.
6. Return 200 for ignored or duplicate deliveries. Return 503 with
   `Retry-After` for temporary upstream failures so Planning Center can retry.

## Release verification

1. Confirm the subscription is active and its owner can see Creative Request
   form `1138857`. Confirm Central's People API credentials can read the form.
2. Deploy the updated `planningCenterPlannerWebhook` before the Creative Request
   intake test. The restricted Approvals pilot deployment excluded this function.
3. With approval for the submission and its normal Planning Center side effects,
   submit one clearly labeled Creative Request using an authorized test identity.
   Supply Ministry Name, Request Name, Due Date, Request Type, and the required
   answers shown for that type. Record the submission ID and check for a
   successful delivery to the existing callback.
4. Open **Creative requests** in Approvals as a creator. Select the test request
   and verify the title and expected answers prefill the package. Check that the
   form and submission IDs match the source. If you replay the delivery, verify
   that the intake list still shows a single entry. Approval packages are
   created and sent separately by a creator.
5. Verify Event/Promo and General Promotion still reach the Planner request
   queue. Use the next expected deliveries or authorized labeled submissions.

See Planning Center's [webhook documentation](https://api.planningcenteronline.com/docs/overview/webhooks)
and [People form submission API](https://api.planningcenteronline.com/docs/apps/people/versions/2026-10-05/vertices/form_submission).

## Planner review

Planner viewers can see requests. Planner editors can change only review-owned
fields, including the proposed name and reviewed event date, then either:

- create the campaign with a selected level/playbook; or
- dismiss the request.

For General Promotion requests, the requested end suggests an inclusive
**Promote through** date. The selected playbook calculates the start. Creative
can change the end or playbook; differences from the requested bounds are
flagged for review without blocking approval. Missing ends require an editor's
choice, and expired ends must be moved forward before conversion. Original
requested bounds remain unchanged, including reversed bounds that need review.
The campaign has no event date or registration deadline; request conversion
preserves its original date metadata. Previously converted event campaigns
remain event-based.

Campaign conversion is one atomic Firestore batch: the campaign, its Scheduled
Plays, and the request's converted state either all commit or none commit. The
converted request must link to the matching deterministic campaign source.
Converted and dismissed requests are then immutable.

Source form identity, submission identity, original answers, eligibility, and
submission/creation timestamps remain immutable in browser security rules.
