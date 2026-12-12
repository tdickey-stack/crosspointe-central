# Next Steps follow-through

At CrossPointe, a person texts NEXT to 405-374-4740 to receive the link to
Planning Center People form 324465. A completed form is the completion event.
The report measures whether the same person submitted after texting. Someone
with the form link can also submit it through another channel.

## Run a historical comparison

In Clearstream, select **Settings → Reports → Keyword Uses**. Select NEXT and
the date range of interest. Download the CSV to a private location outside the
repository. From the repository root, run the following command with the PCO
People API credentials available as `PCO_APP_ID` and `PCO_SECRET`.

```sh
node functions/scripts/compare-next-steps.mjs "/path/to/keyword-uses.csv"
```

The report reads the submitted phone question (field 2303593), normalizes
numbers, groups repeated texts, and looks for each person's first later
submission through report time. Shared numbers with conflicting person IDs
stay ambiguous. People can omit their phone on the form, so unmatched means
no observed match. The report prints aggregate counts. Use `--help` for
alternate form, phone field, keyword, time zone, or local submission input.
This command performs no writes to either provider or Firestore.

## Run the confirmation pilot

The existing Clearstream keyword workflow sends the form link. When the form
is submitted with the pilot mobile, Central's signed Planning Center webhook
records it. Central checks that number's incoming Clearstream texts for a
fresh NEXT to the church number before the submission. A matching submission
triggers one outgoing confirmation through the Clearstream API. The pilot
checks only the designated mobile and honors Clearstream SMS opt-outs.

Set the Actions repository variable `NEXT_STEPS_PILOT_PHONE_SHA256` to the
SHA-256 hex digest of the canonical E.164 pilot number, including the plus sign
and country code, with no trailing newline. Keep this setting outside Git.
A main push with a commit subject beginning `Deploy Next Steps pilot` runs
the focused release for the worker and the existing PCO form webhook.
The workflow uses the existing `REPORTING_CLEARSTREAM_API_KEY` secret and
the reporting account setting. The key needs access to read individual
incoming texts and send to a single number. The PCO webhook owner and API
identity need access to the Next Steps form.

Integrations admins can edit the confirmation under **Admin → Integrations**.
Select the NEXT workflow, edit the confirmation, and save. The next eligible
submission uses the saved wording. Before the first save, NEXT uses the
confirmation from Central's release configuration. To test, text NEXT, open
the returned link, and submit the
Next Steps form with the same mobile number. Both the text and the form must
be newer than the launch timestamp. The pilot does not enable churchwide SMS.

## Connect another keyword and form

In Clearstream, set the keyword workflow's first reply to link to the desired
Planning Center form. In Central's **Admin → Integrations**, add a keyword
workflow. Select its sending number and keyword, the destination PCO form,
and that form's phone-number question. Write the confirmation, enable the
workflow, and save. During the pilot, submit with the designated mobile.
Saving a workflow does not submit a form or send a message.

Each form has one mapping. Each sending-number and keyword combination can
have one active form. New mappings, routing changes, and reactivations apply
to keyword texts and submissions from that point forward. Pausing a mapping
stops new confirmations. Editing only the message preserves its start time.
The church's pilot recipient is configured separately from these settings.

## Delivery and additional actions

The live matcher looks back up to 30 days, bounded by pilot launch. Central
stores the intake and matching evidence in private Firestore collections
`centralNextStepsSubmissions` and `centralNextStepsKeywordUses`.
Staff with Firestore project access can inspect outcomes on the submission
records. A delivery claim on each submission prevents two workers
from texting the same confirmation. A recorded send means Clearstream accepted
the message into its queue. An uncertain provider result needs review
in Clearstream before anyone attempts another send.

Add future actions at the confirmed submission, using the PCO submission ID
and the action name to deduplicate each one independently. Keep downstream
actions separate from the historical report so rerunning it remains read-only.

[Clearstream webhooks and texting API](https://api-docs.clearstream.io/) ·
[Planning Center form submissions](https://api.planningcenteronline.com/docs/apps/people/versions/2026-10-05/vertices/form_submission)
