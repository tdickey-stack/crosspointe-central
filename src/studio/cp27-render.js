import {cropDefaults, formats, palettes, photoNames} from "./cp27-model.js";

// Keep only the assets actually requested by the editor. Share in-flight loads
// across keystrokes and let the next edit retry any interrupted downloads.
const resources = new Map();

async function loadAsset(file, family, weight) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    const response = await fetch(`/studio-assets/cp27/${file}`, {
      signal: abort.signal,
      mode: "same-origin",
    });
    if (!response.ok) throw new Error(`Could not load ${file}.`);
    const bytes = await response.arrayBuffer();
    const type = file.endsWith(".ttf") ? "font/ttf" : file.endsWith(".png") ? "image/png" : "image/jpeg";
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([bytes], {type}));
    });
    if (family) {
      // The rest of Studio can have a different version of Montserrat loaded.
      const face = new FontFace(`CP27 ${family}`, bytes, {weight});
      document.fonts.add(await face.load());
      return `@font-face{font-family:"${family}";font-weight:${weight};src:url(${url}) format("truetype")}`;
    }
    const image = new Image();
    image.src = url;
    await image.decode();
    return {url, w: image.naturalWidth, h: image.naturalHeight};
  } finally {
    clearTimeout(timeout);
  }
}

function asset(file, family, weight) {
  if (!resources.has(file)) {
    resources.set(
      file,
      loadAsset(file, family, weight).catch((error) => {
        resources.delete(file);
        throw error;
      }),
    );
  }
  return resources.get(file);
}

function photoSource({custom, photo}) {
  if (custom) {
    const {url, w, h} = custom;
    if (
      typeof url !== "string" ||
      !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/u.test(url) ||
      !Number.isSafeInteger(w) ||
      !Number.isSafeInteger(h) ||
      w <= 0 ||
      h <= 0
    ) {
      throw new Error("Select a JPG, PNG, or WebP photo from Studio.");
    }
    return custom;
  }
  if (!Number.isInteger(photo) || photo < 0 || photo >= photoNames.length) {
    throw new Error("Select a photo from the 2027 collection.");
  }
  return asset(`photo-${photo}.jpg`);
}

