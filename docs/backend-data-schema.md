# Backend Data Schema and Upsert Guide

CrossPointe Central uses Firebase Authentication, Cloud Functions, and
Firestore. Firestore is schemaless, so there is no database DDL or generated
schema file. The effective schema is defined by:

- path constants, validation, and write helpers in `functions/index.js`;
- admin-side payload builders in `public/admin.js`; and
- access rules in `firestore.rules`.

This document is the canonical human-readable map of that implementation.
When this guide and the code disagree, the code is the source of truth.

## Data Flow

```text
Admin browser
  |-- direct draft writes (only selected editors)
  |     `centralAppDraft/...` and `centralContentDraft/...`
  |
  |-- POST /api/admin/publish-preview-content
  |     Cloud Function validates and normalizes the payload
  |     then writes `centralApp/...` or `centralContent/...`
  |
  |-- GET/POST /api/admin/bulletin-mode
  |     reads live Planning Center events and stores only private bulletin
  |     settings, giving figures, and per-event print overrides
  |
  `-- POST /api/admin/submit-change-request
        writes `centralAdmin/root/changeRequests/{requestId}`
        approval merges the requested upserts/removals and publishes them

Public browser
  `-- GET /api/central-data
        Cloud Function combines published Firestore content with live
        Planning Center data and returns the public response
```

The public browser can read published content, but cannot write it. Most
privileged writes go through Cloud Functions using the Firebase Admin SDK.

## Firestore Path Map

### Public application settings

| Path | Purpose |
| --- | --- |
| `centralApp/root/public/settings` | Homepage copy and module ordering |
| `centralApp/root/public/sundaySettings` | Sunday Mode copy, schedule, and integration settings |
| `centralApp/root/public/thisSunday` | Current sermon/Sunday details |
| `centralApp/root/public/whatsNew` | Public What's New fallback document |
| `centralApp/root/public/meta` | Public integration metadata, currently a fallback Google web client ID |

### Published list content

| Path | Document ID | Purpose |
| --- | --- | --- |
| `centralContent/campaigns/items/{id}` | Stable slug-like ID | Campaign cards |
| `centralContent/nextSteps/items/{id}` | Stable slug-like ID | Next Step cards |
| `centralContent/serveNeeds/items/{id}` | Stable slug-like ID | Volunteer opportunities |
| `centralContent/resources/items/{id}` | Stable slug-like ID | Resource cards |
| `centralContent/quickLinks/items/{id}` | Stable slug-like ID | Homepage and Sunday links |
| `centralContent/roomRules/items/{id}` | Stable slug-like ID | Planning Center room-name transformations |
| `centralContent/statusBanner/items/live` | Always `live` | Current status banner |

Each list section also has a metadata document at
`centralContent/{section}/meta/state`. It records whether the Firestore
override is initialized, whether it is active, the item count, and publish
metadata.

### Draft content

Only editors that explicitly save drafts use these paths:

| Path | Purpose |
| --- | --- |
| `centralAppDraft/root/public/settings` | Homepage draft |
| `centralAppDraft/root/public/sundaySettings` | Sunday Mode draft |
| `centralContentDraft/statusBanner/items/live` | Status banner draft |
| `centralContentDraft/quickLinks/items/{id}` | Quick Link drafts |
| `centralContentDraft/quickLinks/meta/state` | Quick Link draft initialization state |

Campaigns, Next Steps, Serve Needs, Resources, and Room Rules use an in-browser
working list and publish through the backend endpoint; they do not currently
have equivalent persisted draft collections.

### Admin and workflow data

