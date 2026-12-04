import assert from "node:assert/strict";
import {resolveObjectURL} from "node:buffer";
import {createRequire} from "node:module";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {compileFunction} from "node:vm";
import {build} from "esbuild";
import {unzipSync} from "fflate";

import {
  assertStudioLayoutReady,
  canvasToPngBlob,
  openDocumentSystemPrint,
  renderStudioGraphicPngs,
  waitForDocumentImages,
  waitForFonts,
  waitForUsedWebFonts,
  waitForImageElement,
  waitForLayoutFrame,
  waitForPromiseWithTimeout,
} from "../src/studio/export.js";
import {createStudioExportLoader} from "../src/studio/export-loader.js";
import {createStudioProject} from "../src/studio/templates.js";

function pendingImage() {
  const listeners = new Map();
  return {
    complete: false,
    naturalWidth: 0,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
  };
}

test("export resources reject with a bounded timeout", async () => {
  await assert.rejects(
    waitForPromiseWithTimeout(new Promise(() => {}), 5, "resource timeout"),
    /resource timeout/u,
  );
  await assert.rejects(
    waitForImageElement(pendingImage(), {timeoutMs: 5}),
    /still loading/u,
  );
});

test("export layout frames and PNG encoding reject with bounded timeouts", async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {requestAnimationFrame() {}};

  try {
    await assert.rejects(
      waitForLayoutFrame(5),
      /timed out while applying an export image/u,
    );
  } finally {
    globalThis.window = originalWindow;
  }

  await assert.rejects(
    canvasToPngBlob({toBlob() {}}, 5),
    /timed out while creating the exported PNG/u,
  );
});

test("export loader explains a stale chunk and retries after failure", async () => {
  const expectedModule = {exportEventPng() {}};
  let attempts = 0;
  const loadStudioExports = createStudioExportLoader(async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError("Failed to fetch dynamically imported module");
    return expectedModule;
  });

  await assert.rejects(
    loadStudioExports(),
    /Reload Studio and try the export again/u,
  );
  assert.equal(await loadStudioExports(), expectedModule);
  assert.equal(attempts, 2);
  assert.equal(await loadStudioExports(), expectedModule);
  assert.equal(attempts, 2);
});

test("font readiness retries a failed startup stylesheet request", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  let resolveRetry;
  let reloads = 0;
  globalThis.window = {
    CENTRAL_STUDIO_FONT_CSS_ERROR: new Error("startup offline"),
    CENTRAL_STUDIO_FONT_CSS_READY: Promise.resolve(),
    CENTRAL_STUDIO_RELOAD_FONT_CSS() {
      reloads += 1;
      this.CENTRAL_STUDIO_FONT_CSS_ERROR = null;
      this.CENTRAL_STUDIO_FONT_CSS_READY = new Promise((resolve) => {
        resolveRetry = resolve;
      });
      return this.CENTRAL_STUDIO_FONT_CSS_READY;
    },
  };
  globalThis.document = {fonts: {ready: Promise.resolve()}};

  try {
    let finished = false;
    const ready = waitForFonts().then(() => {
      finished = true;
    });
    await Promise.resolve();
    assert.equal(reloads, 1);
    assert.equal(finished, false);
    resolveRetry();
    await ready;
    assert.equal(finished, true);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});

test("export checks printed webfont runs and reports a failed selected face", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNodeFilter = globalThis.NodeFilter;
  globalThis.window = {};
  globalThis.NodeFilter = {SHOW_TEXT: 4};
  const requests = [];
  let fail = false;
  const fonts = new Set([{family: '"Bebas Neue"'}, {family: "Unused"}]);
  fonts.load = async (descriptor, text) => {
    requests.push([descriptor, text]);
    if (fail) throw new Error("Font download failed");
    return [];
  };
  const element = {ownerDocument: {
    fonts,
    createTreeWalker() {
      const runs = [
        ["Title", '"Bebas Neue", sans-serif', 1],
        [" here", '"Bebas Neue", sans-serif', 1],
        ["Secondary", "Arial, sans-serif", 1],
        ["Hidden", "Unused", 0],
      ].map(([textContent, fontFamily, length]) => ({
        textContent,
        parentElement: {fontFamily, getClientRects: () => ({length})},
      }));
      return {nextNode: () => runs.shift()};
    },
    defaultView: {getComputedStyle: (node) => ({
      fontFamily: node.fontFamily, fontWeight: "800", fontStyle: "normal",
    })},
  }};
  try {
    await waitForUsedWebFonts(element);
    assert.deepEqual(requests, [['normal 800 16px "Bebas Neue"', "Title here"]]);
    fail = true;
    await assert.rejects(waitForUsedWebFonts(element), /could not load Bebas Neue/u);

    let reloads = 0;
    globalThis.document = element.ownerDocument;
    globalThis.window.CENTRAL_STUDIO_RELOAD_FONT_CSS = () => {
      reloads += 1;
      fail = false;
      globalThis.window.CENTRAL_STUDIO_FONT_CSS_READY = Promise.resolve();
    };
    await waitForUsedWebFonts(element);
    assert.equal(reloads, 1);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    if (originalNodeFilter) globalThis.NodeFilter = originalNodeFilter;
    else delete globalThis.NodeFilter;
  }
});

