import test from "node:test";
import assert from "node:assert/strict";
import {mediaFields} from "./central-media-settings.js";

const bucket = "example.appspot.com";
const uuid = "12345678-1234-4234-8234-123456789abc";
const artwork = (section) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/central-artwork%2F${section}%2F${uuid}.webp?alt=media&token=${uuid}`;
const slide = (overrides = {}) => ({
  heading: " Welcome ", image_url: "/studio-assets/cp27/photo-5.jpg",
  ...overrides,
});
const run = (value, options) =>
  mediaFields("hubSettings", {hero_slides: value}, bucket, options);
const invalid = (value) =>
  assert.throws(() => run(value), {code: "invalid-payload"});

test("absence preserves older clients and explicit empty values clear", () => {
  assert.deepEqual(mediaFields("hubSettings", {}, bucket), {});
  assert.deepEqual(mediaFields("thisSunday", {}, bucket), {});
  assert.deepEqual(run([]), {hero_slides: []});
  assert.deepEqual(
      mediaFields("thisSunday", {series_image_url: ""}, bucket),
      {series_image_url: ""},
  );
});

test("normalizes ordered slides and strips unrecognized properties", () => {
  const result = run([
    slide({buttons: [{label: " Go ", url: "#notes", extra: true}], extra: 1}),
    slide({heading: "Two", image_url: artwork("hubSettings")})]);
  assert.deepEqual(result.hero_slides[0], {
    eyebrow: "", heading: "Welcome", accent: "", description: "",
    image_url: "/studio-assets/cp27/photo-5.jpg",
    buttons: [{label: "Go", url: "#notes"}],
  });
  assert.equal(result.hero_slides[1].heading, "Two");
  assert.equal(result.hero_slides[1].image_url, artwork("hubSettings"));
});

test("validates slide counts, text, button counts and image ownership", () => {
  for (const value of [
    null, {}, Array(11).fill(slide()), [slide({heading: " "})],
    [slide({heading: "x".repeat(91)})], [slide({eyebrow: "x".repeat(61)})],
    [slide({accent: "x".repeat(31)})], [slide({description: "x".repeat(361)})],
    [slide({image_url: artwork("thisSunday")})],
    [slide({image_url: "data:image/png;base64,AA=="})],
    [slide({buttons: Array(3).fill({label: "x", url: "#home"})})],
    [slide({buttons: [{label: "", url: "#home"}]})],
    [slide({buttons: [{label: "x".repeat(41), url: "#home"}]})],
  ]) invalid(value);
  assert.equal(run(Array(10).fill(slide())).hero_slides.length, 10);
});

test("accepts supported destination links and rejects unsafe URLs", () => {
  for (const url of ["https://example.org/path?q=1", "#home", "#bible", "#notes", "#groups", "#next-step", "#next-steps", "#events", "#upcoming-events", "#registrations", "#resources", "#serve-needs", "#current-campaigns"]) {
    const result = run([slide({buttons: [{label: "Go", url}]})]);
    assert.equal(result.hero_slides[0].buttons[0].url, url);
  }
  for (const url of ["http://example.org", "javascript:alert(1)", "//example.org", "https://u:p@example.org", "https://example.org/\nfoo", "https://example.org\\evil", "#unknown", "https://example.org/" + "a".repeat(2048)]) {
    invalid([slide({buttons: [{label: "Go", url}]})]);
  }
});

test("series artwork validates ownership and public data is resilient", () => {
  const image = artwork("thisSunday");
  assert.deepEqual(mediaFields("thisSunday", {series_image_url: image}, bucket),
      {series_image_url: image});
  for (const url of [
    null, 2, artwork("hubSettings"), "/studio-assets/cp27/photo-5.jpg",
  ]) {
    assert.throws(
        () => mediaFields("thisSunday", {series_image_url: url}, bucket),
        {code: "invalid-payload"},
    );
    assert.deepEqual(
        mediaFields("thisSunday", {series_image_url: url}, bucket,
            {read: true}),
        {},
    );
  }
  assert.deepEqual(run([slide({heading: ""})], {read: true}), {});
});