| Path | Purpose |
| --- | --- |
| `centralAdmin/root` | First-admin bootstrap state |
| `centralAdmin/root/users/{uid}` | Admin identity and per-page access |
| `centralAdmin/root/invites/{inviteId}` | Pending and historical admin invitations |
| `centralAdmin/root/changeRequests/{requestId}` | Pending content approval requests |
| `centralAdmin/root/auditLog/{logId}` | Publish and approval audit entries |
| `centralAdmin/root/pages/{pageId}` | Reserved/readable admin page records |
| `centralAdmin/root/livestreamSettings/youtube` | Server-only Sunday title filters, enabled state, revision, editor and optional JPEG bytes |
| `centralAdmin/root/livestreamSettings/youtube/uploads/{videoId}` | Server-only thumbnail upload lease, attempts and completion |
| `centralAdmin/root/roles/{roleId}` | Reserved/readable role records |
| `centralAdmin/root/public/whatsNew` | Admin What's New fallback document |
| `centralAdmin/root/public/bulletinMode` | Private Bulletin Mode giving figures and print overrides |

### Operational data

| Path | Purpose |
| --- | --- |
| `centralServeNeeds/root/interests/{submissionId}` | Public Serve Needs interest submissions and notification status |
| `mail/{mailId}` | Legacy/optional mail-delivery status source watched by a trigger; the collection name can be changed with `CENTRAL_MAIL_COLLECTION_PATH` |
| `centralCache/planningCenter/calendar/{cacheId}` | Server-only, last-known-good Planning Center calendar snapshots and refresh leases |
| `centralCache/planningCenter/bulletin/{cacheId}` | Server-only prepared Bulletin Mode event and featured-event snapshots used for immediate admin loads |
| `centralCache/planningCenter/rooms/{cacheId}` | Server-only raw room assignments and refresh leases keyed to a Planning Center event instance |

Planning Center events, today's schedule, the Central Featured event,
Registrations signups, and setlists are fetched at runtime; they are not
currently maintained as the primary Firestore content collections. Bulletin,
calendar, and room cache documents are disposable derivatives
that reduce Planning Center API traffic; Planning Center remains the source of
truth. These cache paths are accessible only to Cloud Functions through the
Admin SDK and remain
covered by the client rules' default deny. The
featured event is the next future instance tagged both `Central` and
`Central Featured`; its description and image come directly from the parent
Planning Center event.

The public Registrations feed is restricted to open signups in the configured
`PCO_CENTRAL_REGISTRATION_CATEGORY_NAME` category (default: `Central`). Central
requests only signup configuration, public selection types, the next signup
time, and the public signup location. It does not request or persist Planning
Center attendee, registration, person, emergency-contact, form-answer, or
payment resources. The final registration is completed on the hosted Church
Center signup page.
The repo-hosted `public/content/whats-new.json` is checked before the Firestore
What's New fallback documents.

## Published Document Shapes

Firestore timestamps shown below are added by the backend and are omitted from
the content field lists for readability.

### List items

| Section | Content fields |
| --- | --- |
| Campaign | `title`, `description`, `button_text`, `button_url`, `ongoing`, `start_date`, `end_date`, `sort`, `active` |
| Next Step | `title`, `description`, `button_text`, `button_url`, `sort`, `active` |
| Serve Need | `need`, `ministry`, `priority`, `description`, `button_text`, `contact_email`, `sort`, `active` |
| Resource | `title`, `type`, `description`, `button_text`, `button_url`, `sort`, `active` |
| Quick Link | `title`, `url`, `sort`, `active`, `sunday_only` |
| Room Rule | `match_type`, `match_text`, `display_location`, `behavior`, `priority`, `active` |
| Status Banner | `title`, `message`, `button_text`, `button_url`, `active` |

Published item documents also receive:

- `createdAt`
- `updatedAt`
- `publishedToPreviewAt`
- `publishedToPreviewByUid`
- `publishedToPreviewByEmail`
- `publishedToPreviewByName`

The item's Firestore document ID is its `id`. The `id` is normally included in
API payloads but is not duplicated as a field inside the published item
document.

### Homepage settings

`centralApp/root/public/settings` contains:

```text
site_title
hero_heading
hero_subheading
hero_rotation_seconds
hero_slides[]
primary_button_text
primary_button_url
secondary_button_text
secondary_button_url
countdown_label
countdown_title
countdown_datetime
featured_event_enabled
homepage_modules[]
```

