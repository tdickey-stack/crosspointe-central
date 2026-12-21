# 2027 CrossPointe

The collection has one catalog entry and a dedicated tab. Each project remembers 21 editable designs. Switching sets keeps the same topic. Text and layout apply to all four sizes, and each size stores its own crop. Reset restores just the selected design. Special events and existing projects retain their editors.

## Logo

In **Customize graphic**, use **Logo** to replace the full logo on the current design in all four sizes. Choose **CrossPointe Bug** for the red circle or **Bug · White ink** for a red or dark background. **Art only** hides the logo and copy while keeping your choices. **Reset** restores the original design with **Full logo**.

## Foundations

Use the Foundations filter in the 2027 tab to compare all six graphics. **Foundations** invites people to explore faith together for six weeks. The optional winter shortcut fills the editable invitation field with the planned Wednesdays from Feb 10 to Mar 17, 2027. It leaves custom text alone. Confirm the dates and replace the informational URL with a registration link if one is available before promotion.

**After Foundations** gives participants a private way to ask about continuing as a Pointe Group. It leaves the decision open and makes no promise about a meeting date. Both designs use six strokes for the six weeks. The templates omit location, meeting time and childcare details.

Local shortcut: `/studio.html?preview=1&collection=crosspointe-2027&topic=foundations#studio-templates`.

## Maintaining the collection

- Keep the card order in `src/studio/cp27-model.js` stable. Indices 0–14 keep their original meanings. Indices 15–17 are Foundations and 18–20 are After Foundations in Everyday, Men and Women order. Use `topicRows` for display order and switching sets. Approval item keys include the card index and output format.
- Library images and thumbnails sit in `public/studio-assets/cp27`. Confirm photo releases before publishing that directory. Firebase Hosting makes these assets publicly addressable. User uploads use project-specific Storage paths.
- A document uses template ID `crosspointe-2027` and schema version 1. Firestore validates the active index, format, 21 settings strings and each optional upload path. The client fills in the six new designs when it opens older 15-card projects. Saving upgrades the document. Rules block older clients from truncating upgraded projects. The client normalizes fields on read. Settings never supply a photo URL. Uploaded images resolve from the separate path.
- Preview, PNG, SVG and the approval snapshot share the same artwork renderer. Approval uses a single selected card and size. The SVG contains the image data and font faces. Install Montserrat and Barlow Condensed if a desktop editor substitutes fonts.

## Verification

Run `npm run build:studio`, `npm run test:studio-client`, `npm run test:studio-backend` and `npm run test:studio-rules`. Keep previously published hashed chunks available for existing sessions.

Use the existing local preview route `/studio.html?preview=1&collection=crosspointe-2027#studio-templates` on localhost. Local preview uses browser storage and cannot submit approvals. Check the signed-in workflow in a test environment before production rollout. Release the matching Firestore rules before making the new Studio build available.
