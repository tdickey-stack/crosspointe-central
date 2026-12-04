import { isClosed, packageSummary, partitionReviewDrafts } from "./model.mjs";

const owner = { uid: "preview-owner", name: "Morgan Reed", email: "morgan@example.test", canCreate: true, isAdmin: true, guest: false };
const reviewer = { uid: "preview-reviewer", name: "Jordan Lee", email: "jordan@example.test", canCreate: false, isAdmin: false, guest: true };
const reviewers = [{ name: reviewer.name, email: reviewer.email }, { name: "Casey Brooks", email: "casey@example.test" }];
const time = Date.now();
const date = (days) => new Date(time + days * 86400000).toISOString().slice(0, 10);
const sampleCopy = "There’s room for you this Christmas Eve. Join us for a candlelight service with music, a message of hope, and space to celebrate with the people you love.\n\nDecember 24 at 3:00 and 5:00 PM\nCrossPointe Church\n\nInvite someone to come with you. We’ll save you a seat.";
const photo = "/studio-assets/editorial-opener.jpg";
const sources = [
  { id: "source-care", title: "Care Center volunteer launch", brief: "Create volunteer recruiting materials for the CrossPointe Care Center.", submittedAtMs: time - 172800000, formId: "1138857", submissionId: "preview-1" },
  { id: "source-groups", title: "Spring groups signups", brief: "Build a social graphic and a Church Center landing page for the spring groups signup campaign.", submittedAtMs: time - 345600000, formId: "1138857", submissionId: "preview-2" },
];