`hero_rotation_seconds` controls the weekday Home slideshow. Admin → Homepage
accepts 5, 7 (default), 10, 15, 20 or 30 seconds. Zero means manual only.
Reduced motion always disables automatic rotation. When omitted, a merged
publish preserves any saved value. On the dev Hosting channel the selector
creates a preview link with `?heroRotation=…` and leaves shared settings alone.

Admin → Homepage → Homepage slides controls `hero_slides`. Omission or an
empty array uses the original welcome fields and eligible Next Steps. Editing
a slide or changing the order saves a custom list of 1–10 slides in display
order. Each entry has `eyebrow`, `heading` (required), `accent`, `description`,
`image_url` and up to two `buttons` with a `label` and `url`. Links point to
a supported Central section or an HTTPS website. Restore automatic slides
saves an empty array. An older client omitting this field preserves the list.

Each `homepage_modules` entry has an `id` and `enabled` value. The array order is
the display order.

### Sunday settings and integrations

`centralApp/root/public/sundaySettings` is intentionally shared by three admin
areas. Their writes are merged so one area does not erase the others.

- Sunday Mode presentation: `sunday_eyebrow`, `sunday_heading`,
  `sunday_subheading`, primary/secondary button fields, labels, scripture copy,
  livestream title, and `sunday_modules[]`.
- Live Sunday controls: `sunday_mode_override`, `force_sunday_mode`,
  `sunday_mode_start_time`, and `sunday_mode_end_time`.
- Dev-preview Sunday controls: `dev_sunday_mode_override`,
  `dev_sunday_mode_start_time`, and `dev_sunday_mode_end_time`. These fields
  are used by the Firebase `dev` preview channel and the local emulator, so
  forcing Sunday Mode in dev does not alter the live page.
- Integrations: `sunday_livestream_url`, `sunday_livestream_note`,
  `sunday_scripture_bible_id`, `google_web_client_id`,
  `google_docs_enabled`, and `calendar_integrations_enabled`.

### This Sunday

`centralApp/root/public/thisSunday` contains:

```text
date
date_iso
series
series_image_url
sermon_title
speaker
scripture
note
```

Admin → Sunday → Sermon Information → Sermon series artwork sets
`series_image_url`. A 16:9 image works best. Home and Sunday Mode use the
same graphic until it is replaced or cleared. An empty string restores the
built-in artwork. Updating only the title leaves the image in place.

### Central artwork

The authenticated `publishPreviewContent` endpoint accepts `centralArtwork`
uploads for `hubSettings` or `thisSunday` with that section's propose or
publish permission. It accepts a still JPEG, PNG or WebP up to 10 MiB and
40 megapixels. It stores a resized WebP in `central-artwork/<section>/`
under a unique name. The upload returns a download URL. Only the section's
regular publish or approval flow puts that URL in public content. Removing
a reference leaves the old file in Storage for earlier revisions.

The dev Hosting channel shares the live backend. Its artwork editors use
IndexedDB for browser-local previews. Open `/central-public-preview.html?home`
or `/central-public-preview.html?sunday`, choose **Save preview**, then use
**View Home** or **Sunday Mode** in the same browser. Only explicit
`?artworkPreview=home` and `?artworkPreview=sunday` links on dev apply these
overrides. **Clear preview** removes the selected editor's saved copy.

### What's New fallbacks

The Firestore fallback documents at `centralApp/root/public/whatsNew` and
`centralAdmin/root/public/whatsNew` use:

```text
active
force_show
version
title
message
button_text
```

The hosted `public/content/whats-new.json` adds an `enabled` switch and contains
separate `public` and `admin` objects with the same practical fields.

### Bulletin Mode

`centralAdmin/root/public/bulletinMode` is readable only to active admin users
and is written through the authenticated Bulletin Mode Cloud Function. It is
not included in `/api/central-data`, so giving figures never appear on the
public Central frontend.