const entities = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"};
function xml(text) {
  return String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, "\ufffd")
    .replace(/[&<>"']/gu, (character) => entities[character]);
}

const n = (value) => Number(value.toFixed(3));
const path = (points, fill, attrs = "") => `<path d="${points}" fill="${fill}" ${attrs}/>`;
const stripe = (points, color, width) =>
  path(points, "none", `stroke="${color}" stroke-width="${width}" stroke-linejoin="miter"`);
const image = (source, x, y, w, h, id, extra = "") =>
  `<image id="${id}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" xlink:href="${source.url}" ${extra}/>`;

// Optical spacing overrides from the 2027 Montserrat display lettering.
const kerning = {
  XT: 0.055,
  EX: 0.022,
  ST: 0.012,
  TA: 0.012,
  RT: 0.019,
  AR: 0.007,
  CT: 0.032,
  EW: 0.018,
  PO: 0.009,
  "E?": 0.025,
  PS: 0.009,
  TE: 0.012,
  TI: 0.009,
};

function lettering(wide, foreground) {
  const ctx = document.createElement("canvas").getContext("2d");
  const lettering = {tight: false, measure, label, headline};

  function measure(text, weight, track, family = "Montserrat", optical = true) {
    ctx.font = `${weight} 500px "CP27 ${family}"`;
    ctx.letterSpacing = `${track * 500}px`;
    ctx.fontKerning = "normal";
    const bounds = ctx.measureText(text);
    const gaps =
      optical && weight > 800
        ? Array.from(text, (_, i) => (i ? kerning[text.slice(i - 1, i + 1)] || 0 : 0))
        : [];
    const width = (bounds.actualBoundingBoxLeft + bounds.actualBoundingBoxRight) / 500;
    return {
      w: width + gaps.reduce((sum, gap) => sum + gap, 0),
      left: bounds.actualBoundingBoxLeft / 500,
      gaps,
    };
  }

  function font(id, family, size, weight, track, color) {
    const threshold = id.startsWith("Title") ? (wide ? 122 : 98) : wide ? 36 : 29;
    if (n(size) < threshold) lettering.tight = true;
    return `id="${id}" font-family="${family}" font-size="${n(size)}" font-weight="${weight}" letter-spacing="${n(track * size)}" fill="${color}"`;
  }

  function label(
    text,
    id,
    x,
    y,
    sizeLimit,
    maxWidth,
    weight,
    track,
    center = false,
    color = foreground,
    stretch = 1,
    skew = 0,
  ) {
    if (!text) return "";
    const metrics = measure(text, weight, track);
    const size = Math.min(sizeLimit, maxWidth / Math.max(0.01, metrics.w * stretch));
    const left = x - (center ? metrics.w * size * stretch * 0.5 : 0);
    const dx = metrics.gaps.some(Boolean)
      ? `dx="${metrics.gaps.map((value) => n(value * size)).join(" ")}" `
      : "";
    const transform = `translate(${n(left)} ${n(y)}) skewX(${skew}) scale(${n(stretch)} 1)`;
    return `<text ${dx}${font(id, "Montserrat", size, weight, track, color)} transform="${transform}" x="${n(size * metrics.left)}" y="0">${xml(text)}</text>`;
  }

  // The cover and poster headlines use a shared size and native font spacing.
  function headline(lines, condensed, x, centerY, maxWidth, limit, secondColor) {
    const family = condensed ? "Barlow Condensed" : "Montserrat";
    const weight = condensed ? 800 : 820;
    const track = condensed ? -0.015 : -0.054;
    const metrics = lines.map((text) => measure(text, weight, track, family, false));
    const size = Math.min(limit, maxWidth / Math.max(metrics[0].w, metrics[1].w, 0.001));
    const leading = lines.every(Boolean) ? size * (condensed ? 0.766 : 0.874) : 0;
    return lines
      .map((text, i) => {
        if (!text) return "";
        const left = x + metrics[i].left * size;
        const y = centerY + size * 0.35 + (i - 0.5) * leading;
        const attrs = font(`Title-${i + 1}`, family, size, weight, track, i ? secondColor : foreground);
        return `<text ${attrs} x="${n(left)}" y="${n(y)}">${xml(text)}</text>`;
      })
      .join("");
  }

  return lettering;
}

export async function renderArtwork(design, format) {
  const d = design;
  if (!Object.hasOwn(formats, format) || !Object.hasOwn(palettes, d.color)) {
    throw new Error("Choose a 2027 format and palette.");
  }
  const [width, height] = formats[format];
  const p = palettes[d.color];
  const red = d.color === "Red";
  const wide = format === "Screen";
  const square = format === "Square";
  const story = format === "Story";
  const cover = d.art === "cover";
  const cohort = d.art === "cohort";
  const poster = d.art === "poster";
  const block = d.art === "block";
  const condensed = (cover || poster || cohort) && d.face === "condensed";
  const bugFile = d.logo === "bug" ? "bug-Red.png" : d.logo === "bug-white" ? "bug-White-Ink.png" : "";

  const [photo, mark, texture, montserrat, barlow] = await Promise.all([
    cover || poster || cohort || d.art === "photo" ? photoSource(d) : null,
    d.plate ? null : asset(bugFile || `logo-${p.logo}.png`),
    d.grain !== false ? asset("texture.jpg") : null,
    asset("Montserrat-VariableFont_wght.ttf", "Montserrat", "100 900"),
    condensed && !d.plate ? asset("BarlowCondensed-ExtraBold.ttf", "Barlow Condensed", "800") : "",
  ]);

  const rect = (fill) => `<rect width="${width}" height="${height}" fill="${fill}"/>`;
  function logo(x, y, size) {
    if (!mark) return "";
    if (!bugFile) return image(mark, x, y, size, (size * mark.h) / mark.w, "CrossPointe");

    // Keep the circle clear of the headline, including in the narrow band below a photo.
    const bug = (left, top, diameter) => image(mark, left, top, diameter, diameter, "CrossPointe");
    if (block || d.art === "type") {
      const diameter = wide ? 136 : 144;
      return bug((width - diameter) / 2, wide ? 54 : y, diameter);
    }
    if (wide) return bug(x, 72, 144);
    if (d.art === "photo") return story ? bug(x, y, 144) : bug(x, y - 20, square ? 96 : 120);
    return bug(x, y - (poster ? 10 : 18), square ? 96 : story ? 108 : 100);
  }
  const text = lettering(wide, p.fg);
  const {measure, label} = text;
  const lines = [d.one.trim(), d.two.trim()];
  const [a, b] = lines.map((line) => line.toUpperCase());
  const single = !a || !b;
  let defs = "";
  let base = rect(p.bg);
  let art = "";
  let ink = "";

  function clippedPhoto(outline, x, y, w, h) {
    const {px, py, zoom} = {...cropDefaults(d, format), ...d.crops?.[format]};
    const scale = Math.max(w / photo.w, h / photo.h) * zoom;
    const iw = photo.w * scale;
    const ih = photo.h * scale;
    defs += `<clipPath id="PhotoArea">${outline}</clipPath>`;
    if (d.mono) {
      defs +=
        '<filter id="Mono" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter>';
    }
    const filter = d.mono ? 'filter="url(#Mono)"' : "";
    const attrs = d.art === "photo" ? filter : `${filter} preserveAspectRatio="none"`;
    const img = image(photo, x + (w - iw) * px, y + (h - ih) * py, iw, ih, "Photo", attrs);
    return `<g clip-path="url(#PhotoArea)">${img}</g>`;
  }

  if (cohort) {
    const x = wide ? 96 : 70;
    const accent = red ? "#fff8ec" : d.color === "Wine" ? p.tint : p.accent;
    const emphasis = d.color === "Paper" || d.color === "Blush" ? "#aa2523" : accent;
    const seam = square ? 430 : story ? 905 : 592;
    const markY = wide ? 86 : seam + 36;
    if (wide) {
      art += clippedPhoto(path("M1074 0H1920V730L954 816Z", "#fff"), 954, 0, 966, 816);
    } else {
      art += clippedPhoto(
        path("M0 0H1080V" + (seam - 98) + "L0 " + seam + "Z", "#fff"),
        0,
        0,
        1080,
        seam,
      );
    }
    // Six strokes, one for each week of Foundations.
    for (let i = 0; i < 6; i++) {
      const left = (wide ? 1488 : 787) + i * (wide ? 55 : 34);
      art += path(
        "M" + left + " " + (wide ? 857 : markY) + (wide ? "h36l-18 90h-36Z" : "h22l-11 54h-22Z"),
        accent,
      );
    }
    ink += logo(x, markY + 3, wide ? 306 : 246);
    const center = wide ? 490 : square ? 703 : story ? 1229 : 905;
    const limit = square ? (condensed ? 170 : 140) : condensed ? 218 : 156;
    const span = wide ? 826 : 938;
    if (d.id === "After Foundations" && !single) {
      const headlineSize = square ? 133 : 158;
      ink += label(a, "Series", x, center - (square ? 62 : 78), wide ? 56 : 50, span, 750, 0.048);
      if (wide && !condensed) {
        ink += label(
          lines[1],
          "Title-2",
          x,
          center + 91,
          headlineSize,
          span,
          820,
          -0.054,
          false,
          emphasis,
          0.9,
        );
      } else {
        ink += text.headline(
          ["", condensed ? b : lines[1]],
          condensed,
          x,
          center + 46,
          span,
          condensed ? limit : headlineSize,
          emphasis,
        );
      }
    } else {
      ink += text.headline(condensed ? [a, b] : lines, condensed, x, center, span, limit, emphasis);
    }
    const bottom = wide ? 960 : square ? 997 : story ? 1648 : 1255;
    const area = wide ? 1070 : 940;
    ink += label(
      d.lead,
      "Invitation",
      x,
      bottom - (d.action ? (square ? 61 : 74) : 0),
      wide ? 43 : square ? 38 : 43,
      area,
      530,
      -0.017,
    );
    ink += label(d.action, "Response", x, bottom, wide ? 53 : square ? 45 : 50, area, 760, -0.021);
  } else if (cover || poster) {
    const dark = d.color === "Charcoal" || d.color === "Wine";
    const field = d.color === "Charcoal" ? "#17191c" : d.color === "Wine" ? "#4b1925" : p.bg;
    const accent = red ? "#27272a" : d.color === "Wine" ? "#fac8c3" : "#ef3e2d";
    base = rect(field);

    function gradient(id, vertical, stops) {
      const colors = stops
        .map(
          ([offset, opacity]) =>
            `<stop offset="${offset}" stop-color="${field}" stop-opacity="${opacity}"/>`,
        )
        .join("");
      defs += `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${colors}</linearGradient>`;
      return rect(`url(#${id})`);
    }

    if (cover) {
      const offsets = {0: 754, 9: 712, 2: 704, 17: 768, 4: 646, 5: 646, 7: 634};
      const left = wide ? (offsets[d.photo] ?? 538) : 0;
      const cut = wide ? height : square ? 654 : story ? 1180 : 826;
      const outline = `<rect x="${left}" y="0" width="${width - left}" height="${cut}"/>`;
      art += clippedPhoto(outline, left, 0, width - left, cut);
      if (wide) {
        const edge = left / width;
        art += gradient("Field", false, [
          [0, 1],
          [edge + 0.003, 1],
          [edge + 0.065, 0.78],
          [edge + 0.15, 0.24],
          [edge + 0.25, 0],
        ]);
        art += gradient("Floor", true, [
          [0, 0],
          [0.64, 0],
          [1, 0.36],
        ]);
      } else {
        art += gradient("Field", true, [
          [0, 0],
          [0.262, 0],
          [0.37, 0.2],
          [0.42, 0.69],
          [0.5, 0.99],
          [cut / height - 0.002, 1],
          [1, 1],
        ]);
      }
      const tip = wide ? 138 : square ? 85 : 124;
      const rise = tip * 2.78;
      art += path(`M${width} ${height}h-${tip}l${tip} -${rise}Z`, accent);
      art += path(
        `M${width - tip * 1.17} ${height}h-${tip * 0.21}l${tip * 1.38} -${rise * 1.38}v${rise * 0.21}Z`,
        accent,
      );
    } else {
      const left = wide ? 915 : 0;
      const cut = wide ? height : square ? 404 : story ? 850 : 555;
      const outline = wide ? "M1048 0H1920V1080H915Z" : `M0 0H1080V${cut - 50}L0 ${cut}Z`;
      art += clippedPhoto(path(outline, "#fff"), left, 0, width - left, cut);
      art += path(
        wide
          ? "M952 82h52l-34 181h-52Z M882 82h52l-34 181h-52Z"
          : `M896 ${cut - 117}h47l-40 155h-47Z M956 ${cut - 117}h47l-40 155h-47Z`,
        accent,
      );
    }

    const x = wide ? 106 : 70;
    const logoY = cover ? (story ? 889 : square ? 438 : 635) : story ? 906 : square ? 435 : 600;
    ink += logo(x, wide ? 85 : logoY, wide ? 302 : story ? 280 : 236);
    const maxWidth = wide ? (cover ? 837 : 778) : 938;
    const center = cover
      ? wide
        ? 498
        : square
          ? 664
          : story
            ? 1195
            : 892
      : wide
        ? 490
        : square
          ? 670
          : story
            ? 1227
            : 887;
    const limit = condensed
      ? wide
        ? 310
        : square
          ? 161
          : story
            ? 253
            : 203
      : wide
        ? 212
        : square
          ? 137
          : story
            ? 198
            : 160;
    const secondColor = cover ? (dark ? accent : red ? "#fff8ec" : "#aa2523") : p.fg;
    ink += text.headline(condensed ? [a, b] : lines, condensed, x, center, maxWidth, limit, secondColor);
    const bottom = wide ? 951 : square ? 986 : story ? 1660 : 1260;
    const spacing = wide ? 67 : story ? 74 : square ? 58 : 65;
    const area = wide ? 744 : 854;
    ink += label(
      d.lead,
      "Invitation",
      x,
      bottom - (d.action ? spacing : 0),
      wide ? 43 : square ? 36 : 42,
      area,
      500,
      -0.017,
    );
    ink += label(d.action, "Response", x, bottom, wide ? 52 : square ? 43 : 49, area, 740, -0.019);
  } else if (d.art === "photo") {
    const left = wide ? 804 : 0;
    const top = wide ? 0 : square ? 589 : story ? 992 : 728;
    const split = wide ? "M1162 0H1920V1080H804Z" : `M0 ${top + 85}L1080 ${top}V${height}H0Z`;
    art += clippedPhoto(path(split, "#fff"), left, top, width - left, height - top);
    art += path(
      wide ? "M1129 0H1163L805 1080H771Z" : `M0 ${top + 57}L1080 ${top - 28}V${top}L0 ${top + 85}Z`,
      red ? "#fac8c3" : p.accent,
    );
    const x = wide ? 108 : 72;
    ink += logo(x, wide ? 91 : story ? 230 : square ? 51 : 65, wide ? 309 : square ? 209 : 245);
    const weight = 815;
    const track = -0.016;
    const maxWidth = wide ? 793 : 906;
    const size = Math.min(
      wide ? 198 : square ? 132 : story ? 183 : 159,
      maxWidth / measure(a, weight, track).w,
      (wide ? 745 : maxWidth) / measure(b, weight, track).w,
    );
    const center = wide ? 476 : square ? 255 : story ? 565 : 334;
    const offset = single ? 0 : (size * 0.784) / 2;
    const titleY = center + size * 0.35;
    ink += label(a, "Title-1", x, titleY - offset, size, maxWidth, weight, track);
    ink += label(b, "Title-2", x, titleY + offset, size, maxWidth, weight, track);
    const bottom = wide ? 930 : square ? 535 : story ? 921 : 663;
    const lineY = wide ? 755 : square ? 409 : story ? 771 : 525;
    const length = wide ? 154 : 118;
    art += path(`M${x} ${lineY}h${length}l-6 15h-${length}Z`, red ? "#fff8ec" : p.accent);
    const max = wide ? 657 : 862;
    ink += label(
      d.lead,
      "Invitation",
      x,
      bottom - (d.action ? (square ? 53 : 64) : 0),
      square ? 35 : 41,
      max,
      500,
      -0.02,
    );
    ink += label(d.action, "Response", x, bottom, wide ? 50 : square ? 44 : 48, max, 750, -0.022);
  } else {
    const cx = width / 2;
    const cy = wide ? 514 : square ? 509 : story ? 892 : 631;
    ink += logo(cx - (wide ? 155 : 137), wide ? 81 : story ? 250 : square ? 88 : 102, wide ? 310 : 274);

    if (block) {
      const flat = red
        ? "#b42823"
        : d.color === "Blush"
          ? "#f7998d"
          : d.color === "Charcoal"
            ? "#64242e"
            : "#fac8c3";
      const h = wide ? 761 : square ? 336 : story ? 585 : 482;
      const w = wide ? 296 : square ? 168 : story ? 316 : 214;
      const corner =
        path(`M0 0H${w}L0 ${h}Z`, flat) +
        path(`M0 0H${w * 0.49}L0 ${h * 0.49}Z`, p.accent) +
        path(`M${w * 0.62} 0H${w * 0.675}L0 ${h * 0.675}V${h * 0.62}Z`, p.accent);
      art += corner + `<g transform="translate(${width} ${height}) rotate(180)">${corner}</g>`;

      const centerY = cy + (wide ? 7 : 0);
      const limit = wide ? 1205 : 792;
      const weight = 855;
      const track = -0.013;
      const first = measure(a, weight, track).w;
      const second = measure(b, weight, track).w;
      const max1 = Math.min(wide ? 234 : 179, limit / first);
      const max2 = Math.min(wide ? 260 : 190, (limit * 0.875) / second);
      const size1 = Math.min(max1, max2 * 1.2);
      const size2 = Math.min(max2, max1 * 1.27);
      const delta = wide ? 39 : 26;
      const offset = wide ? 60 : 34;
      const x = cx + offset;
      const y = centerY + (0.7 * size1 - 0.98 * size2 - delta) * 0.5;
      if (!single) {
        const half = size2 * second * 0.5 + size2 * 0.25;
        const rise = size2 * 0.99;
        const slant = rise * 0.36;
        art += path(
          `M${n(x - half + slant / 2)} ${n(y + delta)}h${n(2 * half)}l${n(-slant)} ${n(rise)}h-${n(2 * half)}Z`,
          p.accent,
        );
      }
      ink += label(
        a,
        "Title-1",
        cx - offset,
        single ? centerY + size1 * 0.35 : y,
        size1,
        limit,
        weight,
        track,
        true,
      );
      ink += label(
        b,
        "Title-2",
        x,
        single ? centerY + size2 * 0.35 : y + delta + 0.845 * size2,
        size2,
        limit,
        weight,
        track,
        true,
        single ? p.fg : "#fff8ec",
      );
    } else {
      defs += `<radialGradient id="Glow" cx="66%" cy="37%" r="79%"><stop offset="0" stop-color="${p.faint}"/><stop offset=".69" stop-color="${p.bg}"/><stop offset="1" stop-color="${p.dark}"/></radialGradient>`;
      base = rect("url(#Glow)");
      const factor = wide ? 1 : square ? 0.74 : story ? 0.99 : 0.82;
      const limit = wide ? 1340 : 803;
      const track = -0.008;
      const weight = 900;
      const lengths = [a, b].map((line) => measure(line, weight, track).w);
      const maxima = lengths.map((length) => Math.min(wide ? 277 : 208, limit / (length * 1.18 || 1)));
      const sizes = single
        ? maxima
        : maxima.map((max, i) => Math.min(max, Math.max(1, maxima[1 - i]) * 1.45));
      const stretch = sizes.map((size, i) =>
        Math.min(wide ? 1.27 : 1.19, limit / ((lengths[i] || 1) * size)),
      );
      const offset = single ? 0 : wide ? 106 : 51;
      const dy = (sizes[0] + sizes[1]) * 0.029;
      const baselines = single
        ? sizes.map((size) => cy + 0.35 * size)
        : [cy + 0.35 * (sizes[0] - sizes[1]) - dy, cy + 0.35 * (sizes[0] + sizes[1]) + dy];

      const rx = wide ? 587 : 350;
      const ry =
        (single ? Math.max(...sizes) * 0.35 : (sizes[0] + sizes[1]) * 0.353 + dy) +
        (wide ? 74 : square ? 69 : 104);
      const slope = 0.68;
      const ribbon = (shift) =>
        `M-40 ${n(cy - ry * 0.6 + shift * 42)} H${n(cx + rx - shift * 77)} L${n(cx + rx - ry * 1.2 * slope - shift * 77)} ${n(cy + ry * 0.6 + shift * 42)} H${width + 40}`;
      art += stripe(ribbon(0), p.faint, wide ? 26 : 18);
      art += stripe(ribbon(factor), p.faint, wide ? 6 : 4);
      const bar = wide ? 152 : 110;
      art += path(
        `M${n(cx + ry * slope - bar / 2)} ${n(cy - ry)}h${bar}l${n(-2 * ry * slope)} ${n(2 * ry)}h-${bar}Z`,
        p.accent,
      );
      ink += label(
        a,
        "Title-1",
        cx - offset - 0.075 * sizes[0],
        baselines[0],
        sizes[0],
        limit,
        weight,
        track,
        true,
        p.fg,
        stretch[0],
        -12,
      );
      ink += label(
        b,
        "Title-2",
        cx + offset - 0.075 * sizes[1],
        baselines[1],
        sizes[1],
        limit,
        weight,
        track,
        true,
        p.fg,
        stretch[1],
        -12,
      );
    }
    const bottom = wide ? 968 : story ? 1443 : square ? 923 : 1118;
    const space = wide ? 65 : square ? 57 : 70;
    ink += label(
      d.lead,
      "Invitation",
      cx,
      bottom - (d.action ? space : 0),
      wide ? 42 : square ? 35 : 40,
      width * (block ? 0.73 : 0.85),
      500,
      -0.013,
      true,
    );
    ink += label(
      d.action,
      "Response",
      cx,
      bottom,
      wide ? 54 : square ? 45 : 51,
      width * (block ? 0.73 : 0.87),
      720,
      -0.02,
      true,
    );
  }

  let grain = "";
  if (texture) {
    const tile = image(texture, 0, 0, 480, 480, "Texture");
    defs += `<pattern id="Grain" patternUnits="userSpaceOnUse" width="480" height="480">${tile}</pattern>`;
    const opacity = cover || poster || cohort ? 0.048 : d.art === "photo" ? 0.055 : 0.11;
    grain = `<g opacity="${opacity}">${rect("url(#Grain)")}</g>`;
  }
  const fonts = d.plate ? "" : `<style>${montserrat}${barlow}</style>`;
  const message = d.plate ? "" : `<g id="Message">${ink}</g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<title>${xml(d.id)}</title><defs>${fonts}${defs}</defs>${base}<g id="Artwork">${art}</g>${grain}${message}</svg>`;
  return {svg, width, height, tight: !d.plate && text.tight};
}

export async function artworkPng(svg) {
  const url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml;charset=utf-8"}));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not export the 2027 PNG."))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