test("System Print rejects an image that already completed with an error", async () => {
  await assert.rejects(
    waitForDocumentImages({
      images: [{complete: true, naturalWidth: 0}],
    }),
    /could not be prepared for printing/u,
  );
});

test("export layout validation checks the root and its descendants", () => {
  const descendant = {
    dataset: {studioLayoutError: "Shorten this page before exporting."},
  };
  const rootError = {
    dataset: {studioLayoutError: "This document page is too full."},
    querySelector() {
      return null;
    },
  };
  const descendantError = {
    dataset: {},
    querySelector() {
      return descendant;
    },
  };

  assert.throws(() => assertStudioLayoutReady(rootError), /too full/u);
  assert.throws(
    () => assertStudioLayoutReady(descendantError),
    /Shorten this page/u,
  );

  const booleanMarker = {
    dataset: {studioLayoutError: "true"},
    querySelector() {
      return null;
    },
  };
  assert.throws(
    () => assertStudioLayoutReady(booleanMarker),
    /Page content exceeds the printable area/u,
  );
});

test("approval graphics require a supported project with complete distinct mounted previews", async () => {
  const project = createStudioProject("social-bold-opener");
  project.postMode = "carousel";
  project.carouselSlides = [{id: "second", content: {...project.content}}];
  const primary = {nodeType: 1, isConnected: true};
  const secondary = {nodeType: 1, isConnected: true};

  await assert.rejects(renderStudioGraphicPngs({templateId: "document-project"}, []), /graphic projects only/u);
  await assert.rejects(renderStudioGraphicPngs({...project, content: null}, []), /content is not available/u);
  await assert.rejects(renderStudioGraphicPngs(project, [primary]), /must finish mounting/u);
  await assert.rejects(renderStudioGraphicPngs(project, [primary, primary]), /must finish mounting/u);
  await assert.rejects(renderStudioGraphicPngs(project, [primary, {...secondary, isConnected: false}]), /must finish mounting/u);
});

test("approval graphics preflight creative filenames for every carousel ratio", async () => {
  const project = createStudioProject("social-bold-opener");
  project.postMode = "carousel";
  project.carouselSlides = [{id: "second", content: {...project.content, format: "screen"}}];
  const elements = [{nodeType: 1, isConnected: true}, {nodeType: 1, isConnected: true}];
  // This name fits the square suffix but not the longer 16x9 suffix.
  await assert.rejects(renderStudioGraphicPngs(project, elements, {filenameBase: "A".repeat(188)}), /filename is too long/u);
});

test("approval graphics enforce the same prepared layout checks as downloads", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  globalThis.window = {requestAnimationFrame: (callback) => queueMicrotask(callback)};
  globalThis.document = {};
  try {
    const project = createStudioProject("social-bold-opener");
    const element = {
      nodeType: 1,
      isConnected: true,
      dataset: {studioLayoutError: "The headline overlaps the template."},
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({width: 1080, height: 1080}),
    };
    await assert.rejects(renderStudioGraphicPngs(project, [element]), /headline overlaps the template/u);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});

