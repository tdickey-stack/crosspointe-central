import {defaultWelcomeSlides, publishedSteps, sundayArtwork} from "./central-public-2027.js?v=3";
import {artworkSource, destinations, devHosting, previewRecord, slideProblem} from "./central-public-artwork.js?v=1";

function el(tag, cls = "", value) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (value != null) n.textContent = value;
  return n;
}
function button(label, action, disabled = false) {
  const b = el("button", "ce-button", label);
  b.type = "button";
  b.disabled = disabled;
  b.addEventListener("click", action);
  return b;
}
function field(label, control) {
  const wrap = el("label", "ce-field");
  wrap.append(el("span", "", label), control);
  return wrap;
}
function input(label, obj, key, limit, update, placeholder = "") {
  const n = el(key === "description" ? "textarea" : "input");
  n.maxLength = limit;
  n.value = obj[key] || "";
  n.placeholder = placeholder;
  n.addEventListener("input", () => { obj[key] = n.value; update(); });
  return field(label, n);
}
function picture(source) {
  const image = el("img");
  image.alt = "";
  image.src = source;
  return image;
}

async function readImage(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG or WebP up to 10 MB.");
  }
  const url = URL.createObjectURL(file);
  const image = picture(url);
  try { await image.decode(); }
  catch { throw new Error("This image could not be opened. Choose another file."); }
  finally { URL.revokeObjectURL(url); }
  if (image.naturalWidth * image.naturalHeight > 40000000 ||
      Math.max(image.naturalWidth, image.naturalHeight) > 16384) {
    throw new Error("Choose an image up to 40 megapixels and 16,384 pixels on each side.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read the image."));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export async function mountArtworkEditor(root, {section, draft, data, editable, upload, change, timing}) {
  const home = section === "hubSettings";
  const preview = devHosting();
  if (preview) {
    const saved = await previewRecord(section);
    // Preview files and edits must never enter an authenticated publish payload.
    draft = structuredClone({...(home ? data.settings : data.sunday), ...saved});
  }
  const defaults = () => defaultWelcomeSlides(preview ? data.settings : draft, publishedSteps(data));
  let slides = draft.hero_slides?.length ? draft.hero_slides : defaults();
  let current = 0;
  let busy = false;
  const form = el("fieldset", "ce-form");
  const status = el("p", "ce-status");
  status.setAttribute("role", "status");
  const title = el("h3", "", home ? "Homepage slides" : "Sermon series artwork");
  root.classList.add("ce-editor");
  const info = el("p", "ce-note", home ?
    "Edit a slide or add your own. Custom slides replace the automatic selection until you restore it." :
    "Use a 16:9 graphic for the best fit. It stays on Home and in Sunday Mode until you replace or remove it.");
  if (preview && change && editable) {
    info.append(" On dev, use Save preview to keep artwork changes in this browser. The regular publish action still affects live content.");
  }
  const footer = el("div", "ce-row ce-foot");
  root.replaceChildren(title, info, form, status, footer);
  const problem = () => busy ? "Wait for the image to finish uploading." :
    home ? slideProblem(draft.hero_slides || []) : "";
  root.artworkProblem = problem;
  root.showArtworkError = message => report(message, true);
  function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle("is-error", error);
  }
  function update() {
    if (home) draft.hero_slides = slides;
    if (!preview) change();
    report(preview ? "Unsaved preview changes" : "");
  }
  function picker(setImage) {
    const file = el("input");
    file.type = "file";
    file.accept = "image/jpeg,image/png,image/webp";
    file.addEventListener("change", async () => {
      const selected = file.files[0];
      if (!selected || busy || !editable) return;
      busy = true;
      form.disabled = true;
      report(preview ? "Reading image…" : "Uploading image…");
      try {
        const encoded = await readImage(selected);
        const url = preview ? encoded : await upload(encoded);
        if (!artworkSource(url, section)) throw new Error("The upload did not return a valid image.");
        setImage(url);
        update();
        render();
        report(preview ? "Image ready. Save the preview to see it on Central." :
          "Image uploaded. Publish or submit your changes to use it.");
      } catch (error) {
        report(error.message || "Could not upload the file.", true);
      } finally {
        busy = false;
        file.value = "";
        form.disabled = !editable;
      }
    });
    const label = field(home ? "Change slide photo" : "Upload series graphic", file);
    label.append(el("small", "", "JPG, PNG or WebP · Up to 10 MB"));
    return label;
  }

  function series() {
    const wrapper = el("div", "ce-series");
    const src = artworkSource(draft.series_image_url, section);
    const image = picture(src || sundayArtwork(draft.series));
    image.alt = "Current series graphic";
    const panel = el("div", "ce-stack");
    panel.append(el("strong", "", src ? "Uploaded graphic" : "Default graphic"),
      picker(url => { draft.series_image_url = url; }));
    if (src) panel.append(button("Remove graphic", () => {
      draft.series_image_url = "";
      update();
      render();
    }));
    wrapper.append(image, panel);
    form.append(wrapper);
  }

  function buttonFields(card, item, index, paint) {
    const row = el("div", "ce-links");
    const dest = el("select");
    const link = input("Website address", item, "url", 2048, paint, "https://");
    const internal = Object.hasOwn(destinations, item.url);
    dest.add(new Option("Website", ""));
    for (const [key, name] of Object.entries(destinations)) {
      if (key === "#next-step" && item.url !== key) continue;
      dest.add(new Option(name, key));
    }
    dest.value = internal ? item.url : "";
    link.hidden = internal;
    let lastWeb = internal ? "" : item.url;
    dest.addEventListener("change", () => {
      if (!link.hidden) lastWeb = item.url;
      link.hidden = !!dest.value;
      item.url = dest.value || lastWeb;
      link.querySelector("input").value = lastWeb;
      paint();
    });
    row.append(input("Button " + (index + 1) + " text", item, "label", 40, paint),
      field("Go to", dest), link, button("Remove button", () => {
        card.buttons.splice(index, 1);
        update();
        render();
      }));
    form.append(row);
  }

  function showSlide() {
    const tabs = el("div", "ce-tabs");
    const slide = slides[current];
    slides.forEach((item, i) => {
      const tab = button("", () => { current = i; render(); });
      tab.setAttribute("aria-pressed", String(i === current));
      tab.append(picture(artworkSource(item.image_url, section) || "/studio-assets/cp27/photo-5.jpg"),
        el("span", "", (i + 1) + ". " + (item.heading || "Untitled")));
      tabs.append(tab);
    });
    const order = el("div", "ce-row");
    const move = delta => {
      const next = current + delta;
      [slides[current], slides[next]] = [slides[next], slides[current]];
      current = next;
      update();
      render();
    };
    const add = button("+ Add slide", () => {
      slides.push({eyebrow: "", heading: "", accent: "", description: "",
        image_url: "/studio-assets/cp27/photo-5.jpg", buttons: []});
      current = slides.length - 1;
      update();
      render();
      form.querySelector('[placeholder="Main headline"]').focus();
    }, slides.length >= 10);
    add.classList.add("ce-primary");
    order.append(button("← Earlier", () => move(-1), current === 0),
      button("Later →", () => move(1), current === slides.length - 1),
      button("Remove slide", () => {
        if (!confirm("Remove this slide from the slideshow?")) return;
        slides.splice(current, 1);
        current = Math.min(current, slides.length - 1);
        update();
        render();
      }, slides.length === 1), add);
    const art = el("div", "ce-art");
    const copy = el("div", "ce-copy");
    art.append(copy, picture(artworkSource(slide.image_url, section) || "/studio-assets/cp27/photo-5.jpg"));
    const paint = () => {
      copy.replaceChildren(el("small", "", slide.eyebrow), el("b", "", slide.heading || "Your heading"));
      if (slide.accent) copy.append(el("b", "ce-band", slide.accent));
      if (slide.description) copy.append(el("p", "", slide.description));
      if (slide.buttons.length) {
        const ctas = el("div", "ce-pills");
        for (const btn of slide.buttons) ctas.append(el("span", "", btn.label || "Button"));
        copy.append(ctas);
      }
      tabs.querySelector('[aria-pressed=true] span').textContent =
        (current + 1) + ". " + (slide.heading || "Untitled");
    };
    const edit = () => { update(); paint(); };
    const fields = el("div", "ce-grid");
    fields.append(input("Small heading", slide, "eyebrow", 60, edit, "Welcome to Central"),
      picker(url => {slide.image_url = url;}),
      input("Headline", slide, "heading", 90, edit, "Main headline"),
      input("Highlighted line", slide, "accent", 30, edit, "Text on the red band"),
      input("Description", slide, "description", 360, edit));
    form.append(tabs, order, art, fields);
    slide.buttons.forEach((item, i) => buttonFields(slide, item, i, edit));
    const menu = el("div", "ce-row");
    if (slide.buttons.length < 2) menu.append(button("+ Add button", () => {
      slide.buttons.push({label: "", url: ""});
      update();
      render();
    }));
    menu.append(button("Restore automatic slides", () => {
      if (!confirm("Replace custom slides with Central’s automatic slides?")) return;
      draft.hero_slides = [];
      slides = defaults();
      current = 0;
      if (!preview) change();
      render();
      report(preview ? "Save the preview to restore the automatic slides." : "Automatic slides restored in this draft.");
    }));
    form.append(menu);
    paint();
    requestAnimationFrame(() => {
      const active = tabs.children[current];
      if (active) tabs.scrollLeft = active.offsetLeft - tabs.offsetLeft;
    });
  }

  function render() {
    form.replaceChildren();
    form.disabled = !editable;
    if (home) showSlide();
    else series();
  }
  root.refreshAutomatic = () => {
    if (preview || busy || (home ? draft.hero_slides?.length : draft.series_image_url)) return;
    if (home) slides = defaults();
    render();
  };
  render();
  if (!preview || !editable) return;
  const save = button("Save preview", async () => {
    if (problem()) return report(problem(), true);
    save.disabled = true;
    try {
      const record = home ? {hero_slides: draft.hero_slides || []} :
        {series_image_url: draft.series_image_url || ""};
      await previewRecord(section, record);
      report("Saved in this browser. Open a preview to see your changes.");
    } catch { report("Unable to save this preview. Check available browser storage.", true); }
    finally {save.disabled = false;}
  });
  save.classList.add("ce-primary");
  footer.append(save);
  for (const mode of ["home", "sunday"]) {
    if (mode === "sunday" && home) continue;
    const link = el("a", "ce-button", mode === "home" ? "View Home ↗" : "Sunday Mode ↗");
    const setUrl = () => {
      const delay = timing?.();
      link.href = "/?artworkPreview=" + mode + (delay != null ? "&heroRotation=" + delay : "");
    };
    setUrl();
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.addEventListener("click", setUrl);
    footer.append(link);
  }
  footer.append(button("Clear preview", async () => {
    if (busy || !confirm("Remove this saved preview from this browser?")) return;
    try {
      await previewRecord(section, null);
      draft = structuredClone((home ? data.settings : data.sunday) || {});
      slides = draft.hero_slides?.length ? draft.hero_slides : defaults();
      current = 0;
      render();
      report("Saved preview cleared.");
    } catch {report("Could not clear this preview.", true);}
  }));
}
