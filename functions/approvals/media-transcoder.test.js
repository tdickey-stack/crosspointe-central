import assert from "node:assert/strict";
import test from "node:test";
import {createTranscoderClient} from "./media-transcoder.js";

test("review jobs preserve color for untagged MP4 sources", async () => {
  let payload;
  const client = createTranscoderClient({
    projectId: "demo-central-approvals",
    location: "us-central1",
    bucketName: "demo-approvals.appspot.com",
    getAccessToken: async () => "test-token",
    fetch: async (url, options) => {
      assert.match(url, /\/locations\/us-central1\/jobs$/);
      assert.equal(options.method, "POST");
      payload = JSON.parse(options.body);
      return {ok: true, json: async () => ({state: "PENDING"})};
    },
  });
  await client.start({
    id: "asset",
    storagePath: "approval-assets/package/asset/source.mp4",
    processingAttempt: 1,
    sourceInfo: {
      displayWidth: 1280, displayHeight: 720, frameRate: 30, audioTracks: 1,
    },
  });
  const [video, audio] = payload.config.elementaryStreams;
  const {h264} = video.videoStream;
  assert.equal(h264.pixelFormat, "yuv420p");
  assert.equal(h264.profile, "high");
  assert.equal(h264.heightPixels, 720);
  assert.equal(h264.frameRate, 30);
  for (const conversion of ["sdr", "hlg", "hdr10"]) {
    assert.equal(Object.hasOwn(h264, conversion), false);
  }
  assert.equal(audio.audioStream.codec, "aac");
  assert.deepEqual(payload.config.muxStreams[0], {
    key: "review", fileName: "review.mp4", container: "mp4",
    elementaryStreams: ["video", "audio"],
  });
});
