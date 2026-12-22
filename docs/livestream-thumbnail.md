# Sunday YouTube thumbnail

Resi continues scheduling the broadcasts. Central only changes the thumbnail after a matching stream goes live. The approved worship JPEG ships with the functions. No credentials are needed to preview it or save a replacement with automation off.

## One-time setup

1. Enable YouTube Data API v3 for a dedicated OAuth client. Leave the Creative Reporting credentials unchanged. Use an offline authorization flow with the CrossPointe channel owner, selecting channel `UCPwx3EYPO6Urb5LwWuCfWDQ`. Request both `https://www.googleapis.com/auth/youtube.readonly` and `https://www.googleapis.com/auth/youtube.upload`. Confirm the channel can set custom thumbnails.
2. Store the resulting JSON object with keys `client_id`, `client_secret` and `refresh_token` as the latest enabled version of `CENTRAL_YOUTUBE_THUMBNAIL_OAUTH` in Google Secret Manager in the Firebase project. Keep the token out of source control, browser settings and logs. Grant Secret Manager Secret Accessor on this secret to the runtime identity used by `livestreamThumbnailAdmin` and `livestreamThumbnailScheduled`. Check whether other functions share that identity before granting access.
3. Deploy functions and hosting together. In Central Admin → Settings → Livestream Settings, copy the exact recurring titles from Resi. Use one field if both services share a title. Use **Check YouTube access** to verify both permissions and the channel without saving or uploading. Check the image, enable automatic uploads and save. If verification fails, Central saves the thumbnail and titles with automatic uploads off and shows the reason. Correct the issue, check access again and explicitly enable uploads.
4. Verify on YouTube after the first service starts. To pause, uncheck automatic uploads and save. This leaves existing thumbnails unchanged.

## Test on a private stream

1. Start a separate stream with only the YouTube destination set to **Private**. Verify it is live and private in YouTube Studio. An unlisted stream will not qualify.
2. In Central Admin → Settings → Livestream Settings, save any new image first. Click **Test Thumbnail**. Central looks for exactly one live private broadcast on CrossPointe’s channel. No Sunday title or service time is required.
3. Review the title and Studio link. **Upload to private stream** replaces that broadcast’s thumbnail with the saved JPEG. Central checks the channel, privacy, live state, title and ID again before uploading. Keep the stream private until the test ends. Confirm the image in YouTube Studio and end the test at the source.

Testing never starts a broadcast, changes privacy, edits settings or marks a Sunday upload complete. The Sunday scheduler keeps its normal rules. This manual check tests discovery and upload, not the scheduled trigger.

## Matching and recovery

Central checks every minute on Sundays from 8:45–9:30 and 10:15–11:00 a.m. America/Chicago. Each public broadcast must have started within 15 minutes of 9:00 or 10:30 and be at most 15 minutes old. Titles match exactly after trimming outer whitespace. Either title applies to either window. A manually created broadcast with the same channel, time and title is indistinguishable from a Resi broadcast. Use a different title for special services or pause uploads.

A video ID with a successful upload is skipped on future checks. Failed uploads retry up to three total attempts within the eligible period. Ambiguous matches are skipped. If a thumbnail is missing, check the actual YouTube title and start time, then scheduled function logs and channel permissions. Use YouTube Studio for a one-off correction.

Run `node --test test/livestream-thumbnail-*.test.mjs` after installing the functions dependencies. Tests use local fixtures and mocked services.
