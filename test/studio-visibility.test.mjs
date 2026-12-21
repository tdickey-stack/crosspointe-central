import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";

import {buildSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {TEMPLATE_CATALOG, createDocumentPage, createStudioProject} from "../src/studio/templates.js";

const require = createRequire(import.meta.url);

// Preview modules are JSX and are normally bundled for the browser. Bundle this
// one module in-process so this test verifies the markup Studio actually renders.
const previewBundle = buildSync({
  entryPoints: ["src/studio/previews.jsx"],
  bundle: true,
  format: "cjs",
  platform: "node",
  external: ["react"],
  write: false,
});
const previewModule = {exports: {}};
new Function("require", "module", "exports", previewBundle.outputFiles[0].text)(
  require,
  previewModule,
  previewModule.exports,
);
const {DocumentPagePreview, EventPreview, documentPageHasOverflow} =
  previewModule.exports;

const visibleContent = {
  eyebrow: "A PLACE TO CONNECT",
  eyebrowVisible: true,
  title: "Community Night",
  subtitle: "Come as you are. Leave knowing someone new.",
  subtitleVisible: true,
  date: "SEPTEMBER 18",
  time: "6:30 PM",
  location: "CROSSPOINTE CHURCH",
  cta: "DETAILS AT CENTRAL.CROSSPOINTE.TV",
  format: "square",
  composition: "editorial",
  palette: "charcoal-red",
  flatColor: "charcoal",
  overlayColor: "red",
  overlayBlendMode: "multiply",
  fontKey: "montserrat",
  fontWeight: "template",
  brandMark: "central",
  brandColor: "auto",
  imagePosition: "center",
  focalX: 50,
  focalY: 50,
  imageZoom: 1,
  backgroundImageOpacity: 1,
  backgroundImage: "",
  textAlignment: "left",
  heroMode: "text",
};

function renderPreview(content, editorMode) {
  return renderToStaticMarkup(
    React.createElement(EventPreview, {
      content,
      editorMode,
      templateId: "event-signal-stack",
    }),
  );
}

test("the bug uses official files in both preview and export", () => {
  for (const [brandColor, file] of [["auto", "White-Ink"], ["red", "Red"], ["charcoal", "Charcoal"], ["white", "White-Ink"]]) {
    for (const editor of [true, false]) {
      const html = renderPreview({...visibleContent, brandMark: "bug", brandColor}, editor);
      assert.ok(html.includes(`src="/studio-assets/cp27/bug-${file}.png"`));
      assert.doesNotMatch(html, /is-central|is-full|is-heart/u);
    }
  }
  const paper = renderPreview({...visibleContent, brandMark: "bug", palette: "paper-red"}, false);
  assert.ok(paper.includes('src="/studio-assets/cp27/bug-Red.png"'));
});

test("hidden optional fields leave the editor canvas and export while preserving saved copy", () => {
  const hiddenContent = {
    ...visibleContent,
    eyebrowVisible: false,
    subtitleVisible: false,
  };

  const editorMarkup = renderPreview(hiddenContent, true);
  const exportMarkup = renderPreview(hiddenContent, false);

  assert.equal(hiddenContent.eyebrow, visibleContent.eyebrow);
  assert.equal(hiddenContent.subtitle, visibleContent.subtitle);
  assert.doesNotMatch(editorMarkup, /A PLACE TO CONNECT/u);
  assert.doesNotMatch(editorMarkup, /Come as you are\. Leave knowing someone new\./u);
  assert.doesNotMatch(exportMarkup, /A PLACE TO CONNECT/u);
  assert.doesNotMatch(exportMarkup, /Come as you are\. Leave knowing someone new\./u);
});

test("restoring optional fields displays their unchanged saved text and editor Hide buttons", () => {
  const restoredContent = {
    ...visibleContent,
    eyebrowVisible: true,
    subtitleVisible: true,
  };
  const editorMarkup = renderPreview(restoredContent, true);

  assert.match(editorMarkup, /A PLACE TO CONNECT/u);
  assert.match(editorMarkup, /Come as you are\. Leave knowing someone new\./u);
  assert.match(editorMarkup, /aria-label="Hide Utility label"/u);
  assert.match(editorMarkup, /aria-label="Hide Supporting line"/u);
  assert.equal(restoredContent.eyebrow, visibleContent.eyebrow);
  assert.equal(restoredContent.subtitle, visibleContent.subtitle);
});

test("export previews contain visible optional copy but never editor controls", () => {
  const exportMarkup = renderPreview(visibleContent, false);

  assert.match(exportMarkup, /A PLACE TO CONNECT/u);
  assert.match(exportMarkup, /Come as you are\. Leave knowing someone new\./u);
  assert.doesNotMatch(exportMarkup, /event-field-visibility-toggle/u);
  assert.doesNotMatch(exportMarkup, /aria-label="(?:Hide|Show) (?:Utility label|Supporting line)"/u);
});

test("every social layout renders the slide's swipe text in the carousel canvas and export", () => {
  for (const template of TEMPLATE_CATALOG.filter((item) => item.kind === "social")) {
    const {content} = createStudioProject(template.id);
    const render = (swipeCue, isCarousel, editorMode) => renderToStaticMarkup(
      React.createElement(EventPreview, {
        templateId: template.id,
        content: {...content, swipeCue},
        isCarousel,
        editorMode,
      }),
    );
    for (const editorMode of [false, true]) {
      assert.match(render("swipe-more", true, editorMode), />Swipe for more</iu, template.id);
      assert.doesNotMatch(render("off", true, editorMode), /data-swipe-cue=/u, template.id);
      assert.doesNotMatch(render("swipe-more", false, editorMode), />Swipe for more</iu, template.id);
    }
  }
});

test("editorial previews and exports use the saved headline accent", () => {
  for (const templateId of ["social-bold-opener", "social-split-editorial", "social-cloud-statement", "event-bold-opener"]) {
    const {content} = createStudioProject(templateId);
    for (const editorMode of [true, false]) {
      const markup = renderToStaticMarkup(React.createElement(EventPreview, {
        templateId, editorMode, content: {...content, accentTextColor: "#69e2ab"},
      }));
      assert.match(markup, /--editorial-accent:#69e2ab/u, templateId);
    }
  }
});

test("document overflow checks meaningful content regions without treating directory card clamps as errors", () => {
  const overflowingBlocks = {
    clientHeight: 100,
    scrollHeight: 130,
    clientWidth: 100,
    scrollWidth: 100,
  };
  const root = {
    clientHeight: 200,
    scrollHeight: 200,
    clientWidth: 150,
    scrollWidth: 150,
    querySelectorAll(selector) {
      return selector === ".content-page-blocks" ? [overflowingBlocks] : [];
    },
  };
  assert.equal(documentPageHasOverflow(root, "document-content-page"), true);

  const intentionallyClampedCard = {
    clientHeight: 50,
    scrollHeight: 90,
    clientWidth: 50,
    scrollWidth: 50,
  };
  root.querySelectorAll = (selector) =>
    selector === ".directory-card-copy" ? [intentionallyClampedCard] : [];
  assert.equal(documentPageHasOverflow(root, "document-directory"), false);
});

test("one-pager cards ignore padding-only scroll metrics", () => {
  const paddedCard = {
    clientHeight: 108,
    scrollHeight: 125,
    clientWidth: 200,
    scrollWidth: 200,
  };
  const root = {
    clientHeight: 660,
    scrollHeight: 660,
    clientWidth: 510,
    scrollWidth: 510,
    querySelectorAll(selector) {
      if ([".policy-list-card", ".policy-owner-card"].includes(selector)) {
        return [paddedCard];
      }
      return [];
    },
  };

  assert.equal(documentPageHasOverflow(root, "document-one-pager"), false);
});

test("one-pager preview renders every retained draft item instead of silently omitting excess copy", () => {
  const page = createDocumentPage("document-one-pager");
  page.content.ownerItemsText = [
    "First responsibility",
    "Second responsibility",
    "Third responsibility",
    "Fourth responsibility",
  ].join("\n");
  page.content.ownerItems = [
    "First responsibility",
    "Second responsibility",
    "Third responsibility",
  ];

  const markup = renderToStaticMarkup(
    React.createElement(DocumentPagePreview, {
      page,
      pageNumber: 1,
      pageCount: 1,
    }),
  );

  assert.match(markup, /Fourth responsibility/u);
  assert.match(markup, /--policy-owner-columns:4/u);
});

test("every default document page reaches its distinct SSR renderer", () => {
  const expectedClasses = {
    "document-one-pager": "studio-policy-document",
    "document-checklist": "studio-checklist-document",
    "document-signup-sheet": "studio-signup-document",
    "document-directory": "studio-directory-document",
    "document-content-page": "studio-content-document",
  };

  Object.entries(expectedClasses).forEach(([templateId, className]) => {
    const markup = renderToStaticMarkup(
      React.createElement(DocumentPagePreview, {
        page: createDocumentPage(templateId),
        pageNumber: 1,
        pageCount: 1,
      }),
    );
    assert.match(markup, new RegExp(`class="${className}"`, "u"), templateId);
    assert.doesNotMatch(markup, /data-studio-layout-error/u, templateId);
  });
});
