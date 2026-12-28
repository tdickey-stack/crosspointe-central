import test from "node:test";
import assert from "node:assert/strict";
import {accessSync, readFileSync} from "node:fs";
import {headlineParts, publishedSteps, stepTopic, sundayArtwork, upcomingItems, visibleModule} from "../public/central-public-2027.js";

const asset = name => new URL("../public/" + name, import.meta.url);
const settings = (id, enabled) => ({homepage_modules: [{id, enabled}]});

test("new branding is limited to the public shell and uses bundled artwork and type", () => {
  const shell = readFileSync(asset("index.html"), "utf8");
  assert.match(shell, /central-public-2027\.css/);
  assert.match(shell, /id="header-give"[^>]+hidden/);
  for (const page of ["legacy.html", "planner.html", "navlab.html", "studio.html"]) {
    assert.doesNotMatch(readFileSync(asset(page), "utf8"), /central-public-2027/);
  }
  for (const file of ["central-public-2027.css", "central-public-heart.svg", "central-public-thick-thin.jpg",
    ...["Montserrat-VariableFont_wght.ttf", "BarlowCondensed-ExtraBold.ttf", "texture.jpg",
      "photo-0.jpg", "photo-2.jpg", "photo-5.jpg", "photo-9.jpg", "photo-18.jpg"].map(name => "studio-assets/cp27/" + name)]) {
    accessSync(asset(file));
  }
});

test("headline band preserves authored text and avoids splitting long or single phrases", () => {
  assert.deepEqual(headlineParts("Stay Connected. Every Day."), ["Stay Connected.", "Every Day."]);
  for (const value of ["Welcome home", "Find your people. Grow in community with us.", "<b>News</b>"]) {
    assert.deepEqual(headlineParts(value), [value]);
  }
});

test("welcome and Home cards follow available Next Steps without inventing disabled ministries", () => {
  const steps = [{title: "Baptism"}, {title: "Join A Pointe Group"}, {title: "Foundations"}, {title: "Connect"},
    {title: "Not active", active: "FALSE"}, {title: "Draft", published: false}, null];
  const data = {nextSteps: steps};
  assert.deepEqual(publishedSteps(data).map(stepTopic), ["baptism", "groups", "foundations", ""]);
  assert.equal(publishedSteps(data)[3], steps[3]);
  for (const disabled of [false, "false", "FALSE", 0]) {
    assert.deepEqual(publishedSteps({...data, settings: settings("nextSteps", disabled)}), []);
    assert.equal(visibleModule(settings("quickLinks", disabled), "quickLinks"), false);
  }
  assert.deepEqual(publishedSteps({}), []);
});

test("series artwork follows the published series, including a neutral fallback", () => {
  assert.equal(sundayArtwork("Thick & Thin"), "/central-public-thick-thin.jpg");
  assert.equal(sundayArtwork("THICK AND THIN"), sundayArtwork("Thick & Thin"));
  assert.equal(sundayArtwork(""), sundayArtwork("New series"));
  assert.notEqual(sundayArtwork("New series"), sundayArtwork("Thick & Thin"));
});

test("Coming up follows the event module, sorts actual instants and never changes the browse list", () => {
  const events = [5, 1, 3, 0, 2, 4].map(day => ({title: "Event " + day, starts_at: `2027-01-0${day+1}T09:00:00-06:00`}));
  const now = Date.parse("2027-01-01T15:00:00Z");
  const data = {events: [...events, {title: "Unknown time"}]};
  assert.deepEqual(upcomingItems(data, now), [events[1], events[4], events[2], events[5]]);
  assert.equal(data.events[0], events[0]);
  assert.deepEqual(upcomingItems({...data, settings: settings("events", false)}, now), []);
  assert.deepEqual(upcomingItems(data, Date.parse("2027-01-07T00:00:00Z")), []);
});
