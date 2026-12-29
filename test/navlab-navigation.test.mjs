import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = readFileSync(new URL("../public/navlab.js", import.meta.url), "utf8")
    .replace(/^import .*;$/gm, "");

function preview(hash = "#home", {mobile = true, reducedMotion = false, production = false, pathname = "/"} = {}) {
  const node = (id) => ({
    id, dataset: {}, style: {setProperty() {}}, listeners: {}, attributes: {},
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); },
    emit(type, target = this, props = {}) { this.listeners[type]?.forEach((fn) => fn({target, ...props})); },
    setAttribute(key, value) { this.attributes[key] = value; },
    removeAttribute(key) { delete this.attributes[key]; },
    append(child) { child.parentElement = this; },
    insertBefore(child) { child.parentElement = this; },
    focus() { this.focused = true; },
    getBoundingClientRect() { return {left: 0, top: 0, right: 390, bottom: 102, height: 71}; },
  });
  const ids = new Map();
  const byId = (id) => {
    if (!ids.has(id)) ids.set(id, node(id));
    return ids.get(id);
  };
  const views = ["home", "notes", "next-steps", "groups", "events", "bible"].map(byId);
  const links = views.map(({id}) => Object.assign(byId(`${id}-link`), {dataset: {destination: id}}));
  byId("notes-link").hidden = true;
  const pager = byId("page-track");
  const animations = [];
  const animated = (element, frames, timing) => {
    const handle = {
      cancelled: false,
      cancel() { this.cancelled = true; },
      finish() { this.onfinish?.(); },
    };
    animations.push({element, frames, timing, handle});
    return handle;
  };
  for (const view of views) view.animate = (frames, timing) => animated(view, frames, timing);
  Object.assign(pager, {clientWidth: 390, scrollLeft: 0, requests: [], scrollTo(options) {
    this.requests.push(options);
    // Smooth movement is asynchronous: the browser may emit a stale scrollend first.
    if (options.behavior === "instant") this.scrollLeft = options.left;
  }});
  const dialog = byId("detail-dialog");
  dialog.querySelector = byId;
  const document = Object.assign(node("document"), {
    getElementById: byId, documentElement: node("html"), body: node("body"),
    querySelectorAll: (selector) => selector === ".view" ? views : links,
    querySelector: (selector) => selector === "dialog[open]" ? null : byId(selector),
  });
  document.documentElement.dataset.productionShell = String(production);
  const location = {hash, pathname};
  const history = {pushState: (_, __, value) => { if (value.startsWith("/#")) location.pathname = "/";
    location.hash = value.slice(value.indexOf("#")); }};
  const media = new Map();
  const matchMedia = (query) => {
    if (!media.has(query)) {
      const mediaQuery = Object.assign(node(query), {
        matches: query.includes("max-width") ? mobile : query.includes("reduced-motion") ? reducedMotion : false,
        emitChange() { this.listeners.change?.forEach((fn) => fn({matches: this.matches, media: query})); },
      });
      media.set(query, mediaQuery);
    }
    return media.get(query);
  };
  const frames = new Map();
  let frameId = 0;
  const window = Object.assign(node("window"), {
    scrollY: 0,
    dispatchEvent(event) { this.emit(event.type); },
    matchMedia,
    scrollTo(options) { this.scrollY = options.top; },
    requestAnimationFrame(callback) { const id = ++frameId; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  let goTo;
  let receiveData;
  const studyCalls = [];
  const bibleCalls = [];
  const playerViews = [];
  const loads = {central: 0, groups: 0};
  // Keep both requests unresolved to verify that startup/navigation never waits.
  const pending = new Promise(() => {});
  vm.runInNewContext(source, {
    CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    document, location, history, window, setTimeout: () => 1, clearTimeout() {},
    ResizeObserver: class { observe() {} },
    mountGroupDirectory() { loads.groups++; return pending; },
    mountSundayStudy(root, options) {
      const call = {root, options, active: true};
      studyCalls.push(call);
      return {setTheme() {}, setActive(active) { call.active = active; }};
    },
    mountEverydayBible(root, options) {
      const call = {root, options, destroyed: false};
      bibleCalls.push(call);
      return {setTheme(theme) { call.theme = theme; }, destroy() { call.destroyed = true; }};
    },
    createSundayPlayer() { return {configure() {}, setHomeAnchor() {}, setView(view) { playerViews.push(view); }, setSundayMode() {}, open() {}}; },
    mountCentralContent: ({onNavigate, onData}) => { loads.central++; goTo = onNavigate; receiveData = onData; return pending; },
  });
  const runFrames = (...times) => {
    for (const time of times) {
      const pendingFrames = [...frames.entries()];
      frames.clear();
      pendingFrames.forEach(([, callback]) => callback(time));
    }
  };
  const settle = (left) => { pager.scrollLeft = left; pager.emit("scrollend"); };
  return {goTo, pager, location, byId, settle, loads, studyCalls, bibleCalls, playerViews,
    receiveData, toggle: () => byId("sunday-toggle").emit("click"),
    clickTab(destination) {
      const link = byId(`${destination}-link`);
      link.hash = `#${destination}`;
      let prevented = false;
      document.emit("click", {closest: () => link}, {preventDefault() { prevented = true; }});
      assert.equal(prevented, true);
    },
    selected: () => links.find((link) => link.attributes["aria-current"])?.dataset.destination,
    animations, window, runFrames,
    finishDesktopMotion: () => animations.at(-1)?.handle.finish(),
    setReducedMotion(value) {
      const preference = matchMedia("(prefers-reduced-motion: reduce)");
      preference.matches = value;
      preference.emitChange();
    }};
}

test("Sunday preview adds Notes in second position and restores the five-page pager", () => {
  const page = preview();
  assert.equal(page.byId("notes").hidden, true);
  page.toggle();
  assert.equal(page.byId("sunday-toggle").attributes["aria-pressed"], "true");
  assert.equal(page.byId("notes-link").hidden, false);
  assert.equal(page.byId("home-content").hidden, true);
  page.goTo("notes"); page.settle(390);
  assert.equal(page.selected(), "notes");
  page.goTo("groups"); page.settle(1170);
  assert.equal(page.selected(), "groups");
  page.toggle();
  assert.equal(page.selected(), "home");
  assert.equal(page.pager.scrollLeft, 0);
  assert.equal(page.byId("notes").hidden, true);
  assert.equal(page.byId("notes").inert, true);
  page.settle(1170); // A stale Sunday scroll must not select another tab.
  assert.equal(page.selected(), "home");
  assert.equal(page.location.hash, "#home");
  page.goTo("groups"); page.settle(780);
  assert.equal(page.selected(), "groups");
});

test("Notes mounts once after data arrives and survives tab and Sunday preview changes", () => {
  const page = preview();
  page.goTo("notes"); page.settle(390);
  assert.equal(page.byId("sunday-toggle").attributes["aria-pressed"], "true");
  assert.equal(page.studyCalls.length, 0);
  page.receiveData({sunday: {date: "September 20, 2026"}});
  assert.equal(page.studyCalls.length, 1);
  page.goTo("events"); page.settle(1560);
  page.toggle(); page.toggle();
  page.goTo("notes"); page.settle(390);
  assert.equal(page.studyCalls.length, 1);
  assert.equal(page.playerViews.at(-1), "notes");
  assert.deepEqual(page.loads, {central: 1, groups: 1});
});

test("a Notes deep link enables Sunday preview and desktop mode hides other panels", () => {
  const page = preview("#notes", {mobile: false});
  assert.equal(page.selected(), "notes");
  assert.equal(page.byId("notes").hidden, false);
  assert.equal(page.byId("home").hidden, true);
  page.toggle();
  assert.equal(page.byId("notes").hidden, true);
  assert.equal(page.byId("home").hidden, false);
  assert.equal(page.byId("home-title").focused, true);
});

test("Home starts both feeds in the background before either request completes", () => {
  const page = preview();
  assert.equal(page.selected(), "home");
  assert.deepEqual(page.loads, {central: 1, groups: 1});
  page.goTo("groups");
  page.settle(780);
  page.goTo("events");
  page.settle(1170);
  page.goTo("groups");
  page.settle(780);
  assert.equal(page.selected(), "groups");
  assert.deepEqual(page.loads, {central: 1, groups: 1});
});

test("a Groups deep link mounts the directory only once during startup", () => {
  const page = preview("#groups");
  assert.equal(page.selected(), "groups");
  assert.deepEqual(page.loads, {central: 1, groups: 1});
});

test("a stale Home scrollend cannot undo a Groups button request", () => {
  const page = preview();
  page.goTo("groups");
  page.settle(0);
  assert.equal(page.location.hash, "#groups");
  assert.equal(page.selected(), "groups");
  assert.equal(page.byId("groups-title").focused, undefined);
  page.runFrames(0, 420);
  assert.equal(page.byId("groups-title").focused, true);
});

test("a second tab request wins over an earlier in-flight transition", () => {
  const page = preview();
  page.goTo("groups");
  page.goTo("events");
  page.settle(780);
  assert.equal(page.location.hash, "#events");
  page.settle(1170);
  assert.equal(page.selected(), "events");
});

test("a native gesture can interrupt navigation and select the settled page", () => {
  const page = preview();
  page.goTo("events");
  page.pager.emit("touchstart");
  page.settle(780);
  assert.equal(page.location.hash, "#groups");
  page.pager.emit("wheel");
  page.settle(0);
  assert.equal(page.selected(), "home");
});

test("tapping the selected tab again restarts motion toward that tab", () => {
  const page = preview();
  page.goTo("groups");
  page.runFrames(0);
  const requests = page.pager.requests.length;
  page.goTo("groups");
  page.runFrames(0, 420);
  assert.ok(page.pager.requests.length > requests);
  assert.equal(page.pager.requests.at(-1).left, 780);
});

test("child scroll completion cannot change the selected page", () => {
  const page = preview("#groups");
  assert.equal(page.pager.scrollLeft, 780);
  page.pager.scrollLeft = 0;
  page.pager.emit("scrollend", page.byId("groups"));
  assert.equal(page.location.hash, "#groups");
});

test("Next Steps is the second page and supports swiping forward to Groups", () => {
  const page = preview();
  page.goTo("next-steps");
  page.runFrames(0, 420);
  assert.equal(page.pager.scrollLeft, 390);
  assert.equal(page.selected(), "next-steps");
  assert.equal(page.byId("next-steps-title").focused, true);
  page.pager.emit("touchstart");
  page.settle(780);
  assert.equal(page.location.hash, "#groups");
});

test("swiping highlights the mostly visible page before snap completion", () => {
  const page = preview();
  page.pager.emit("touchstart");
  page.pager.scrollLeft = 210;
  page.pager.emit("scroll");
  assert.equal(page.selected(), "next-steps");
  assert.equal(page.location.hash, "#home");
  page.pager.scrollLeft = 140;
  page.pager.emit("scroll");
  assert.equal(page.selected(), "home");
});

test("button navigation keeps its target highlighted while crossing other pages", () => {
  const page = preview();
  page.goTo("events");
  page.pager.scrollLeft = 400;
  page.pager.emit("scroll");
  assert.equal(page.selected(), "events");
});

test("mobile buttons animate through an intermediate position before settling and focus the arrival", () => {
  const page = preview();
  page.goTo("groups");
  page.runFrames(0, 210);
  assert.ok(page.pager.scrollLeft > 0 && page.pager.scrollLeft < 780);
  assert.equal(page.pager.dataset.sliding, "true");
  assert.equal(page.byId("groups-title").focused, undefined);
  page.runFrames(420);
  assert.equal(page.pager.scrollLeft, 780);
  assert.equal(page.pager.dataset.sliding, undefined);
  assert.equal(page.byId("groups-title").focused, true);
});

test("a later mobile request replaces an earlier animation and owns the final page", () => {
  const page = preview();
  page.goTo("groups");
  page.runFrames(0, 160);
  const midFlight = page.pager.scrollLeft;
  page.goTo("events");
  page.runFrames(160, 580);
  assert.ok(midFlight > 0 && midFlight < 780);
  assert.equal(page.pager.scrollLeft, 1170);
  assert.equal(page.location.hash, "#events");
  assert.equal(page.byId("events-title").focused, true);
});

test("a native gesture cancels a mobile animation so its queued frame cannot overwrite the gesture", () => {
  const page = preview();
  page.goTo("events");
  page.runFrames(0, 120);
  page.pager.emit("pointerdown");
  page.pager.scrollLeft = 780;
  page.pager.emit("scrollend");
  page.runFrames(420, 840);
  assert.equal(page.pager.scrollLeft, 780);
  assert.equal(page.location.hash, "#groups");
  assert.equal(page.selected(), "groups");
});

test("reduced motion uses an instant mobile destination and cancels an active slide when enabled", () => {
  const page = preview();
  page.goTo("groups");
  page.runFrames(0, 120);
  page.setReducedMotion(true);
  assert.equal(page.pager.scrollLeft, 780);
  assert.equal(page.pager.dataset.sliding, undefined);
  page.goTo("events");
  assert.equal(page.pager.scrollLeft, 1170);
  assert.equal(page.byId("events-title").focused, true);
});

test("desktop slides animate both panels with Central easing, clean up, and choose direction", () => {
  const page = preview("#home", {mobile: false});
  page.window.scrollY = 88;
  page.goTo("groups");
  const [exit, enter] = page.animations;
  assert.equal(JSON.stringify(exit.frames), JSON.stringify([{transform: "translateX(0)"}, {transform: "translateX(-390px)"}]));
  assert.equal(JSON.stringify(enter.frames), JSON.stringify([{transform: "translateX(390px)"}, {transform: "translateX(0)"}]));
  assert.equal(JSON.stringify(enter.timing), JSON.stringify({duration: 420, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "both"}));
  page.finishDesktopMotion();
  assert.equal(page.byId("home").hidden, true);
  assert.equal(page.byId("home").style.position, "");
  assert.equal(page.pager.dataset.sliding, undefined);
  assert.equal(page.byId("groups-title").focused, true);
  page.goTo("home");
  const backward = page.animations.slice(-2);
  assert.equal(JSON.stringify(backward[0].frames.at(-1)), JSON.stringify({transform: "translateX(390px)"}));
  assert.equal(JSON.stringify(backward[1].frames[0]), JSON.stringify({transform: "translateX(-390px)"}));
});

test("a desktop width resize cancels the outgoing slide and retains the destination focus", () => {
  const page = preview("#home", {mobile: false});
  page.goTo("groups");
  const [exit, enter] = page.animations;
  page.pager.clientWidth = 1000;
  page.window.emit("resize");
  enter.handle.finish(); // A completion callback delivered after cancellation must be inert.
  assert.equal(exit.handle.cancelled, true);
  assert.equal(enter.handle.cancelled, true);
  assert.equal(page.byId("home").hidden, true);
  assert.equal(page.byId("home").style.position, "");
  assert.equal(page.pager.dataset.sliding, undefined);
  assert.equal(page.byId("groups-title").focused, true);
});

test("a mobile width resize lands on the destination at its new exact offset without stale frames", () => {
  const page = preview();
  page.goTo("groups");
  page.runFrames(0, 120);
  page.pager.clientWidth = 500;
  page.window.emit("resize");
  page.runFrames(420, 840);
  assert.equal(page.pager.scrollLeft, 1000);
  assert.equal(page.pager.dataset.sliding, undefined);
  assert.equal(page.byId("groups-title").focused, true);
});

test("desktop reduced motion starts navigation without creating panel animations", () => {
  const page = preview("#home", {mobile: false, reducedMotion: true});
  page.goTo("groups");
  assert.equal(page.animations.length, 0);
  assert.equal(page.byId("home").hidden, true);
  assert.equal(page.byId("groups-title").focused, true);
});

test("turning Sunday preview off cancels active mobile motion before restoring Home", () => {
  const page = preview();
  page.goTo("events");
  page.runFrames(0, 100);
  page.toggle();
  page.runFrames(420, 840);
  assert.equal(page.pager.scrollLeft, 0);
  assert.equal(page.location.hash, "#home");
  assert.equal(page.selected(), "home");
  assert.equal(page.pager.dataset.sliding, undefined);
});


test("production uses published Sunday Mode and preserves the current tab through schedule changes", () => {
  const page = preview("#groups", {production: true});
  page.receiveData({sundayMode: {enabled: true}});
  assert.equal(page.selected(), "groups");
  assert.equal(page.pager.scrollLeft, 1170);
  assert.equal(page.byId("home-content").hidden, true);
  page.receiveData({sundayMode: {enabled: false}});
  assert.equal(page.selected(), "groups");
  assert.equal(page.pager.scrollLeft, 780);
  assert.equal(page.byId("home-content").hidden, false);
});

test("production notes deep links retain a draft workspace without forcing Sunday Home", () => {
  const page = preview("#sermon-notes", {production: true});
  page.receiveData({sundayMode: {enabled: false}, sunday: {date: "October 11, 2026"}});
  assert.equal(page.selected(), "notes");
  assert.equal(page.byId("home-content").hidden, false);
  assert.equal(page.studyCalls.length, 1);
  page.receiveData({sundayMode: {enabled: true}});
  page.receiveData({sundayMode: {enabled: false}});
  assert.equal(page.selected(), "notes");
  assert.equal(page.studyCalls.length, 1);
});

test("legacy incoming links select their destination and Wayfinder invites remain intact", () => {
  for (const [hash, destination] of [["#upcoming-events", "events"], ["#registrations", "events"],
    ["#serve-needs", "next-steps"], ["#serve%2Dneeds", "next-steps"], ["#bad%ZZ", "home"], ["#current-campaigns", "next-steps"], ["#resources", "next-steps"],
    ["#this-sunday", "home"], ["#wayfinder-invite=example", "home"]]) {
    const page = preview(hash, {production: true});
    assert.equal(page.selected(), destination);
    assert.equal(page.location.hash, hash);
  }
});

test("Bible is a permanent nav item and both home variants link directly to it", () => {
  for (const shell of ["index.html", "navlab.html"]) {
    const html = readFileSync(new URL("../public/" + shell, import.meta.url), "utf8");
    assert.match(html, /<a href="#bible" data-destination="bible">/);
    assert.match(html, /<section id="bible" class="view" aria-labelledby="bible-title"/);
    assert.equal(html.match(/id="bible-content"/g).length, 1);
  }
  const content = readFileSync(new URL("../public/navlab-content.js", import.meta.url), "utf8");
  assert.equal(content.match(/appendCentralLink\(actions, "Read the Bible", "#bible"/g).length, 2);
});

test("direct Bible links work all week and the active reader survives a Sunday schedule change", () => {
  const page = preview("#bible", {production: true});
  assert.equal(page.selected(), "bible");
  assert.equal(page.pager.scrollLeft, 1560);
  assert.equal(page.bibleCalls.length, 0);
  page.receiveData({sundayMode: {enabled: false}, youVersionAppKey: "fixture"});
  assert.equal(page.bibleCalls[0].options.data.youVersionAppKey, "fixture");
  assert.equal(page.bibleCalls[0].root.id, "bible-content");
  assert.equal(page.byId("notes").hidden, true);
  page.receiveData({sundayMode: {enabled: true}});
  assert.equal(page.pager.scrollLeft, 1950);
  page.receiveData({sundayMode: {enabled: false}});
  assert.equal(page.pager.scrollLeft, 1560);
  assert.equal(page.selected(), "bible");
  assert.equal(page.bibleCalls.length, 1);
  assert.equal(page.bibleCalls[0].destroyed, false);
  assert.equal(page.studyCalls.length, 0);
});

test("switching between notes and everyday reading keeps one active reader and the same draft", () => {
  const page = preview("#home", {production: true, mobile: false, reducedMotion: true});
  page.receiveData({sundayMode: {enabled: true}});
  assert.equal(page.bibleCalls.length, 0);
  page.goTo("notes");
  page.goTo("bible");
  assert.equal(page.studyCalls[0].active, false);
  assert.equal(page.byId("bible").hidden, false);
  assert.equal(page.byId("bible-title").focused, true);
  page.byId("theme-toggle").emit("click");
  assert.equal(page.bibleCalls[0].theme, "dark");
  page.goTo("notes");
  assert.equal(page.bibleCalls[0].destroyed, true);
  assert.equal(page.studyCalls[0].active, true);
  assert.equal(page.studyCalls.length, 1);
  assert.equal(page.byId("bible").hidden, true);
});

test("mobile tab clicks away from Bible survive a late snap to the old reader", () => {
  for (const enabled of [false, true]) {
    const tabs = enabled ? ["home", "notes", "next-steps", "groups", "events"] :
      ["home", "next-steps", "groups", "events"];
    const page = preview("#bible", {production: true});
    page.receiveData({sundayMode: {enabled}});
    const bibleLeft = tabs.length * page.pager.clientWidth;
    for (const [index, tab] of tabs.entries()) {
      assert.equal(page.pager.scrollLeft, bibleLeft);
      page.clickTab(tab);
      page.runFrames(0, 210, 420);
      assert.equal(page.bibleCalls.at(-1).destroyed, true);
      const target = index * page.pager.clientWidth;
      assert.equal(page.pager.scrollLeft, target);

      // The browser can re-snap after mandatory snapping is restored.
      page.pager.scrollLeft = bibleLeft;
      page.pager.emit("scroll");
      assert.equal(page.selected(), tab);
      assert.equal(page.pager.scrollLeft, target);
      page.pager.emit("scrollend");
      assert.equal(page.location.hash, `#${tab}`);
      assert.equal(page.pager.scrollLeft, target);
      assert.equal(page.byId(tab).inert, false);
      assert.equal(page.bibleCalls.length, index + 1);
      page.clickTab("bible");
      page.runFrames(0, 420);
    }
  }
});

test("a mobile swipe away from Bible survives a delayed scrollend and allows a new gesture", () => {
  for (const enabled of [false, true]) {
    const page = preview("#bible", {production: true});
    page.receiveData({sundayMode: {enabled}});
    const bibleLeft = page.pager.scrollLeft;
    const eventsLeft = bibleLeft - page.pager.clientWidth;
    page.pager.emit("touchstart");
    page.settle(eventsLeft);
    assert.equal(page.bibleCalls[0].destroyed, true);
    page.settle(bibleLeft);
    assert.equal(page.location.hash, "#events");
    assert.equal(page.pager.scrollLeft, eventsLeft);
    page.pager.emit("touchstart");
    page.settle(bibleLeft);
    assert.equal(page.location.hash, "#bible");
    assert.equal(page.bibleCalls.length, 2);
    page.pager.emit("keydown", page.pager, {key: "ArrowLeft"});
    page.settle(eventsLeft);
    assert.equal(page.selected(), "events");
    page.pager.emit("keydown", page.pager, {key: "ArrowRight"});
    page.settle(bibleLeft);
    assert.equal(page.selected(), "bible");
  }
});

test("resizing during Bible exit keeps the new tab through late data and scroll events", () => {
  const page = preview("#bible", {production: true});
  page.clickTab("groups");
  page.runFrames(0, 120);
  page.pager.clientWidth = 540;
  page.window.emit("resize");
  page.receiveData({sundayMode: {enabled: true}});
  page.runFrames(420);
  page.settle(5 * page.pager.clientWidth);
  assert.equal(page.location.hash, "#groups");
  assert.equal(page.pager.scrollLeft, 3 * page.pager.clientWidth);
  assert.equal(page.bibleCalls.length, 0);
});

test("mobile Bible exit still allows regular snaps and history navigation with reduced motion", () => {
  const page = preview("#bible", {production: true, reducedMotion: true});
  page.receiveData({});
  page.clickTab("events");
  page.settle(4 * page.pager.clientWidth);
  assert.equal(page.selected(), "events");
  page.settle(2 * page.pager.clientWidth);
  assert.equal(page.selected(), "groups");
  page.location.hash = "#bible";
  page.window.emit("popstate");
  assert.equal(page.selected(), "bible");
  assert.equal(page.pager.scrollLeft, 4 * page.pager.clientWidth);
  assert.equal(page.bibleCalls.length, 2);
});

test("only the standalone mobile reader overrides the study panel's vertical touch restriction", () => {
  const css = readFileSync(new URL("../public/navlab-study.css", import.meta.url), "utf8");
  assert.match(css, /^\.lab-study-bible-mount\s*\{[^}]*touch-action:\s*pan-y\b/m);
  const mobileRules = css.match(/@media\s*\(max-width:\s*760px\)\s*\{[\s\S]*?^\}/gm);
  assert.match(mobileRules.join("\n"), /\.everyday-bible \.lab-study-bible-mount\s*\{[^}]*touch-action:\s*auto\b/);
});

test("direct /bible links enter Bible once and don't reopen the deep link on a later tab click", () => {
  for (const mobile of [true,false]) {
    const page = preview("", {production:true, pathname:"/bible", mobile, reducedMotion:true});
    page.receiveData({});
    assert.equal(page.selected(),"bible");
    assert.equal(page.bibleCalls.length,1);
    page.clickTab("home");
    assert.equal(page.bibleCalls[0].destroyed,true);
    assert.equal(page.location.pathname,"/");
    assert.equal(page.location.hash,"#home");
    assert.equal(page.selected(),"home");
    page.clickTab("bible");
    assert.equal(page.selected(),"bible");
    assert.equal(page.location.pathname,"/");
  }
});

test("reselecting Bible from a deep link resets the mounted reader", () => {
  const page = preview("", {production:true, pathname:"/bible", reducedMotion:true});
  page.receiveData({});
  let resets = 0;
  page.window.addEventListener("central:bible-route", () => resets++);
  page.clickTab("bible");
  assert.equal(page.location.pathname,"/");
  assert.equal(page.location.hash,"#bible");
  assert.equal(resets,1);
  assert.equal(page.bibleCalls.length,1);
});
