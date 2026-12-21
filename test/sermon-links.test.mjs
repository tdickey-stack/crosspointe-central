import {test} from "node:test";
import assert from "node:assert/strict";
import {groupClips, youtubeId, sermonChoices} from "../src/sermon-links/domain.mjs";

const videoId = "EvSEiQsomSY";
const fb = {platform:"facebook",mediaId:"1",caption:"  The way forward ",publishedAt:"2026-12-01T00:00:00Z",videoId:""};
const ig = {...fb,platform:"instagram",mediaId:"2",caption:"The Way Forward",publishedAt:"2026-12-01T00:01:00Z"};

test("one select pairs only safe matches while retaining both Meta IDs", () => {
  assert.deepEqual(groupClips([ig,fb]), [[fb,ig]]);
  for (const other of [
    {...ig,caption:"A different sermon"}, {...ig,videoId}, {...ig,platform:"facebook"},
    {...ig,publishedAt:"2026-12-01T00:11:00Z"}, {...ig,publishedAt:"unknown"},
  ]) assert.equal(groupClips([fb,other]).length,2);
  assert.equal(groupClips([fb,ig,{...fb,mediaId:"3"}]).length,3);
  assert.equal(groupClips([{...ig,caption:""},{...fb,caption:""}]).length,2);
});

test("full video input removes tracking, refuses non-YouTube and Shorts", () => {
  for (const link of ["https://youtu.be/"+videoId+"?si=123", "https://www.youtube.com/watch?t=3&v="+videoId,
    "https://m.youtube.com/embed/"+videoId]) assert.equal(youtubeId(link),videoId);
  for (const link of ["", "https://youtube.com/live/"+videoId, "http://example.com/watch?v="+videoId,"https://youtube.com/shorts/"+videoId,
    "https://youtube.com.attacker.test/watch?v="+videoId,"https://youtu.be/invalid"]) assert.equal(youtubeId(link),"");
});

test("only verified choices appear, even with old services in history", () => {
  const service = {videoId:"other",title:"#cponline - 9:00 AM"};
  const pilot = {videoId,title:"Full sermon"};
  assert.deepEqual(sermonChoices([service,pilot,pilot],[fb,{videoId:"old",title:"Old service"}]),[pilot]);
});
