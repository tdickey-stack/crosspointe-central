import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as domain from "../src/sermon-links/domain.mjs";
import * as schedules from "../src/sermon-links/scheduled.mjs";

const videoId = "EvSEiQsomSY";
const caption = " Follow this series 🌱\nWatch this Sunday. #CrossPointe ";
const draft = {videoId, caption, platforms:["facebook","instagram"], localTime:"2030-06-02T09:15"};

test("Reel links accept Shorts URLs without changing custom keyword URL validation", () => {
  const short = "https://www.youtube.com/shorts/" + videoId + "?feature=share";
  assert.equal(domain.sermonLinkVideoId(short), videoId);
  assert.equal(domain.youtubeId(short), "");
  assert.equal(domain.sermonLinkVideoId(domain.watch(videoId)), videoId);
  for (const candidate of [
    "https://www.youtube.com/shorts/" + videoId + "/more",
    "https://youtube.com.example.org/shorts/" + videoId,
    "https://www.youtube.com/live/" + videoId,
  ]) assert.equal(domain.sermonLinkVideoId(candidate), "");
});

test("scheduled plans send the exact caption and convert Central time to canonical UTC", () => {
  const previousYear = Date.parse("2029-12-31T00:00:00.000Z");
  assert.deepEqual(schedules.planRequest(draft, previousYear), {
    action:"plan", platforms:["facebook","instagram"], caption, videoId,
    scheduledAt:"2030-06-02T14:15:00.000Z",
  });
  assert.equal(schedules.planRequest({...draft, localTime:"2030-01-06T09:15"}, previousYear).scheduledAt,
    "2030-01-06T15:15:00.000Z");
  assert.match(schedules.scheduledTime("2030-06-02T14:15:00.000Z"), /Jun 2, 2030.*9:15 AM CDT/);
});

test("past and ambiguous Central times, missing platforms and invalid caption lengths cannot submit", () => {
  const now = Date.parse("2030-01-01T00:00:00.000Z");
  for (const update of [
    {localTime:"2030-03-10T02:15"},
    {localTime:"2030-11-03T01:15"},
    {localTime:"2029-12-30T12:00"},
    {platforms:[]},
    {caption:"  a               b  "},
    {caption:"a".repeat(2201)},
    {videoId:""},
  ]) assert.throws(() => schedules.planRequest({...draft, ...update}, now));
});

test("plans remain pending through the ten-minute matching window", () => {
  const at = "2030-06-02T14:15:00.000Z";
  assert.equal(schedules.matchingWindowEnded(at, Date.parse("2030-06-02T14:25:00.000Z")), false);
  assert.equal(schedules.matchingWindowEnded(at, Date.parse("2030-06-02T14:25:00.001Z")), true);
});

test("pending published Reels pair only when their destination status matches", () => {
  const base = {videoId, caption, publishedAt:"2030-06-02T14:15:00.000Z"};
  const pending = {...base, pending:true, scheduledAt:"2030-06-02T15:00:00.000Z"};
  const facebook = {...pending, platform:"facebook", mediaId:"1"};
  const instagram = {...pending, platform:"instagram", mediaId:"2"};
  assert.deepEqual(domain.groupClips([facebook,instagram]), [[facebook,instagram]]);
  assert.equal(domain.groupClips([facebook,{...instagram, pending:false}]).length, 2);
  assert.equal(domain.groupClips([facebook,{...instagram, scheduledAt:"2030-06-03T15:00:00.000Z"}]).length, 2);
});

const source = readFileSync(new URL("../src/sermon-links/ScheduledLinks.jsx", import.meta.url), "utf8");
const {code} = transformSync(source, {loader:"jsx", format:"cjs"});
const modules = {react:React, "./domain.mjs":domain, "./scheduled.mjs":schedules};
const module = {exports:{}};
new Function("module", "require", code)(module, id => modules[id]);

test("scheduled link UI explains the match, shows both statuses and requires a YouTube selection", () => {
  const future = new Date(Date.now() + 3_600_000).toISOString();
  const past = new Date(Date.now() - 3_600_000).toISOString();
  const plans = [
    {id:"1", platform:"facebook", scheduledAt:future, videoId, caption, title:"Future video"},
    {id:"2", platform:"instagram", scheduledAt:past, videoId, caption, title:"Earlier video"},
  ];
  const render = selected => renderToStaticMarkup(React.createElement(module.exports.ScheduledLinks, {
    visible:true, plans, selected, showForm:true,
  }));
  const html = render({videoId, title:"Selected Short", scheduledAt:future});
  assert.match(html, /Schedule or publish the Reel in Meta\. Central schedules only the link\./);
  assert.match(html, /Early comments won’t receive a link while YouTube is private/);
  assert.match(html, /Expected Reel publish date and time \(Central\)/);
  assert.match(html, /type="datetime-local"/);
  assert.match(html, /Exact full caption/);
  assert.match(html, /Instagram.*Needs review.*Cancel link for Instagram Reel for Earlier video/s);
  assert.match(html, /Facebook.*Pending.*Cancel link for Facebook Reel for Future video/s);
  assert.match(html, /<button class="primary">Save scheduled link/);
  assert.match(render(null), /<button class="primary" disabled="">Save scheduled link/);
});