```text
serviceDate
printFormat (half-letter | full-page)
printColorMode (color | bw)
showCutLine
heroSource (featured | manual)
headings.frontHeading
headings.backEyebrow
headings.backHeading
giving.monthlyBudget
giving.monthToDateGiving
giving.annualBudget
giving.yearToDateGiving
featuredEvent.id
featuredEvent.title
featuredEvent.description
featuredEvent.includeDescription
fallbackHero.eyebrow
fallbackHero.title
fallbackHero.description
fallbackHero.imageUrl
fallbackHero.imageStoragePath
events[].id
events[].title
events[].description
events[].location
events[].included
events[].includeDescription
campaignIds[]
campaignIcons[].id
campaignIcons[].icon
campaignDescriptionOverrides[].id
campaignDescriptionOverrides[].description
serveNeedId
serveNeedIds[]
serveNeedDescriptionOverrides[].id
serveNeedDescriptionOverrides[].description
updatedAt
updatedByUid
updatedByEmail
```

Event IDs are Planning Center event-instance IDs. Bulletin Mode stores only
print-specific overrides; schedules and Planning Center defaults continue to
come from Planning Center through the live Central data flow. `printFormat`
defaults to `half-letter` for existing documents that do not have the field.
`showCutLine` defaults to `false`; Campaign and Serve description override
arrays are sparse, and an explicit empty description suppresses the source
description in Print Mode without changing the shared Central record.

## What "Upsert" Means Here

An upsert creates a document when its ID does not exist and updates it when the
ID already exists. There are two relevant implementations.

### Content upserts

The admin sends list changes using this logical shape:

```json
{
  "section": "nextSteps",
  "operation": "publish",
  "baselineItems": [],
  "changeSet": {
    "upsertItems": [
      {
        "id": "join-a-group",
        "title": "Join a Group",
        "description": "Find a place to grow and belong.",
        "button_text": "Learn More",
        "button_url": "https://crosspointe.tv/groups",
        "sort": 10,
        "active": true
      }
    ],
    "removeIds": []
  },
  "payload": {
    "items": []
  }
}
```

The backend merge flow is:

1. Normalize `baselineItems`, `changeSet.upsertItems`, and
   `changeSet.removeIds`.
2. Load the current published collection.
3. Reject the request if the same item changed since the submitted baseline.
4. Apply upserts by stable `id` and removals by `id`.
5. Publish the resulting complete list in one Firestore batch.
6. Create or replace every resulting item and delete documents no longer in
   that complete list.

The same merge-safe pattern is used for Campaigns, Next Steps, Serve Needs,
Resources, Room Rules, and Quick Links. A full-list publish can omit
`baselineItems` and `changeSet`, but then `payload.items` is treated as the
entire desired collection.

The main implementation points are:

- `resolveDirectPreviewPublishPayload_()` and
  `resolveChangeRequestPayloadForApproval_()` for merge/conflict handling;
- each section's `apply*ChangeSet_()` helper for upserts and removals; and
- `publishPreview*Payload_()` for the final Firestore batch write.

### Admin-user upsert

`POST /api/admin/upsert-user` maps to the exported `upsertAdminUser` Cloud
Function and the `upsertAdminUserRecord_()` helper.

Request body:

```json
{
  "uid": "firebase-auth-uid-if-known",
  "email": "person@crosspointe.tv",
  "displayName": "Person Name",
  "active": true,
  "pageAccess": {
    "hub": "edit",
    "studio": "edit",
    "settings": "view",
    "users": "none"
  }
}
```

The request requires `Authorization: Bearer <Firebase ID token>` and the caller
must have active Admin access to the Users section.

- If the UID resolves to an existing admin document, it is merged into
  `centralAdmin/root/users/{uid}`.
- If the UID does not exist, the user document is created.
- If only an email is supplied and no matching Firebase/admin user exists, the
  same endpoint creates or refreshes an invite in
  `centralAdmin/root/invites/{inviteId}` instead.

Admin user documents contain:

```text
uid
email
displayName
photoUrl
active
roleIds[]
pageAccess{}
createdAt
updatedAt
```

Valid `pageAccess` values are `none`, `view`, `propose`, `edit`, `approve`, and
`admin`. Studio uses the `studio` page key. Existing records without that key
temporarily inherit their `settings` access while the new permission is rolled
out.