test("PNG handoff returns ordered Blobs and the existing wrappers still download PNG and ZIP", async () => {
  // Substitute the browser rasterizer. Keep the real export preparation, Blob handoff and ZIP code.
  const {outputFiles} = await build({
    entryPoints: [fileURLToPath(new URL("../src/studio/export.js", import.meta.url))],
    platform: "node",
    format: "cjs",
    bundle: true,
    packages: "external",
    write: false,
    plugins: [{
      name: "studio-rasterizer-fixture",
      setup(builder) {
        builder.onResolve({filter: /^html-to-image$/}, () => ({path: "canvas", namespace: "fixture"}));
        builder.onLoad({filter: /^canvas$/, namespace: "fixture"}, () => ({
          contents: "export const toCanvas = (element, options) => element.rasterize(options);",
        }));
      },
    }],
  });
  const module = {exports: {}};
  compileFunction(outputFiles[0].text, ["module", "exports", "require"])(module, module.exports, createRequire(import.meta.url));
  const {renderStudioGraphicPngs: renderPngs, exportEventPng, exportCarouselZip} = module.exports;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const downloads = [];
  const renders = [];
  globalThis.window = {
    requestAnimationFrame: (callback) => queueMicrotask(callback),
    setTimeout: (callback) => queueMicrotask(callback),
  };
  globalThis.document = {
    body: {appendChild() {}},
    createElement(tagName) {
      assert.equal(tagName, "a");
      return {
        click() {
          downloads.push({filename: this.download, blob: resolveObjectURL(this.href)});
        },
        remove() {},
      };
    },
  };

  function preview(width, height, label) {
    const blob = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), label], {type: "image/png"});
    return {
      blob,
      nodeType: 1,
      isConnected: true,
      getBoundingClientRect: () => ({width, height}),
      querySelector: () => null,
      querySelectorAll: () => [],
      rasterize({pixelRatio}) {
        assert.equal(pixelRatio, 1);
        renders.push(label);
        return {width, height, toBlob: (callback) => callback(blob)};
      },
    };
  }

  try {
    const primary = preview(1080, 1080, "primary");
    const second = preview(1080, 1350, "second");
    const project = createStudioProject("event-signal-stack");
    project.name = "Winter Event";
    const singleFile = {filename: "winter-event-1x1.png", width: 1080, height: 1080};
    assert.deepEqual(await renderPngs(project, [primary]), [{...singleFile, blob: primary.blob}]);
    assert.deepEqual(downloads, []);
    assert.deepEqual(await exportEventPng(project, primary), singleFile);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].filename, singleFile.filename);
    assert.equal(downloads[0].blob.type, "image/png");
    assert.deepEqual(await downloads[0].blob.arrayBuffer(), await primary.blob.arrayBuffer());

    const carousel = createStudioProject("social-bold-opener");
    carousel.name = "Winter Social";
    carousel.postMode = "carousel";
    carousel.content.format = "square";
    carousel.carouselSlides = [{id: "second", content: {...carousel.content, format: "portrait"}}];
    const files = [
      {filename: "winter-social-s01-1x1.png", width: 1080, height: 1080},
      {filename: "winter-social-s02-4x5.png", width: 1080, height: 1350},
    ];
    assert.deepEqual(await renderPngs(carousel, [primary, second]), [
      {...files[0], blob: primary.blob}, {...files[1], blob: second.blob},
    ]);
    assert.equal(downloads.length, 1);
    const zipName = "winter-social-carousel.zip";
    assert.deepEqual(await exportCarouselZip(carousel, [primary, second]), {filename: zipName, slides: 2, files});
    assert.equal(downloads.length, 2);
    assert.equal(downloads[1].filename, zipName);
    assert.equal(downloads[1].blob.type, "application/zip");
    const archive = unzipSync(new Uint8Array(await downloads[1].blob.arrayBuffer()));
    assert.deepEqual(Object.keys(archive), files.map(({filename}) => filename));
    assert.deepEqual(archive[files[0].filename], new Uint8Array(await primary.blob.arrayBuffer()));
    assert.deepEqual(archive[files[1].filename], new Uint8Array(await second.blob.arrayBuffer()));
    assert.deepEqual(renders, ["primary", "primary", "primary", "second", "primary", "second"]);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});

test("System Print closes a pre-opened window when preparation cannot start", async () => {
  let closed = false;
  const printWindow = {
    close() {
      closed = true;
    },
  };

  await assert.rejects(
    openDocumentSystemPrint({}, null, {printWindow}),
    /pages are not available/u,
  );
  assert.equal(closed, true);
});
