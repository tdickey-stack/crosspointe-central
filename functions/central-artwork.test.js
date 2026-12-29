import assert from "node:assert/strict";
import test from "node:test";
import {crc32} from "node:zlib";

import sharp from "sharp";

import {
  isCentralArtworkUrl,
  uploadCentralArtwork,
} from "./central-artwork.js";

const BUCKET = "central-dev.firebasestorage.app";
const PROD_ORIGIN = "https://firebasestorage.googleapis.com";
const ACTOR = {uid: "editor-one"};
const UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const TEST_PATH = "central-artwork/hubSettings/" +
  "59b3d92d-1f53-4136-9455-35ef1a193be7.webp";
const TEST_TOKEN = "8a7b5f92-79eb-4ac8-8058-bb3a66042790";

function stubStorage(saveError) {
  const writes = [];
  const bucket = {
    name: BUCKET,
    file(path) {
      return {
        async save(bytes, options) {
          writes.push({path, bytes, options});
          if (saveError) throw saveError;
        },
      };
    },
  };
  return {admin: {storage: () => ({bucket: () => bucket})}, writes};
}

function image(width, height) {
  return sharp({create: {width, height, channels: 3, background: "red"}});
}

function dataUrl(bytes, format = "png") {
  return "data:image/" + format + ";base64," + bytes.toString("base64");
}

function validUrl(origin = PROD_ORIGIN) {
  return origin + "/v0/b/" + BUCKET + "/o/" + encodeURIComponent(TEST_PATH) +
    "?alt=media&token=" + TEST_TOKEN;
}