function samplePdf() {
  const page = (title, caption) => `0.94 0.91 0.85 rg 0 0 480 600 re f
0.30 0.19 0.13 rg 32 32 416 536 re f
1 0.96 0.87 rg BT /F1 36 Tf 62 425 Td (${title}) Tj 0 -47 Td /F1 23 Tf (Candlelight at CrossPointe) Tj 0 -64 Td /F1 15 Tf (${caption}) Tj ET`;
  const one = page("Christmas Eve", "DECEMBER 24  /  3:00 & 5:00 PM");
  const two = page("You're invited", "Bring your friends and family.");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 600] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${one.length} >>\nstream\n${one}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 600] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    `<< /Length ${two.length} >>\nstream\n${two}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return `data:application/pdf;base64,${btoa(pdf)}`;
}

const assets = {
  keyArt: { id: "keyArt", fileName: "christmas-key-art.jpg", contentType: "image/jpeg", status: "ready", url: photo },
  proof: { id: "proof", fileName: "lobby-poster.pdf", contentType: "application/pdf", status: "ready", url: samplePdf() },
  web: { id: "web", fileName: "landing-screenshot.jpg", contentType: "image/jpeg", status: "ready", url: "/studio-assets/editorial-split.jpg" },
  cut: { id: "cut", fileName: "christmas-teaser.mp4", contentType: "video/mp4", status: "ready", url: "/approvals-preview.mp4", thumbnailUrl: "/studio-assets/editorial-cloud.jpg", duration: 12 },
};

function version(number, { text = "", url = "", assetIds = [] }, sentAtMs = null) {
  return { version: number, text, url, assetIds, assets: assetIds.map(id => assets[id]).filter(Boolean), createdAtMs: Date.now(), sentAtMs };
}
function reviewItem(id, title, type, content, status = "in_review", options = {}) {
  const sent = status === "draft" ? 0 : 1;
  return { id, title, type, reviewers, status, versions: [version(1, content, sent ? time : null)], currentVersion: 1, sentVersion: sent, sendRequested: false, decisions: [], comments: [], ...options };
}
function seedPackage(id, title, brief, status, days, items) {
  return { id, title, brief, status, dueDate: date(days), ownerUid: owner.uid, ownerEmail: owner.email, ownerName: owner.name, createdAtMs: time - (days + 1) * 86400000, updatedAtMs: time - days * 3600000, revision: 1, items };
}
function comment(id, text, anchor, fields = {}) {
  return { id, version: 1, authorName: reviewer.name, authorEmail: reviewer.email, text, anchor, parentId: "", resolved: false, createdAtMs: time - 17250000, ...fields };
}

const initial = [
  seedPackage("christmas-eve", "Christmas Eve campaign", "Review the Christmas Eve campaign assets before we schedule the invitations. Use the same service times and invitation language across all channels.", "in_review", 4, [
    reviewItem("key-art", "Christmas Eve key art", "image", { assetIds: ["keyArt"] }, "in_review", { comments: [
      comment("margin-note", "Can we give the headline a little more breathing room here?", { kind: "pin", x: .31, y: .34, page: 1, assetId: "keyArt" }),
      comment("warm-note", "The warmer palette feels right for the candlelight service.", { kind: "general" }, { id: "warm-note", authorName: "Casey Brooks", authorEmail: "casey@example.test", createdAtMs: time - 11500000 }),
    ] }),
    reviewItem("invite-copy", "Invitation copy", "copy", { text: sampleCopy }),
    reviewItem("poster", "Lobby poster proof", "pdf", { assetIds: ["proof"] }),
    reviewItem("trailer", "Social teaser cut", "video", { assetIds: ["cut"] }),
    reviewItem("landing", "Christmas landing page", "webpage", { url: "https://www.crosspointe.church/", assetIds: ["web"] }, "draft"),
  ]),
  seedPackage("group-launch", "Small Groups launch", "Confirm signup copy and the dates for the next season of Small Groups.", "changes_requested", 7, [
    reviewItem("launch-copy", "Group signup copy", "copy", { text: "Find your people this spring. Signups open Sunday." }, "changes_requested", { decisions: [
      { email: reviewer.email, version: 1, decision: "changes_requested", summary: "Please add the signup deadline.", createdAtMs: time - 86400000 },
    ] }),
  ]),
  seedPackage("new-here", "New Here welcome kit", "Prepare the welcome copy for new families.", "draft", 10, [
    reviewItem("welcome-copy", "Welcome message", "copy", { text: "Welcome to CrossPointe. We’re glad you’re here." }, "draft"),
  ]),
  seedPackage("serve-day", "Serve Day recap", "Final review for Serve Day recap and volunteer thank-you.", "approved", 13, [
    reviewItem("serve-thanks", "Volunteer thank-you", "copy", { text: "Thank you for showing up for our neighbors." }, "approved", { decisions: reviewers.map(person => ({
      email: person.email, version: 1, decision: "approved", summary: "", createdAtMs: time - 172800000,
    })) }),
  ]),
];

const data = new Map(initial.map(pkg => [pkg.id, pkg]));
const watchers = new Map();
const preferences = { email: true, pumble: false, pumbleLinked: true };
const copy = (value) => structuredClone(value);
const notify = (pkg) => {
  pkg.revision++;
  pkg.updatedAtMs = Date.now();
  watchers.get(pkg.id)?.forEach(fn => fn(pkg.revision));
};
function assigned(item, actor) {
  return item.sentVersion > 0 && item.reviewers.some(person => person.email === actor.email);
}
function visible(pkg, actor) {
  if (actor.canCreate) return { package: copy(pkg), canManage: true };
  const items = pkg.items.filter(item => assigned(item, actor)).map(item => ({
    ...item,
    currentVersion: item.sentVersion,
    versions: item.versions.filter(entry => entry.sentAtMs != null),
    decisions: item.decisions.filter(entry => entry.email === actor.email),
    comments: item.comments.filter(entry => entry.version <= item.sentVersion),
  }));
  return { package: copy({ ...pkg, items }), canManage: false };
}
function updateStatuses(pkg) {
  for (const item of pkg.items) {
    if (item.currentVersion !== item.sentVersion) { item.status = "draft"; continue; }
    const decisions = item.reviewers.map(person => [...item.decisions].reverse().find(entry => entry.email === person.email && entry.version === item.currentVersion));
    item.status = decisions.some(entry => entry?.decision === "changes_requested") ? "changes_requested" :
      decisions.every(entry => entry?.decision === "approved") ? "approved" : "in_review";
  }
  pkg.status = pkg.items.length && pkg.items.every(item => item.status === "approved") ? "approved" :
    pkg.items.some(item => item.status === "changes_requested") ? "changes_requested" :
      pkg.items.some(item => item.sentVersion) ? "in_review" : "draft";
}

export function simulateRevision(packageId) {
  const pkg = data.get(packageId);
  if (!pkg || isClosed(pkg)) return false;
  const item = pkg.items.find(item => assigned(item, reviewer));
  if (!item) return false;
  item.currentVersion++;
  const current = item.versions.at(-1);
  item.versions.push({ ...current, version: item.currentVersion, createdAtMs: Date.now(), sentAtMs: Date.now() });
  item.sentVersion = item.currentVersion;
  updateStatuses(pkg);
  notify(pkg);
  return true;
}

export function createPreviewClient(role) {
  const actor = role === "reviewer" ? reviewer : owner;
  return {
    actor,
    async list() {
      return {
        actor, packages: [...data.values()].filter(pkg => actor.canCreate || pkg.items.some(item => assigned(item, actor)))
          .map(pkg => ({ ...packageSummary(visible(pkg, actor).package), assignedToMe: pkg.items.some(item => assigned(item, actor)), canManage: actor.canCreate })),
        preferences: actor.guest ? { email: true, pumble: false, pumbleLinked: false } : copy(preferences),
        sources: actor.canCreate ? copy(sources) : [],
      };
    },
    async get(id) {
      const pkg = data.get(id);
      if (!pkg || (!actor.canCreate && !pkg.items.some(item => assigned(item, actor)))) throw Error("This package is not available for this reviewer.");
      return visible(pkg, actor);
    },
    watch(id, listener) {
      if (!watchers.has(id)) watchers.set(id, new Set());
      watchers.get(id).add(listener);
      return () => watchers.get(id).delete(listener);
    },
    async upload(_packageId, entry, _type, onProgress) {
      const id = entry.previewId || crypto.randomUUID();
      if (!entry.previewId) {
        entry.previewId = id;
        assets[id] = { id, fileName: entry.file.name, contentType: entry.file.type, status: "ready", url: URL.createObjectURL(entry.file) };
      }
      onProgress(1);
      return id;
    },
    async execute(action, fields) {
      let pkg = data.get(fields.packageId);
      const item = pkg?.items.find(candidate => candidate.id === fields.itemId);
      switch (action) {
        case "setPreferences":
          Object.assign(preferences, { email: fields.email, pumble: fields.pumble });
          return { preferences: copy(preferences) };
        case "createPackage": {
          const source = sources.find(candidate => candidate.id === fields.sourceId) || null;
          pkg = { ...seedPackage(crypto.randomUUID(), fields.title, fields.brief, "draft", 0, []), dueDate: fields.dueDate, source };
          data.set(pkg.id, pkg);
          break;
        }
        case "updatePackage":
          Object.assign(pkg, { title: fields.title, brief: fields.brief, dueDate: fields.dueDate });
          break;
        case "saveItem": {
          if (item) {
            Object.assign(item, { title: fields.title, reviewers: fields.reviewers });
            item.currentVersion++;
            item.versions.push(version(item.currentVersion, fields.content));
          } else {
            pkg.items.push(reviewItem(crypto.randomUUID(), fields.title, fields.type, fields.content, "draft", { reviewers: fields.reviewers }));
          }
          updateStatuses(pkg);
          break;
        }
        case "sendItems":
          pkg.items.filter(candidate => fields.itemIds.includes(candidate.id)).forEach(candidate => {
            candidate.sentVersion = candidate.currentVersion;
            candidate.versions.at(-1).sentAtMs = Date.now();
          });
          updateStatuses(pkg);
          break;
        case "comment":
          item.comments.push(comment(crypto.randomUUID(), fields.text, fields.anchor, {
            version: fields.version, authorName: actor.name, authorEmail: actor.email,
            parentId: fields.parentId || "", createdAtMs: Date.now(),
          }));
          break;
        case "resolveComment": {
          const entry = item.comments.find(candidate => candidate.id === fields.commentId);
          entry.resolved = fields.resolved;
          break;
        }
        case "submitReview": {
          const drafts = Object.fromEntries(fields.reviews.map(entry => [entry.itemId, entry]));
          const { ready, stale } = partitionReviewDrafts(pkg, actor, drafts);
          if (stale.length) throw Error("A newer version is available. Check the current version and choose your decision again.");
          for (const entry of ready) {
            const candidate = pkg.items.find(candidate => candidate.id === entry.itemId);
            candidate.decisions.push({ ...entry, email: actor.email, createdAtMs: Date.now() });
          }
          updateStatuses(pkg);
          break;
        }
        case "cancelPackage":
          pkg.status = "canceled";
          break;
        case "reopenPackage":
          pkg.status = pkg.items.some(candidate => candidate.sentVersion) ? "in_review" : "draft";
          for (const candidate of pkg.items) {
            candidate.currentVersion++;
            candidate.versions.push({ ...candidate.versions.at(-1), version: candidate.currentVersion, sentAtMs: null, createdAtMs: Date.now() });
          }
          updateStatuses(pkg);
          break;
        case "retryAsset":
          break;
        default:
          throw Error("That action is unavailable in the preview.");
      }
      notify(pkg);
      return visible(pkg, actor);
    },
  };
}
