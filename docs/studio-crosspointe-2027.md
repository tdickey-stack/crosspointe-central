# 2027 CrossPointe

The collection has one catalog entry and a dedicated tab. Each project remembers 15 editable designs. Switching sets keeps the same topic. Text and layout apply to all four sizes, and each size stores its own crop. Reset restores just the selected design. Special events and existing projects retain their editors.

## Maintaining the collection

- Keep the card order in `src/studio/cp27-model.js` stable. The three sets each use Next Steps, Starting Pointe, Groups, Connection Pointe and New here in that order. Approval item keys include the card index and output format.
- Library images and thumbnails sit in `public/studio-assets/cp27`. Confirm photo releases before publishing that directory. Firebase Hosting makes these assets publicly addressable. User uploads use project-specific Storage paths.
- A document uses template ID `crosspointe-2027` and schema version 1. Firestore validates the active index, format, 15 settings strings and each optional upload path. The client normalizes fields on read. Settings never supply a photo URL. Uploaded images resolve from the separate path.
- Preview, PNG, SVG and the approval snapshot share the same artwork renderer. Approval uses a single selected card and size. The SVG contains the image data and font faces. Install Montserrat and Barlow Condensed if a desktop editor substitutes fonts.

## Verification

Run `npm run build:studio`, `npm run test:studio-client`, `npm run test:studio-backend` and `npm run test:studio-rules`. Keep previously published hashed chunks available for existing sessions.

Use the existing local preview route `/studio.html?preview=1&collection=crosspointe-2027#studio-templates` on localhost. Local preview uses browser storage and cannot submit approvals. Check the signed-in workflow in a test environment before production rollout. Release the matching Firestore rules before making the new Studio build available.