function useStorageHost(t, host) {
  const key = "FIREBASE_STORAGE_EMULATOR_HOST";
  const previous = process.env[key];
  if (host === undefined) delete process.env[key];
  else process.env[key] = host;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

test("converts JPEG, PNG and WebP to bounded, oriented WebP", async () => {
  const {admin, writes} = stubStorage();
  const fixtures = [
    ["jpeg", await image(20, 10).jpeg()
        .withMetadata({orientation: 6}).toBuffer(), 10, 20],
    ["png", await image(2500, 1250).png().toBuffer(), 2200, 1100],
    ["webp", await image(1250, 2500).webp().toBuffer(), 1100, 2200],
  ];
  for (const [format, bytes, width, height] of fixtures) {
    const result = await uploadCentralArtwork({
      admin, actor: ACTOR, section: "hubSettings",
      dataUrl: dataUrl(bytes, format),
    });
    const write = writes.at(-1);
    const output = await sharp(write.bytes).metadata();
    assert.equal(output.format, "webp");
    assert.deepEqual([output.width, output.height], [width, height]);
    assert.equal(output.orientation, undefined);
    assert.equal(output.exif, undefined);
    assert.equal(output.icc, undefined);
    assert.equal(write.path, result.storagePath);
    assert.match(result.storagePath, new RegExp(
        String.raw`^central-artwork/hubSettings/${UUID_PATTERN}\.webp$`,
    ));
    assert.ok(isCentralArtworkUrl(result.imageUrl, "hubSettings", BUCKET));
    const download = new URL(result.imageUrl);
    const token = download.searchParams.get("token");
    assert.deepEqual(write.options, {
      resumable: false,
      preconditionOpts: {ifGenerationMatch: 0},
      metadata: {
        contentType: "image/webp",
        cacheControl: "public, max-age=31536000, immutable",
        metadata: {
          firebaseStorageDownloadTokens: token,
          uploadedByUid: ACTOR.uid,
        },
      },
    });
    assert.equal(decodeURIComponent(download.pathname.split("/o/")[1]),
        result.storagePath);
  }
  assert.equal(new Set(writes.map(({path}) => path)).size, fixtures.length);
});

test("stores full-size devotional covers separately from other artwork",
    async () => {
      const {admin, writes} = stubStorage();
      const {imageUrl} = await uploadCentralArtwork({
        admin, actor: ACTOR, section: "devotionals",
        dataUrl: dataUrl(await image(2056, 765).png().toBuffer()),
      });
      assert.equal(writes.length, 1);
      const {width, height, format} = await sharp(writes[0].bytes).metadata();
      assert.deepEqual([width, height, format], [2056, 765, "webp"]);
      assert.match(writes[0].path, /^central-artwork\/devotionals\//);
      assert.ok(isCentralArtworkUrl(imageUrl, "devotionals", BUCKET));
      for (const section of ["thisSunday", "hubSettings"]) {
        assert.equal(isCentralArtworkUrl(imageUrl, section, BUCKET), false);
      }
    });

test("rejects malformed and oversize uploads", async () => {
  const {admin, writes} = stubStorage();
  const png = await image(12, 8).png().toBuffer();
  const malformedPng = Buffer.from(png);
  const idat = png.indexOf("IDAT");
  const end = idat + 4 + png.readUInt32BE(idat - 4);
  malformedPng[idat + 4] ^= 0xff;
  malformedPng.writeUInt32BE(crc32(malformedPng.subarray(idat, end)), end);
  assert.equal((await sharp(malformedPng).metadata()).width, 12);

  const tinyPayload = dataUrl(png);
  const attempts = [
    undefined,
    "data:image/svg+xml;base64,PHN2Zy8+",
    "data:image/png;base64,A===",
    tinyPayload + "\n",
    dataUrl(png, "jpeg"),
    dataUrl(png.subarray(0, -12)),
    dataUrl(malformedPng),
    dataUrl(Buffer.alloc(10 * 1024 * 1024 + 1)),
  ];
  for (const value of attempts) {
    await assert.rejects(uploadCentralArtwork({
      admin, actor: ACTOR, section: "hubSettings", dataUrl: value,
    }), {code: "invalid-payload"});
  }
  await assert.rejects(uploadCentralArtwork({
    admin, actor: ACTOR, section: "settings", dataUrl: tinyPayload,
  }), {code: "invalid-payload"});
  assert.deepEqual(writes, []);
});

test("rejects animation and sources above the dimension or pixel limits",
    async () => {
      const {admin, writes} = stubStorage();
      const png = await image(12, 8).png().toBuffer();
      const animationControl = Buffer.alloc(20);
      animationControl.writeUInt32BE(8);
      animationControl.write("acTL", 4);
      animationControl.writeUInt32BE(2, 8);
      animationControl.writeUInt32BE(
          crc32(animationControl.subarray(4, 16)), 16,
      );
      const apng = Buffer.concat([
        png.subarray(0, 33), animationControl, png.subarray(33),
      ]);
      const secondFrame = await sharp(png).negate().png().toBuffer();
      const animatedWebp = await sharp([png, secondFrame], {
        join: {animated: true},
      }).webp({delay: [100, 100]}).toBuffer();
      const tooWide = await image(16_385, 1).png().toBuffer();
      const tooManyPixels = Buffer.from(png);
      tooManyPixels.writeUInt32BE(6400, 16);
      tooManyPixels.writeUInt32BE(6400, 20);
      tooManyPixels.writeUInt32BE(crc32(tooManyPixels.subarray(12, 29)), 29);
      assert.equal((await sharp(tooManyPixels).metadata()).width, 6400);

      for (const [bytes, format, message] of [
        [apng, "png", /still image/],
        [animatedWebp, "webp", /still image/],
        [tooWide, "png", /16,384 pixels/],
        [tooManyPixels, "png", /40 megapixels/],
      ]) {
        await assert.rejects(uploadCentralArtwork({
          admin, actor: ACTOR, section: "thisSunday",
          dataUrl: dataUrl(bytes, format),
        }), {code: "invalid-payload", message});
      }
      assert.deepEqual(writes, []);
    });

test("permits only tokenized artwork URLs for this section and bucket",
    (t) => {
      useStorageHost(t);
      const url = validUrl();
      assert.ok(isCentralArtworkUrl(url, "hubSettings", BUCKET));
      assert.ok(isCentralArtworkUrl(url.replace("hubSettings", "thisSunday"),
          "thisSunday", BUCKET));
      assert.equal(isCentralArtworkUrl(url, "thisSunday", BUCKET), false);
      assert.equal(
          isCentralArtworkUrl(url, "hubSettings", "other.appspot.com"), false,
      );
      assert.equal(isCentralArtworkUrl(url, "hubSettings", undefined), false);
      assert.equal(isCentralArtworkUrl(url, "toString", BUCKET), false);
      const malformed = [
        null,
        url.replace("https:", "http:"),
        url.replace(".googleapis.com", ".googleapis.com.evil.test"),
        url.replace("firebasestorage.googleapis.com",
            "firebasestorage.googleapis.com@evil.test"),
        url.replace("/o/central-artwork", "/o/central-artwork%2F.."),
        url.replace("central-artwork", "bulletin-mode"),
        url.replaceAll("%2F", "/"),
        url.replaceAll("%2F", "%252F"),
        url.replaceAll("%2F", "%2f"),
        url.replace(".webp", ".png"),
        url.replace("?alt=media&token=", "?token="),
        url.replace(TEST_TOKEN, "bogus"),
        url + "&token=" + TEST_TOKEN,
        url + "#image",
        url + "\n",
      ];
      for (const value of malformed) {
        assert.equal(isCentralArtworkUrl(value, "hubSettings", BUCKET), false);
      }
    });

test("uses only the configured Storage emulator origin when one is set",
    async (t) => {
      const emulatorHost = "127.0.0.1:9199";
      useStorageHost(t, emulatorHost);

      const {admin} = stubStorage();
      const result = await uploadCentralArtwork({
        admin, actor: ACTOR, section: "thisSunday",
        dataUrl: dataUrl(await image(1, 1).png().toBuffer()),
      });
      const origin = "http://" + emulatorHost;
      assert.equal(new URL(result.imageUrl).origin, origin);
      assert.ok(isCentralArtworkUrl(result.imageUrl, "thisSunday", BUCKET));
      assert.equal(isCentralArtworkUrl(result.imageUrl, "hubSettings", BUCKET),
          false);
      assert.equal(isCentralArtworkUrl(validUrl(), "hubSettings", BUCKET),
          false);
      assert.equal(isCentralArtworkUrl(
          validUrl("http://localhost:9199"), "hubSettings", BUCKET), false);
    });

test("propagates storage failures for the API to handle", async () => {
  const failure = new Error("storage unavailable");
  const {admin, writes} = stubStorage(failure);
  const png = await image(1, 1).png().toBuffer();
  await assert.rejects(uploadCentralArtwork({
    admin, actor: ACTOR, section: "thisSunday", dataUrl: dataUrl(png),
  }), (error) => error === failure);
  assert.equal(writes.length, 1);
});