## Serve Needs Interest Shape

New public submissions are assigned an automatic Firestore document ID and
stored at `centralServeNeeds/root/interests/{submissionId}`. The record keeps a
snapshot of the opportunity so later edits to the published Serve Need do not
change what the person originally responded to.

```text
serveNeedId
serveNeedSource
serveNeedNeed
serveNeedMinistry
serveNeedPriority
serveNeedDescription
serveNeedButtonText
contactEmail
notifyMethod
name
email
phone
preferredContactMethod
additionalNotes
status
notificationStatus
notificationAttempts
notificationProvider
notificationMessageId
notificationSentAt
notificationError
sourceHost
userAgent
createdAt
updatedAt
```

Some notification fields are added only after an email attempt.

## Change Request Shape

Pending requests at `centralAdmin/root/changeRequests/{requestId}` contain the
common fields below, plus section-specific baseline hashes, baseline items, and
change sets for merge-safe approval:

```text
target
section
sectionLabel
operation
status
summary
payload
submittedByUid
submittedByEmail
submittedByName
createdAt
updatedAt
```

Approved or rejected requests are logged and then deleted. The audit log is the
durable history, not the `changeRequests` collection.

## Access Rules Summary

- Published `centralApp` and `centralContent/*/items` data is publicly readable.
- Published data is never directly writable from the browser.
- Authenticated admins can read/edit only the draft sections allowed by their
  `pageAccess` record.
- Admin users can directly read only their own user record.
- User management, publishing, approvals, invitations, audit writes, and Serve
  Needs submissions are handled by privileged Cloud Functions.

See `firestore.rules` for the exact rule expressions and
`docs/admin-firestore-bootstrap.md` for first-admin setup and editor-specific
examples.
## Central Studio

Central Studio keeps creative content separate from account identity:

- `centralStudioProjects/{projectId}` stores one user-owned project and contains
  no user profile PII. Event graphics continue to use the strict
  `schemaVersion: 1` content schema. Multi-page documents use
  `schemaVersion: 2`, keep their ordered page IDs and page-number preference on
  the project root, and store each page under
  `centralStudioProjects/{projectId}/pages/{pageId}`.
- Document page records use a strict `schemaVersion: 1` page schema. A page can
  be a One Pager, Checklist, or Branded Content Page. The project root and its
  page changes are written atomically so clients cannot create an unlisted
  page or leave a deleted page in the active page order.
- `centralStudioMemberships/{uid_projectId}` identifies a direct collaborator
  for discovery and Firestore authorization. The Studio backend updates it
  atomically with the project root's optional `directMemberUids` array.
  Folder access is tracked separately in `folderMemberUids`. Both fields
  are server-managed and immutable to browser clients. Image access uses the
  project and current account. See the [Studio rollout guide](studio-sharing.md)
  before deploying these rules.
- `centralStudioShares/{sha256Token}` stores a 30-day, server-only share grant.
  The raw token appears only in the share URL and is never stored.
- `centralStudioLogoLibrary/{logoId}` stores reusable event-logo metadata
  (`name`, immutable Storage path/content type/creator, active or archived
  status, and timestamps). All active Studio users may read the library.
  Uploading or managing library entries requires the explicit
  `pageAccess.studio: "admin"` permission.
- `studio-projects/{projectId}/{assetId}` in Firebase Storage contains uploaded
  JPG, PNG, or WebP backgrounds and one-off project logos. Backgrounds remain
  limited to 8 MiB; `logo-*` assets are limited to 4 MiB by Storage rules.
- `studio-library/logos/{logoId}/source.{jpg|png|webp}` contains immutable
  reusable logo files smaller than 4 MiB. All active Studio users may read
  them. Exact Studio admins may create them, while browser overwrites and
  deletion of referenced assets are denied.

Owned projects are queried by `ownerUid`. Shared projects are discovered by a
membership query on `memberUid`, followed by exact project document reads.
Logo Library metadata is loaded as one bounded collection and sorted by name in
the client. Unsplash images remain hosted by Unsplash and store attribution
fields with the project.
