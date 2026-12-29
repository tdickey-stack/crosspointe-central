// Central's Team & Permissions editor. Keep existing grants until an explicit edit.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CentralTeam = api;
})(typeof window === "undefined" ? null : window, function () {
  "use strict";
  const icons = {
    add: "M12 5v14M5 12h14",
    x: "m6 6 12 12M6 18 18 6",
    arrow: "m9 6 6 6-6 6",
    back: "m10 5-7 7 7 7M3 12h18",
    down: "m6 9 6 6 6-6",
    check: "M5 12l4 4L19 6",
    moon: "M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z",
    sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m-14.2 0 1.4-1.4M17.7 6.3l1.4-1.4",
    edit: "m4 15-1 6 6-1L21 8l-5-5L4 15Zm9-9 5 5",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
    grid: "M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z",
    people:
      "M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-1a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v1M17 4a4 4 0 0 1 0 8m2 4q3 1 3 5",
    shield: "M12 2 4 5v6q0 7 8 11 8-4 8-11V5l-8-3Zm-4 10 3 3 5-6",
    studio: "m15 4 5 5-9 9-9 4 4-9 9-9Zm0 0 2-2 5 5-2 2M3 21l5-5m3-1a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
    planner: "M3 4h18v17H3zM3 9h18M8 9v8m7-8v6",
    approvals: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7.5 12l3 3 6-7",
    keyword: "M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H11l-6 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm3 6h10m-10 4h6",
    scoreboard: "M2 18l7-7 4 4 9-10M14 5h8v8",
    print: "M6 9V3h12v6M6 17H2v-7c0-1 1-2 2-2h16c1 0 2 1 2 2v7h-4M6 14h12v7H6zM17 11h1",
    reporting: "M3 2v19h18M8 16v-6m5 6V4m5 12V8",
    content: "M3 21V9l9-7 9 7v12h-6v-7H9v7H3Z",
    embeds: "m7 7-5 5 5 5m10-10 5 5-5 5M14 3l-4 18",
    wayfinder: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16 8l-2.5 5.5L8 16l2.5-5.5Z",
  };
  icons.annual = "M3 5h18v16H3ZM3 10h18M7 3v4M17 3v4M8 15l3 3 5-5";
  const tint = [
    ["#ad3223", "#f9e8e6", "#ffad9c", "#4e2c2c"],
    ["#36568d", "#e9edf7", "#a9c8fa", "#2b3854"],
    ["#78509b", "#f1ebf8", "#d4b8fc", "#453455"],
    ["#176d53", "#e6f2ee", "#94d6bf", "#24433b"],
    ["#91511b", "#f9ede4", "#f5c294", "#4a3528"],
    ["#45588b", "#ebedf6", "#bccbf9", "#32384e"],
    ["#00647c", "#e5f0f3", "#92d9ed", "#24454e"],
    ["#943b5b", "#f9e9ef", "#efafc4", "#52313d"],
  ];
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c],
    );
  const icon = (k) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[k] +
    '"/></svg>';
  const palette = (i) => {
    const [a, b, c, d] = tint[i % tint.length];
    return 'style="--ac:light-dark(' + a + "," + c + ");--tint:light-dark(" + b + "," + d + ')"';
  };
  const btn = (act, txt, cl = "action", attr = "") =>
    '<button type="button" data-do="' + act + '" class="' + cl + '" ' + attr + ">" + txt + "</button>";
  const avatar = (m, large = false) =>
    '<span class="avatar ' +
    (large ? "large" : "") +
    '" ' +
    palette(m.color) +
    ' aria-hidden="true">' +
    esc(
      m.name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((x) => x.slice(0, 1))
        .join("")
        .toUpperCase(),
    ) +
    "</span>";
  const apps = {
    content: [
      "Central Content",
      0,
      "Homepage, Sunday, Events and Next Steps",
      {
        Viewer: "Read content in selected sections.",
        Contributor: "Submit changes for someone else to approve.",
        Publisher: "Publish directly in selected sections.",
      },
    ],
    print: [
      "Print Mode",
      6,
      "Printed bulletins and inserts",
      {
        Viewer: "Preview, print and save a PDF of the bulletin.",
        Editor: "Edit and print bulletins, including the Generosity section.",
      },
    ],
    embeds: [
      "Website Embeds",
      6,
      "Events and groups on church websites",
      {Viewer: "Preview website embeds.", Publisher: "Create and publish event and group embeds."},
    ],
    studio: [
      "Studio",
      2,
      "Graphics and documents",
      {
        Viewer: "View projects shared with you.",
        Designer: "Create designs and edit shared projects.",
        "Library Manager": "Design and manage shared logos. Private projects stay private.",
      },
    ],
    planner: [
      "Promotion Planner",
      0,
      "Promotions, requests and briefs",
      {
        Viewer: "View promotion plans and download briefs.",
        Editor: "Manage campaigns, requests, playbooks and schedules.",
      },
    ],
    annual: [
      "Annual Planner",
      1,
      "Ministry calendar and preparation",
      {
        Viewer: "Read the annual calendar and templates.",
        Editor: "Edit the annual plan, templates and settings. Edit and publish Domino calendars.",
      },
    ],
    keyword: [
      "Keyword Manager",
      4,
      "Social replies and sermon links",
      {Viewer: "View keywords, analytics and links.", Editor: "Manage social replies and link Reels."},
    ],
    approvals: [
      "Creative Approvals",
      3,
      "Feedback and sign-off on creative work",
      {
        Sender: "Send work for review and manage your own requests.",
        Manager: "Manage creative reviews across the team.",
      },
    ],
    reporting: [
      "Reporting",
      7,
      "Service and ministry data",
      {
        Viewer: "Read ministry reports and service totals.",
        Reporter: "Enter ministry figures, service totals and giving.",
        Manager: "Manage reports, giving, metrics and all dashboard layouts.",
      },
    ],
    scoreboard: [
      "Scoreboard",
      5,
      "Attendance, giving and ministry trends",
      {
        Viewer: "View attendance, giving totals and ministry trends.",
        "Ministry Editor": "View staff totals and arrange selected ministry boards.",
      },
    ],
    wayfinder: [
      "Wayfinder",
      3,
      "Staff assistant and answer management",
      {User: "Use the staff assistant when enabled.", Manager: "Manage answers, feedback and rollout settings."},
    ],
  };
  const special = {
    reviewer: ["Review content changes", "Approve or reject other people’s proposals in selected sections."],
    briefs: ["Send external briefs", "Email Promotion Planner briefs to people outside Central."],
    push: ["Send push notifications", "Send or schedule messages to Central subscribers."],
    settings: ["Site settings", "Manage Sunday Mode, livestream thumbnails and room display."],
    connections: ["Manage integrations", "Configure service connections, workflows and consent exports."],
    sms: ["Manage SMS keywords", "Create and remove live Clearstream keywords when enabled."],
    team: ["Team administrator", "Invite people and change their access across Central."],
  };

  const content = {
    hub: "Homepage",
    quickLinks: "Quick Links",
    statusBanner: "Status Banner",
    thisSunday: "Sunday",
    events: "Events",
    nextSteps: "Next Steps",
    serveNeeds: "Serve Needs",
    campaigns: "Campaigns",
    resources: "Resources",
  };
  const operations = {settings: "Site settings", roomRules: "Rooms", integrations: "Integrations"};
  const sections = {...content, ...operations};
  const fields = {
    print: "bulletin",
    embeds: "embeds",
    studio: "studio",
    planner: "planner",
    annual: "annualPlanner",
    keyword: "keywordManager",
    approvals: "approvals",
    reporting: "reporting",
    scoreboard: "scoreboard",
    wayfinder: "wayfinder",
  };
  const allKeys = [
    ...Object.keys(sections),
    ...Object.values(fields),
    "reportingFinance",
    "changeRequests",
    "users",
    "roles",
    "pushNotifications",
    "smsKeywords",
  ];
  const levels = ["none", "view", "propose", "edit", "approve", "admin"];
  const edit = (key) => ["edit", "approve", "admin"].includes(key);
  const reviewer = (p) => ["approve", "admin"].includes(p.changeRequests);
  const briefs = (p) => ["approve", "admin"].includes(p.planner);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const roles = {
    content: {Viewer: "view", Contributor: "propose", Publisher: "edit"},
    print: {Viewer: "view", Editor: "edit"},
    embeds: {Viewer: "view", Publisher: "edit"},
    studio: {Viewer: "view", Designer: "edit", "Library Manager": "admin"},
    planner: {Viewer: "view", Editor: "edit"},
    annual: {Viewer: "view", Editor: "edit"},
    keyword: {Viewer: "view", Editor: "edit"},
    approvals: {Sender: "edit", Manager: "admin"},
    reporting: {Viewer: "view", Reporter: "edit", Manager: "admin"},
    scoreboard: {Viewer: "view", "Ministry Editor": "edit"},
    wayfinder: {User: "view", Manager: "admin"},
  };
  const own = (obj, key) => Object.hasOwn(obj, key);
  const level = (value) => (levels.includes(value) ? value : "none");
  const staff = (m) => m.accountType === "staff";
  const isInvite = (m) => m.recordType === "invite";
  const identity = (m) => m.inviteId || m.uid || m.email;
  const name = (m) => m.displayName || m.email || m.uid || "New member";
  const kind = (m) => (staff(m) ? "Staff" : m.accountType === "volunteer" ? "Volunteer" : "Unclassified");
  const status = (m) => (isInvite(m) ? "Invited" : m.active ? "Active" : "Paused");
  const allowed = (value, fallback) => (value !== "none" ? value : fallback);
  const pageKeys = (p) => Object.keys(content).filter((k) => p[k] !== "none");
  const labels = (keys, lookup = sections) => keys.map((k) => lookup[k] || k).join(", ");

  // Resolve legacy inheritance once, before an edit can change its source.
  function member(row = {}) {
    const raw = row.pageAccess || {};
    const p = Object.fromEntries(allKeys.map((k) => [k, level(raw[k])]));
    for (const k of [
      "studio",
      "bulletin",
      "integrations",
      "embeds",
      "hub",
      "resources",
      "nextSteps",
      "campaigns",
      "serveNeeds",
      "thisSunday",
      "roomRules",
      "users",
    ]) {
      if (!own(raw, k)) p[k] = p.settings;
    }
    if (!own(raw, "planner")) p.planner = p.studio;
    if (!own(raw, "annualPlanner")) p.annualPlanner = p.planner;
    if (!own(raw, "keywordManager")) p.keywordManager = p.planner;
    if (!own(raw, "pushNotifications") && p.settings === "admin") p.pushNotifications = "admin";
    if (!own(raw, "smsKeywords") && p.integrations === "admin" && edit(p.keywordManager)) p.smsKeywords = "admin";
    if (staff(row)) {
      p.scoreboard = allowed(p.scoreboard, "view");
      p.reportingFinance = allowed(p.reportingFinance, "view");
    }
    return {
      // A few older profiles can distinguish the homepage and its Sunday panel.
      legacyHome:
        !own(raw, "hub") && own(raw, "sundaySettings") && level(raw.sundaySettings) !== p.settings
          ? {home: p.hub, sunday: raw.sundaySettings}
          : null,
      uid: row.uid || "",
      inviteId: row.inviteId || "",
      recordType: row.recordType || "user",
      displayName: row.displayName || "",
      email: row.email || "",
      photoUrl: row.photoUrl || "",
      active: row.active !== false,
      accountType: row.accountType || null,
      scoreboardMinistries: Array.isArray(row.scoreboardMinistries) ? [...row.scoreboardMinistries] : [],
      reviewSections: Array.isArray(row.reviewSections) ? [...row.reviewSections] : null,
      inviteStatus: row.inviteStatus || "",
      inviteExpiresAt: row.inviteExpiresAt || "",
      pageAccess: p,
    };
  }
  function payload(m) {
    const {
      uid,
      inviteId,
      displayName,
      email,
      active,
      accountType,
      scoreboardMinistries,
      reviewSections,
      pageAccess,
    } = m;
    const access = {...pageAccess};
    if (m.legacyHome && access.hub === m.legacyHome.home) {
      delete access.hub;
      access.sundaySettings = m.legacyHome.sunday;
    }
    return {
      uid,
      inviteId,
      displayName,
      email,
      active,
      accountType,
      scoreboardMinistries,
      reviewSections,
      pageAccess: access,
    };
  }
  function contentRole(v) {
    return edit(v) ? "Publisher" : v === "propose" ? "Contributor" : v === "view" ? "Viewer" : "";
  }
  function role(m, k) {
    const p = m.pageAccess;
    if (k === "content") {
      const unique = new Set(pageKeys(p).map((key) => contentRole(p[key])));
      return unique.size > 1 ? "Custom" : [...unique][0] || "";
    }
    const v = p[fields[k]];
    if (v === "none") return "";
    switch (k) {
      case "studio":
        return v === "admin" ? "Library Manager" : v === "view" ? "Viewer" : "Designer";
      case "annual":
      case "planner":
        return v === "view" ? "Viewer" : "Editor";
      case "approvals":
        return v === "admin" ? "Manager" : edit(v) ? "Sender" : "Reviewer";
      case "reporting":
        return v === "admin" ? "Manager" : edit(v) ? "Reporter" : "Viewer";
      case "scoreboard":
        return edit(v) && m.scoreboardMinistries.length ? "Ministry Editor" : "Viewer";
      case "wayfinder":
        return v === "admin" ? "Manager" : "User";
      case "embeds":
        return edit(v) ? "Publisher" : "Viewer";
      default:
        return edit(v) ? "Editor" : "Viewer";
    }
  }
  const grants = (m) => Object.keys(apps).filter((k) => role(m, k));
  function scope(m, k) {
    const p = m.pageAccess;
    if (k === "content")
      return role(m, k) === "Custom"
        ? pageKeys(p)
            .map((key) => content[key] + " · " + contentRole(p[key]))
            .join(", ")
        : labels(pageKeys(p));
    if (k === "scoreboard" && edit(p.scoreboard)) return m.scoreboardMinistries.join(", ");
    return "";
  }
  function explain(m, k) {
    const p = m.pageAccess;
    if (k === "content" && role(m, k) === "Custom") return "Different roles by section.";
    if (k === "annual" && p.annualPlanner === "propose")
      return "Edit the annual plan and save Domino drafts. Publishing requires full Editor access.";
    if (k === "planner" && briefs(p)) return "Edit promotions and email external briefs.";
    if (k === "keyword" && p.smsKeywords === "admin" && p.integrations === "admin" && edit(p.keywordManager))
      return "Manage replies, Reels and SMS keywords when enabled.";
    if (k === "scoreboard") {
      if (p.reporting === "admin") return "Reporting Manager can arrange all ministry boards and Whole Church.";
      if (p.reportingFinance === "none") return "View trends without giving totals.";
      if (staff(m) && role(m, k) === "Viewer") return "Includes attendance and giving totals for all staff.";
    }
    if (k === "reporting" && edit(p.reporting) && !edit(p.reportingFinance))
      return "Enter ministry figures. Giving entry is disabled.";
    return apps[k][3][role(m, k)] || "Review creative work assigned to you.";
  }
  function responsibilities(m) {
    const p = m.pageAccess;
    const list = [];
    if (reviewer(p) && m.reviewSections?.length !== 0)
      list.push("Review changes" + (m.reviewSections ? " · " + labels(m.reviewSections) : " · All sections"));
    else if (p.changeRequests !== "none") list.push("Read change inbox");
    if (briefs(p)) list.push(special.briefs[0]);
    if (p.pushNotifications === "admin") list.push(special.push[0]);
    for (const key of Object.keys(operations)) {
      if (p[key] !== "none")
        list.push(operations[key] + " · " + (p[key] === "admin" ? "Manager" : contentRole(p[key])));
    }
    if (p.smsKeywords === "admin" && p.integrations === "admin" && edit(p.keywordManager))
      list.push(special.sms[0]);
    if (p.users === "admin") list.push(special.team[0]);
    else if (p.roles === "admin" || p.roles === "approve") list.push("Read role and audit records");
    return list;
  }
  function setAccount(m, type) {
    const p = m.pageAccess;
    if (type === "staff") {
      p.scoreboard = allowed(p.scoreboard, "view");
      p.reportingFinance = allowed(p.reportingFinance, "view");
    } else if (staff(m)) {
      if (p.scoreboard === "view") p.scoreboard = "none";
      if (p.scoreboard === "none" && p.reporting === "none") p.reportingFinance = "none";
    }
    m.accountType = type;
  }
  function assign(m, k, choice, targets = []) {
    const p = m.pageAccess;
    if (k === "content") {
      for (const key of Object.keys(content)) {
        if (!targets.includes(key)) p[key] = "none";
        else if (choice && choice !== contentRole(p[key])) p[key] = roles.content[choice];
      }
      return;
    }
    if (k === "scoreboard" && !choice && staff(m)) throw Error("Staff always have Scoreboard access.");
    if (role(m, k) === choice) {
      if (choice === "Ministry Editor") m.scoreboardMinistries = targets;
      return;
    }
    p[fields[k]] = roles[k][choice] || "none";
    if (k === "scoreboard") m.scoreboardMinistries = choice === "Ministry Editor" ? targets : [];
    if (k === "reporting" || k === "scoreboard") {
      if (k === "reporting" && edit(p.reporting)) p.reportingFinance = p.reporting;
      else if (k === "reporting" || !edit(p.reportingFinance)) {
        p.reportingFinance = staff(m) || p.scoreboard !== "none" ? "view" : "none";
      }
    }
    if (k === "keyword" && !edit(p.keywordManager)) p.smsKeywords = "none";
  }
  function changes(before, after) {
    const prior = before || member();
    const result = [];
    const add = (label, a, b) => {
      if (a !== b) result.push([label, a || "Off", b || "Off"]);
    };
    if (!before) result.push(["Invitation", "", name(after) + " · " + after.email]);
    else {
      add("Name", before.displayName, after.displayName);
      add("Email", before.email, after.email);
      add("Status", status(before), status(after));
    }
    add("Account type", before ? kind(before) : "", kind(after));
    for (const k of Object.keys(apps)) {
      const label = (m) => [role(m, k), scope(m, k)].filter(Boolean).join(" · ");
      add(apps[k][0], label(prior), label(after));
    }
    const finance = (m) =>
      edit(m.pageAccess.reportingFinance) && edit(m.pageAccess.reporting)
        ? "Enter totals"
        : m.pageAccess.reportingFinance !== "none"
          ? "View totals"
          : "Off";
    add("Giving", finance(prior), finance(after));
    if (prior.legacyHome && prior.pageAccess.hub !== after.pageAccess.hub) {
      add("Homepage Sunday panel", contentRole(prior.legacyHome.sunday), contentRole(after.pageAccess.hub));
    }
    add("Administration", responsibilities(prior).join(", "), responsibilities(after).join(", "));
    return result;
  }

  const tile = (k) => '<span class="tile" ' + palette(apps[k][1]) + ">" + icon(k) + "</span>";
  const back = (action, title) => btn(action, icon("back") + esc(title), "back");
  const empty = (msg) => '<div class="empty muted">' + esc(msg) + "</div>";
  const hint = (msg) => '<div class="hint">' + esc(msg) + "</div>";
  function portrait(m, i, large = false) {
    const fallback = avatar({name: name(m), color: i + 1}, large);
    if (!/^https:\/\//i.test(m.photoUrl)) return fallback;
    return fallback.replace(
      "</span>",
      '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="' + esc(m.photoUrl) + '"></span>',
    );
  }
  const heading = (text, sub, mark = "") =>
    '<div class="row drawerhead">' +
    mark +
    '<div class="fill"><h2>' +
    esc(text) +
    '</h2><p class="muted">' +
    esc(sub) +
    "</p></div></div>";
  const foot = (...actions) => '<div class="foot">' + actions.join("") + "</div>";
  const option = (group, key, title, desc, on, disabled = false, type = "checkbox") =>
    '<label class="option"><input type="' +
    type +
    '" name="' +
    group +
    '" value="' +
    esc(key) +
    '"' +
    (on ? " checked" : "") +
    (disabled ? " disabled" : "") +
    "><span><strong>" +
    esc(title) +
    '</strong><span class="muted">' +
    esc(desc) +
    "</span></span></label>";
  function boxes(group, items, values) {
    return (
      '<div class="roundchoices">' +
      Object.entries(items)
        .map(
          ([key, title]) =>
            '<label class="check"><input type="checkbox" name="' +
            group +
            '" value="' +
            esc(key) +
            '" ' +
            (values.includes(key) ? "checked" : "") +
            ">" +
            esc(title) +
            "</label>",
        )
        .join("") +
      "</div>"
    );
  }
  function select(group, title, items, value) {
    return (
      '<label class="field">' +
      esc(title) +
      '<select name="' +
      group +
      '">' +
      Object.entries(items)
        .map(
          ([key, label]) =>
            '<option value="' +
            esc(key) +
            '"' +
            (key === value ? " selected" : "") +
            ">" +
            esc(label) +
            "</option>",
        )
        .join("") +
      "</select></label>"
    );
  }
  const ministries = ["Worship", "Groups", "Kids", "Students", "Guest Services", "Outreach"];
  const tips = {
    print: "Print Mode is separate from Sunday.",
    planner: "Emailing external briefs requires separate access under Administration.",
    annual: "Annual Planner does not grant access to promotions or keywords.",
    keyword: "Manage SMS separately under Administration.",
    reporting:
      "A Manager can arrange every board, including Whole Church. Changing this role also changes giving entry.",
    scoreboard: "Giving entry and Whole Church layout changes are controlled by Reporting.",
    approvals: "Reviewers can also be invited to individual projects.",
    content: "Choose only the sections this person needs. Review other people’s proposals under Administration.",
  };
  function create({uid, load, save, remove}) {
    // Hosting previews and main share the same API. A previous-version
    // handler would silently drop the independent Annual Planner field.
    let readOnly = true;
    const element = document.createElement("section");
    element.id = "cp-team-27";
    element.setAttribute("aria-label", "Team and permissions");
    let rows = [],
      current = -1,
      draft,
      byApp = false,
      app = "content",
      list = true;
    let pending = false,
      query = "",
      screen = "home",
      picked = "",
      fromCatalog = false;
    let message = "",
      busy = false,
      editing = false,
      failure = "",
      nextAction;
    const original = () => rows[current];
    const self = () => !!draft && !!draft.uid && draft.uid === uid && !isInvite(draft);
    const changed = () => !!draft && (!original() || changes(original(), draft).length > 0);
    const dirty = () => editing || changed();
    const get = (selector) => element.querySelector(selector);
    const value = (field) => get('[name="' + field + '"]')?.value || "";
    const checked = (field) =>
      [...element.querySelectorAll('[name="' + field + '"]:checked')].map((input) => input.value);
    const chosen = (field) => checked(field)[0] || "";
    const change = (state, showList = false) => {
      screen = state;
      list = showList;
      editing = false;
      failure = "";
      message = "";
    };
    function choose(i, showList = false) {
      current = i;
      draft = rows[i] ? clone(rows[i]) : null;
      if (draft) pending = isInvite(draft);
      byApp = false;
      change("home", showList || !draft);
    }
    const active = (key) => rows.map((m, i) => ({m, i})).filter(({m}) => status(m) === "Active" && role(m, key));
    function roster() {
      return (
        rows
          .map((m, i) => ({m, i}))
          .filter(
            ({m}) =>
              isInvite(m) === pending && (name(m) + " " + m.email).toLowerCase().includes(query.toLowerCase()),
          )
          .map(({m, i}) => {
            const count = grants(m).length;
            const tag = !m.active ? "Paused" : isInvite(m) && m.inviteStatus === "expired" ? "Expired" : kind(m);
            return btn(
              "person:" + i,
              portrait(m, i) +
                '<span class="fill"><strong>' +
                esc(name(m)) +
                '</strong><span class="muted">' +
                tag +
                " · " +
                count +
                (count === 1 ? " app" : " apps") +
                "</span></span>" +
                (current === i ? icon("arrow") : ""),
              "person",
              'aria-current="' + (current === i) + '"',
            );
          })
          .join("") ||
        empty(query ? "No matching people." : pending ? "No pending invitations." : "No team members.")
      );
    }
    function rail() {
      if (byApp)
        return (
          '<div class="mini minilabel">Central apps</div>' +
          Object.keys(apps)
            .map((k) =>
              btn(
                "app:" + k,
                tile(k) +
                  '<span class="fill">' +
                  apps[k][0] +
                  '</span><span class="counter">' +
                  active(k).length +
                  "</span>",
                "person",
                'aria-current="' + (app === k) + '"',
              ),
            )
            .join("")
        );
      const tab = (target, title) =>
        btn(
          "tab:" + target,
          title + '<span class="counter">' + rows.filter((m) => isInvite(m) === target).length + "</span>",
          "",
          'aria-pressed="' + (pending === target) + '"',
        );
      return (
        '<div class="row tabs">' +
        tab(false, "Team") +
        tab(true, "Invites") +
        '</div><label class="row find">' +
        icon("search") +
        '<input type="search" id="ct-find" aria-label="Find a person" placeholder="Find a person" value="' +
        esc(query) +
        '"></label><div class="roster" id="ct-roster">' +
        roster() +
        "</div>"
      );
    }
    function appDetail() {
      const people = active(app);
      return (
        heading(apps[app][0], apps[app][2], tile(app)) +
        (app === "scoreboard"
          ? hint("Staff can view attendance and giving totals. Reporting controls who enters figures.")
          : "") +
        '<div><div class="mini">Active members · ' +
        people.length +
        "</div>" +
        (people
          .map(({m, i}) =>
            btn(
              "person:" + i,
              portrait(m, i) +
                '<span class="fill long"><strong>' +
                esc(name(m)) +
                '</strong><span class="muted">' +
                esc([role(m, app), scope(m, app)].filter(Boolean).join(" · ")) +
                "</span></span>" +
                icon("arrow"),
              "pick-app",
            ),
          )
          .join("") || empty("No active team members have this app.")) +
        '</div><div><div class="mini">Roles</div>' +
        Object.entries(apps[app][3])
          .map(([r, d]) => '<div class="change"><strong>' + r + "</strong><span>" + d + "</span></div>")
          .join("") +
        "</div>"
      );
    }
    function home() {
      if (!draft) return empty(pending ? "No invitation selected." : "Choose a team member or invite someone.");
      const m = draft;
      const extras = responsibilities(m);
      const badge = current < 0 ? "Draft invite" : status(m);
      const rowsHtml = grants(m)
        .map((k) => {
          const selected = role(m, k);
          const target = scope(m, k);
          return (
            '<div class="app">' +
            tile(k) +
            '<div class="fill copy"><div class="heading-grid appname">' +
            apps[k][0] +
            (k === "scoreboard" && staff(m) ? '<span class="inherited">Staff</span>' : "") +
            '</div><div class="muted">' +
            esc(explain(m, k)) +
            "</div>" +
            (target ? '<div class="red muted">' + esc(target) + "</div>" : "") +
            "</div>" +
            btn(
              "role:" + k,
              esc(selected) + icon("down"),
              "action rolepick",
              'aria-label="' + apps[k][0] + " role, " + esc(selected) + '"',
            ) +
            "</div>"
          );
        })
        .join("");
      return (
        '<div class="row identity">' +
        portrait(m, current, true) +
        '<div class="fill"><div class="row title"><h2>' +
        esc(name(m)) +
        '</h2><span class="flag ' +
        (isInvite(m) ? "pending" : m.active ? "" : "paused") +
        '">' +
        badge +
        '</span></div><div class="muted contact"><span>' +
        esc(m.email) +
        "</span><span>· " +
        kind(m) +
        "</span></div></div>" +
        btn(
          "edit",
          icon("edit") + '<span class="hide-sm">Edit</span>',
          "action edit",
          'aria-label="Edit profile"',
        ) +
        "</div>" +
        (!m.active ? hint("Access is paused. Roles are saved for reactivation.") : "") +
        (isInvite(m) && m.inviteExpiresAt
          ? '<div class="muted sub">Invitation ' +
            esc(m.inviteStatus || "pending") +
            " · Expires " +
            esc(m.inviteExpiresAt) +
            "</div>"
          : "") +
        '<div class="row between section-head"><h3>App access</h3>' +
        (grants(m).length < Object.keys(apps).length ? btn("add", icon("add") + "Add app") : "") +
        "</div>" +
        (rowsHtml || empty("No apps assigned. Choose Add app to get started.")) +
        btn(
          "admin",
          icon("shield") +
            'Administration<span class="muted">' +
            (extras.length ? extras.length + " assigned" : "No access") +
            "</span>" +
            icon("arrow"),
          "adminrow",
        ) +
        (extras.length ? '<div class="muted">' + esc(extras.join(" · ")) + "</div>" : "") +
        (changed()
          ? foot(
              btn("discard", current < 0 ? "Cancel" : "Discard", "plain"),
              btn("review", current < 0 ? "Review invitation" : "Review changes", "primary"),
            )
          : isInvite(m)
            ? foot(btn("remove", "Cancel invitation", "danger"), btn("resend", "Resend invite"))
            : "")
      );
    }
    function catalog() {
      return (
        back("home", name(draft)) +
        heading("Add app", "Choose an app for " + name(draft) + ".") +
        "<div>" +
        Object.keys(apps)
          .filter((k) => !role(draft, k))
          .map((k) =>
            btn(
              "new:" + k,
              tile(k) +
                '<span class="fill"><strong>' +
                apps[k][0] +
                '</strong><span class="muted">' +
                apps[k][2] +
                "</span></span>" +
                icon("arrow"),
              "pick-app",
            ),
          )
          .join("") +
        "</div>"
      );
    }
    function editRole() {
      const k = picked,
        base = role(draft, k),
        inherited = k === "scoreboard" && staff(draft);
      const targets = draft.scoreboardMinistries;
      const opts = Object.entries(apps[k][3])
        .map(([r, d]) =>
          option(
            "role",
            r,
            r + (inherited && r === "Viewer" ? " · Included with staff" : ""),
            d,
            r === base,
            false,
            "radio",
          ),
        )
        .join("");
      const contentScope =
        k === "content"
          ? '<div class="stack"><strong>Content sections</strong>' +
            boxes("scope", content, pageKeys(draft.pageAccess)) +
            (base === "Custom"
              ? hint("Currently mixed. Choosing a role applies it to all checked sections.")
              : "") +
            "</div>"
          : "";
      const boardScope =
        k === "scoreboard"
          ? '<div id="ct-boards" class="stack" ' +
            (base === "Ministry Editor" ? "" : "hidden") +
            "><strong>Ministry boards</strong>" +
            boxes("boards", Object.fromEntries(ministries.map((s) => [s, s])), targets) +
            '<label class="field">Other board names, separated by commas<input name="other" value="' +
            esc(targets.filter((s) => !ministries.includes(s)).join(", ")) +
            '"></label></div>'
          : "";
      return (
        back(fromCatalog ? "add" : "home", fromCatalog ? "Available apps" : name(draft)) +
        heading(apps[k][0], name(draft) + " · " + (base ? "Update role" : "New app"), tile(k)) +
        '<div class="choices">' +
        opts +
        "</div>" +
        contentScope +
        boardScope +
        (tips[k] ? hint(tips[k]) : "") +
        foot(
          base && !inherited ? btn("drop", "Remove app", "danger") : "",
          btn("home", "Cancel", "plain"),
          btn("apply", base ? "Apply role" : "Add app", "primary"),
        )
      );
    }

    function administration() {
      const m = draft,
        p = m.pageAccess,
        reviews = reviewer(p) && m.reviewSections?.length !== 0;
      const toggle = (k, isOn, note, locked = false) =>
        option("extra", k, special[k][0], note || special[k][1], isOn, locked);
      const inbox = reviews ? "approve" : p.changeRequests === "none" ? "none" : "view";
      const ops = {
        none: "Off",
        view: "Viewer",
        propose: "Contributor",
        edit: "Publisher",
        approve: "Publisher",
        admin: "Manager",
      };
      const site = Object.entries(operations)
        .map(([key, title]) => {
          const choices = {...ops};
          if (p[key] !== "approve") delete choices.approve;
          else delete choices.edit;
          return select(key, title, choices, p[key]);
        })
        .join("");
      return (
        back("home", name(m)) +
        heading("Administration", "Additional responsibilities for " + name(m) + ".") +
        select("inbox", "Change Requests", {none: "Off", view: "Read inbox", approve: "Review changes"}, inbox) +
        '<div id="ct-review" class="stack" ' +
        (reviews ? "" : "hidden") +
        "><strong>Review sections</strong>" +
        hint("Reviewers can read the inbox. They can approve or reject only the sections selected here.") +
        boxes("review", sections, m.reviewSections ?? (reviews ? Object.keys(sections) : [])) +
        "</div>" +
        '<div class="scope">' +
        site +
        "</div>" +
        hint(
          "Contributors submit changes. Publishers can publish directly. Integration managers can configure connections and export consent.",
        ) +
        '<div class="choices">' +
        toggle(
          "briefs",
          briefs(p),
          role(m, "planner") !== "Editor" ? "Requires Promotion Planner Editor." : "",
          role(m, "planner") !== "Editor",
        ) +
        toggle("push", p.pushNotifications === "admin") +
        toggle(
          "sms",
          p.smsKeywords === "admin" && edit(p.keywordManager) && p.integrations === "admin",
          "Requires Keyword Manager Editor, Integrations Manager and SMS creation enabled.",
          !edit(p.keywordManager) || p.integrations !== "admin",
        ) +
        toggle(
          "team",
          p.users === "admin",
          self() ? "You must keep your own team administrator access." : "",
          self(),
        ) +
        "</div>" +
        foot(btn("home", "Cancel", "plain"), btn("extras", "Apply access", "primary"))
      );
    }
    function account() {
      const m = draft,
        adding = screen === "invite";
      const type = (key, title, desc) => option("kind", key, title, desc, m.accountType === key, false, "radio");
      return (
        back(adding ? "discard" : "home", adding ? "Team" : name(m)) +
        heading(
          adding ? "Invite team member" : "Edit profile",
          adding ? "Outside email addresses are supported. Choose apps before sending." : name(m),
        ) +
        '<div class="pair"><label class="field">Display name<input name="displayName" autocomplete="off" maxlength="100" value="' +
        esc(m.displayName) +
        '"></label><label class="field">Email<input name="email" type="email" required maxlength="254" value="' +
        esc(m.email) +
        '" ' +
        (self() ? "readonly" : "") +
        "></label></div>" +
        '<div class="choices"><h3>Account type</h3>' +
        type("staff", "Staff", "Includes Scoreboard with attendance and giving totals.") +
        type("volunteer", "Volunteer", "Only the apps you assign. No automatic Scoreboard access.") +
        (!m.accountType
          ? hint("This account predates staff and volunteer types. Leave both unchecked to keep existing access.")
          : "") +
        "</div>" +
        (!isInvite(m)
          ? '<label class="check"><input type="checkbox" name="active" ' +
            (m.active ? "checked" : "") +
            (self() ? " disabled" : "") +
            ">Active account</label>"
          : "") +
        foot(
          !adding && current >= 0 && !self()
            ? btn("remove", isInvite(m) ? "Cancel invitation" : "Remove access", "danger")
            : "",
          btn(adding ? "discard" : "home", "Cancel", "plain"),
          btn("profile", adding ? "Choose apps" : "Apply profile", "primary"),
        )
      );
    }
    function summary() {
      const invite = isInvite(draft),
        adding = current < 0;
      const action = adding ? "Send invitation" : invite ? "Save and resend" : "Save changes";
      return (
        back("home", name(draft)) +
        heading(adding ? "Review invitation" : "Review changes", name(draft) + " · " + draft.email) +
        "<div>" +
        changes(original(), draft)
          .map(
            ([key, before, after]) =>
              '<div class="change"><strong>' +
              esc(key) +
              "</strong><span>" +
              (before ? esc(before) + " → " : "") +
              esc(after) +
              "</span></div>",
          )
          .join("") +
        "</div>" +
        hint(
          readOnly
            ? "Preview only. No changes can be saved."
            : invite
              ? "Saving sends an invitation by email. Changes apply to the shared Central account."
              : "Saving updates access across all Central sites that share this account.",
        ) +
        foot(btn("home", "Back", "plain"), btn("save", action, "primary"))
      );
    }
    function confirm() {
      const discard = screen === "confirm",
        cancel = isInvite(draft);
      const action = discard ? "Discard changes" : cancel ? "Cancel invitation" : "Remove access";
      return (
        heading(
          action + "?",
          discard
            ? "Unsaved changes will be lost."
            : cancel
              ? "The invitation for " + name(draft) + " will no longer work."
              : name(draft) + " will lose access to Central. Their sign-in account will remain.",
        ) +
        foot(
          btn("home", discard ? "Keep editing" : "Go back", "plain"),
          btn(discard ? "leave" : "delete", action, "primary"),
        )
      );
    }
    function render(move = true) {
      const views = {
        home,
        account,
        invite: account,
        catalog,
        role: editRole,
        admin: administration,
        summary,
        confirm,
        remove: confirm,
      };
      const panel = byApp ? appDetail() : views[screen]();
      element.innerHTML =
        '<div class="row between pagehead">' +
        btn("switch", icon(byApp ? "people" : "grid") + (byApp ? "By person" : "By app")) +
        btn(
          "invite",
          icon("add") + '<span>Invite<span class="invite-more"> member</span></span>',
          "primary",
          'aria-label="Invite member"',
        ) +
        "</div>" +
        (message ? '<div class="feedback alert" role="status">' + icon("check") + esc(message) + "</div>" : "") +
        (readOnly
          ? hint(
              "Preview only. The connected server still combines both planners. Saving and sending invitations are disabled until it supports separate roles.",
            )
          : "") +
        '<div class="board ' +
        (byApp ? "apps-board " : "") +
        (list ? "listing" : "") +
        '"><aside class="rail" aria-label="' +
        (byApp ? "Apps" : "Team directory") +
        '">' +
        rail() +
        "</aside>" +
        '<section tabindex="-1" class="profile" aria-label="' +
        (byApp ? "App access" : "Member access") +
        '">' +
        (byApp || screen === "home"
          ? btn("list", icon("back") + (byApp ? "All apps" : "All people"), "mobile back")
          : "") +
        '<div class="' +
        (move ? "enter " : "") +
        (byApp || screen !== "home" ? "detail" : "") +
        '">' +
        panel +
        '</div><div class="red error" id="ct-error" role="alert" hidden></div></section></div>';
      if (readOnly) {
        for (const action of ["save", "resend", "delete"]) {
          const button = get('[data-do="' + action + '"]');
          if (button) button.disabled = true;
        }
      }
      if (failure) error(failure);
      if (move) {
        const target = list && get(".rail").offsetWidth ? get(".rail button") : get(".profile");
        target?.focus({preventScroll: true});
        if (target && target.getBoundingClientRect().top < 80) target.scrollIntoView({block: "start"});
      }
    }
    function error(text) {
      failure = text;
      const out = get("#ct-error");
      if (out) {
        out.textContent = text;
        out.hidden = false;
        out.scrollIntoView({block: "nearest"});
      }
    }
    function navigate(action) {
      if (!dirty()) return action();
      nextAction = action;
      change("confirm");
    }
    async function refresh(target, notice = "") {
      busy = true;
      element.innerHTML = '<div class="hint" role="status">Loading team members and invitations…</div>';
      try {
        const result = await load();
        readOnly = !(result.permissionsVersion >= 2);
        rows = result.items.map(member).sort((a, b) => name(a).localeCompare(name(b)));
        const hit = target ? rows.findIndex((m) => identity(m) === target || m.email === target) : -1;
        choose(hit >= 0 ? hit : rows.findIndex((m) => !isInvite(m)), hit < 0);
        message = notice;
        render(false);
      } catch (e) {
        element.innerHTML =
          '<div class="stack">' +
          (notice ? hint(notice) : "") +
          '<p role="alert">' +
          esc(e.message || "Could not load your team.") +
          "</p>" +
          btn("retry", "Reload team") +
          "</div>";
      } finally {
        busy = false;
      }
    }
    async function commit(deleting = false) {
      if (busy || readOnly) return;
      if (self() && (deleting || !draft.active || draft.pageAccess.users !== "admin")) {
        return error("Keep your own account active with team administrator access.");
      }
      if (!deleting && draft.active && !allKeys.some((key) => draft.pageAccess[key] !== "none")) {
        return error("Choose at least one app or responsibility before saving.");
      }
      busy = true;
      const button = get(".foot .primary") || get(".foot button:last-child");
      const oldText = button?.textContent;
      if (button) {
        button.textContent = deleting ? "Removing…" : "Saving…";
        button.disabled = true;
      }
      element.setAttribute("aria-busy", "true");
      try {
        const result = deleting
          ? await remove({
              uid: draft.uid,
              inviteId: draft.inviteId,
              email: draft.email,
              recordType: draft.recordType,
            })
          : await save(payload(draft));
        const target = deleting ? "" : result?.inviteId || result?.uid || draft.email;
        draft = null;
        query = "";
        await refresh(target, result?.message || (deleting ? "Access removed." : "Saved."));
      } catch (e) {
        if (button) {
          button.textContent = oldText;
          button.disabled = false;
        }
        error(e.message || "Could not save changes.");
      } finally {
        element.removeAttribute("aria-busy");
        busy = false;
      }
    }

    function applyExtras() {
      const p = draft.pageAccess;
      const extras = checked("extra");
      const inbox = value("inbox"),
        reviews = checked("review");
      if (draft.legacyHome && value("settings") !== p.settings && draft.legacyHome.home === p.hub) {
        return error(
          "This older profile has a separate Sunday panel role. Set its Homepage access before changing site settings.",
        );
      }
      if (inbox === "approve" && !reviews.length) return error("Choose at least one review section.");
      // Empty review scope on a legacy reviewer means inbox only. Preserve it
      // during unrelated edits, and never broaden a list to future sections.
      const keepInbox =
        inbox === "view" && p.changeRequests !== "none" && (!reviewer(p) || draft.reviewSections?.length === 0);
      if (!keepInbox) {
        if (!(reviewer(p) && inbox === "approve")) p.changeRequests = inbox;
        const wasGlobal =
          original() &&
          reviewer(original().pageAccess) &&
          original().reviewSections == null &&
          reviews.length === Object.keys(sections).length;
        draft.reviewSections = inbox !== "approve" || wasGlobal ? null : reviews;
      }
      for (const key of Object.keys(operations)) p[key] = value(key);
      if (extras.includes("briefs")) p.planner = briefs(p) ? p.planner : "approve";
      else if (briefs(p)) p.planner = "edit";
      p.pushNotifications = extras.includes("push") ? "admin" : "none";
      p.smsKeywords =
        extras.includes("sms") && edit(p.keywordManager) && p.integrations === "admin" ? "admin" : "none";
      if (extras.includes("team") !== (p.users === "admin")) {
        p.users = p.roles = extras.includes("team") ? "admin" : "none";
      }
      change("home");
      return true;
    }
    function click(event) {
      const button = event.target.closest("[data-do]");
      if (!button || busy) return;
      event.preventDefault();
      const [op, key] = button.dataset.do.split(":");
      switch (op) {
        case "retry":
          return refresh();
        case "person":
          navigate(() => choose(Number(key)));
          break;
        case "tab":
          navigate(() => {
            pending = key === "true";
            query = "";
            choose(
              rows.findIndex((m) => isInvite(m) === pending),
              true,
            );
          });
          break;
        case "switch":
          navigate(() => {
            if (byApp) choose(current >= 0 ? current : rows.findIndex((m) => !isInvite(m)), true);
            else {
              choose(current);
              byApp = true;
              list = true;
            }
          });
          break;
        case "app":
          app = key;
          list = false;
          break;
        case "list":
          list = true;
          break;
        case "invite":
          navigate(() => {
            choose(-1);
            pending = true;
            draft = member({recordType: "invite", accountType: "volunteer"});
            change("invite");
          });
          break;
        case "edit":
          change("account");
          break;
        case "profile": {
          const email = value("email").trim().toLowerCase();
          if (!email || !get('[name="email"]').checkValidity()) return error("Enter a valid email address.");
          if (rows.some((m, i) => i !== current && m.email.toLowerCase() === email)) {
            return error("This email is already on the team or has a pending invitation.");
          }
          draft.displayName = value("displayName").trim();
          draft.email = email;
          if (!isInvite(draft)) draft.active = get('[name="active"]').checked;
          setAccount(draft, chosen("kind") || null);
          change("home");
          break;
        }
        case "home":
          change("home");
          break;
        case "add":
          change("catalog");
          break;
        case "role":
        case "new":
          picked = key;
          fromCatalog = op === "new";
          change("role");
          break;
        case "apply": {
          const r = chosen("role");
          if (!r) return error("Choose a role first.");
          let targets = [];
          if (picked === "content") {
            targets = checked("scope");
            if (!targets.length) return error("Choose at least one content section.");
          }
          if (r === "Ministry Editor") {
            targets = [
              ...new Set([
                ...checked("boards"),
                ...value("other")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              ]),
            ];
            if (!targets.length) return error("Choose at least one ministry board.");
            if (targets.some((s) => /^(whole church|stewardship)$/i.test(s)))
              return error("These boards require Reporting access.");
          }
          assign(draft, picked, r, targets);
          change("home");
          break;
        }
        case "drop":
          assign(draft, picked, "");
          change("home");
          break;
        case "admin":
          change("admin");
          break;
        case "extras":
          if (!applyExtras()) return;
          break;
        case "review":
          change("summary");
          break;
        case "save":
        case "resend":
          return commit();
        case "remove":
          change("remove");
          break;
        case "delete":
          return commit(true);
        case "discard":
          nextAction = () => choose(current >= 0 ? current : rows.findIndex((m) => !isInvite(m)), current < 0);
          change("confirm");
          break;
        case "leave":
          nextAction();
          nextAction = null;
          break;
        default:
          return;
      }
      render();
    }
    element.addEventListener("click", click);
    element.addEventListener("input", (event) => {
      if (event.target.id === "ct-find") {
        query = event.target.value;
        get("#ct-roster").innerHTML = roster();
      } else editing = true;
    });
    element.addEventListener("change", (event) => {
      const field = event.target.name;
      if (field === "role" && picked === "scoreboard")
        get("#ct-boards").hidden = chosen("role") !== "Ministry Editor";
      if (field === "inbox") get("#ct-review").hidden = value("inbox") !== "approve";
      if (field === "integrations") {
        const sms = get('[value="sms"]');
        sms.disabled = value(field) !== "admin" || !edit(draft.pageAccess.keywordManager);
        if (sms.disabled) sms.checked = false;
      }
    });
    element.addEventListener(
      "error",
      (event) => {
        if (event.target.tagName === "IMG") event.target.remove();
      },
      true,
    );
    refresh();
    return {uid, element, dirty};
  }
  return {create, member, payload, role, setAccount, assign, changes, responsibilities, grants};
});
