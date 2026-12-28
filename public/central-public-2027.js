import {artworkSource, devHosting, validButtonUrl} from "./central-public-artwork.js?v=1";
// Presentation helpers for the public shell. The feed owns visibility, links and dates.
import {eventDateToken} from "./navlab-event-card.js?v=4";

const text = value => String(value ?? "").trim();
const photo = number => `/studio-assets/cp27/photo-${number}.jpg`;

function node(tag, className, value) {
  const result = document.createElement(tag);
  result.className = className;
  if (value != null) result.textContent = value;
  return result;
}

const paths = {
  pause: "M8 5v14M16 5v14",
  play: "M7 4v16l13-8Z",
  next: "m9 5 7 7-7 7",
  previous: "m15 5-7 7 7 7",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  external: "M5 19 19 5M6 5h13v13",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  calendar: "M3 8q0-3 3-3h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3ZM7 3v4M17 3v4M3 10h18M8 14h.1M12 14h.1M16 14h.1",
  youtube: "M4.5 4.1q7.5-.8 15 0 3.1.2 3.7 3.2a27 27 0 0 1 0 9.4q-.6 3-3.7 3.2-7.5.8-15 0Q1.3 19.7.8 16.7a27 27 0 0 1 0-9.4q.5-3 3.7-3.2ZM10 8v8l6.5-4Z",
  spotify: "M5 8.7Q12 6 19 10M6 12q6-2.3 12 1.3M7 15.4q5-1.8 10 1",
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "cp-icon-" + name);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

export function visibleModule(settings, id) {
  const entries = settings?.homepage_modules;
  const setting = Array.isArray(entries) && entries.find(item => item?.id === id);
  return !/^(false|0)$/i.test(text(setting?.enabled));
}

export function stepTopic(item) {
  const name = text(item?.title);
  if (/^baptism$/i.test(name)) return "baptism";
  if (/^(?:join a )?pointe groups?$/i.test(name)) return "groups";
  if (/^foundations$/i.test(name)) return "foundations";
  return "";
}

export function publishedSteps(data) {
  if (!visibleModule(data.settings, "nextSteps") || !Array.isArray(data.nextSteps)) return [];
  return data.nextSteps.filter(item => text(item?.title) &&
    ![item.active, item.published].some(flag => /^(false|0)$/i.test(text(flag))));
}

const posters = {
  baptism: [0, "Take the", "next step"],
  groups: [2, "Pointe", "Groups"],
  foundations: [18, "Foundations", "Sign up today"],
};

export function stepPoster(topic) {
  const [number, first, second] = posters[topic];
  const art = node("div", "step-poster poster-" + topic);
  art.setAttribute("aria-hidden", "true");
  const image = node("img", "");
  image.alt = "";
  image.loading = "lazy";
  image.src = photo(number);
  const title = node("b", "", first);
  title.append(node("span", "", second));
  art.append(image, title);
  return art;
}

// Preserve arbitrary CMS headlines. Only band a short closing phrase.
export function headlineParts(value) {
  const match = text(value).match(/^(.{1,36}[.!?])\s+([^.!?]{1,15}[.!?]?)$/);
  return match ? match.slice(1) : [text(value)];
}

function setHeadline(heading, [first, second]) {
  heading.textContent = first;
  if (second) heading.append(" ", node("span", "headline-band", second));
  heading.classList.toggle("long-heading", first.length > 16);
}

// The editor and Home start from the same live buttons and enabled ministries.
export function defaultWelcomeSlides(settings = {}, steps = []) {
  const [heading, accent = ""] = headlineParts(settings.hero_heading || "Stay connected.");
  const buttons = ["primary", "secondary"].map((key, index) => ({
    label: text(settings[key + "_button_text"]) || (index ? "More ways to connect" : "Learn more"),
    url: text(settings[key + "_button_url"]),
  })).filter(button => button.url);
  for (const button of buttons) {
    if (/^https:\/\/(?:[a-z0-9-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(button.url) &&
        /^watch us on youtube$/i.test(button.label)) button.label = "Watch on YouTube";
    if (/^https:\/\/(?:[a-z0-9-]+\.)*spotify\.com\//i.test(button.url) &&
        /^listen on spotify$/i.test(button.label)) button.label = "Spotify";
  }
  const slides = [{eyebrow: text(settings.site_title) || "CrossPointe Central", heading, accent,
    description: text(settings.hero_subheading), image_url: photo(5), buttons}];
  const baptism = steps.find(item => stepTopic(item) === "baptism");
  if (baptism) {
    slides.push({eyebrow: "Next Steps", heading: "Ready for", accent: "baptism?", image_url: photo(0),
      description: text(baptism.description), buttons: [
        {label: text(baptism.button_text) || "Explore baptism", url: text(baptism.button_url || baptism.url)},
        {label: "Next Steps", url: "#next-steps"},
      ].filter(button => button.url)});
  }
  if (steps.some(item => stepTopic(item) === "groups")) {
    slides.push({eyebrow: "Pointe Groups", heading: "Find your", accent: "people.", image_url: photo(2),
      description: "Meet people who will study the Bible with you, pray with you and get to know you.",
      buttons: [{label: "Find a group", url: "#groups"}]});
  }
  return slides;
}

export function installWelcome(hero, copy, actions, settings, steps, addLink) {
  if (!copy.querySelector("p:not(.eyebrow)")) copy.insertBefore(node("p", ""), actions);
  const custom = Array.isArray(settings.hero_slides) ? settings.hero_slides.filter(slide =>
    text(slide?.heading) && artworkSource(slide.image_url, "hubSettings")).slice(0, 10) : [];
  const source = custom.length ? custom : defaultWelcomeSlides(settings, steps);
  const slides = source.map((item, index) => {
    // Preserve the existing Bible fallback when Quick links is turned off.
    const controls = index === 0 ? actions : node("div", "");
    if (custom.length || index > 0) {
      const bible = index === 0 ? actions.querySelector("button") : null;
      controls.replaceChildren();
      for (const [i, button] of (item.buttons || []).entries()) {
        if (button?.label && (!custom.length || validButtonUrl(button.url))) {
          addLink(controls, button.label, button.url, i > 0);
        }
      }
      if (bible && !item.buttons?.some(button => button.url === "#bible")) controls.append(bible);
    }
    for (const anchor of controls.querySelectorAll("a")) {
      const host = new URL(anchor.href).hostname;
      if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) {
        if (!custom.length && /^watch us on youtube$/i.test(anchor.textContent)) anchor.textContent = "Watch on YouTube";
        anchor.prepend(icon("youtube"));
      }
      if (/(^|\.)spotify\.com$/.test(host)) {
        if (!custom.length && /^listen on spotify$/i.test(anchor.textContent)) anchor.textContent = "Spotify";
        anchor.prepend(icon("spotify"));
      }
    }
    return {kicker: text(item.eyebrow), lines: [text(item.heading), text(item.accent)].filter(Boolean),
      intro: text(item.description), image: item.image_url, controls: [...controls.children]};
  });
  return mountWelcomeSlides(hero, copy, slides);
}

function mountWelcomeSlides(hero, copy, slides) {
  const visual = node("div", "welcome-photo");
  const photos = node("div", "welcome-photos");
  visual.append(photos);
  hero.append(visual);

  // Stack the copies in one grid cell so even a longer slide reserves its space.
  // Only the active copy is exposed to assistive technology and keyboard input.
  for (const [i, slide] of slides.entries()) {
    const panel = i ? copy.cloneNode(true) : copy;
    const title = panel.querySelector("h1");
    title.removeAttribute("id");
    const eyebrow = panel.querySelector(".eyebrow");
    eyebrow.textContent = slide.kicker;
    eyebrow.hidden = !slide.kicker;
    setHeadline(title, slide.lines);
    const description = panel.querySelector("p:not(.eyebrow)");
    description.textContent = slide.intro;
    description.hidden = !slide.intro;
    panel.querySelector(".hero-actions").replaceChildren(...slide.controls);
    if (i) hero.insertBefore(panel, visual);
    const image = node("img", "");
    image.alt = "";
    image.fetchPriority = i ? "low" : "high";
    image.addEventListener("error", () => { image.src = photo(5); }, {once: true});
    image.src = slide.image;
    photos.append(image);
    Object.assign(slide, {panel, title, image});
    panel.inert = i !== 0;
    image.hidden = i !== 0;
  }
  slides[0].title.id = "home-title";
  if (slides.length === 1) return;

  hero.setAttribute("aria-roledescription", "carousel");
  hero.setAttribute("aria-label", "Welcome");
  const pager = node("div", "welcome-pager");
  const counter = node("span", "welcome-count");
  counter.setAttribute("aria-atomic", "true");
  const toggle = node("button", "welcome-toggle");
  toggle.type = "button";
  toggle.append(icon("pause"), icon("play"));
  pager.append(toggle);
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const {signal} = events;
  let index = 0;
  let animations = [];
  let seconds;
  let timer;
  let paused = false;
  let hovering = false;
  let visible = !window.IntersectionObserver;

  function stopMotion() {
    for (const animation of animations) {
      animation.onfinish = null;
      animation.cancel();
    }
    for (const slide of slides) slide.image.hidden = slide !== slides[index];
    animations = [];
  }

  function updateCounter() {
    counter.textContent = [index + 1, slides.length].map(n => String(n).padStart(2, "0")).join(" / ");
    counter.setAttribute("aria-label", `Slide ${index + 1} of ${slides.length}. ${slides[index].lines.join(" ")}`);
  }

  function advance(direction, automatic = false) {
    stopMotion();
    const from = slides[index];
    index = (index + direction + slides.length) % slides.length;
    const to = slides[index];
    from.title.removeAttribute("id");
    from.panel.inert = true;
    from.image.hidden = true;
    to.title.id = "home-title";
    to.panel.inert = false;
    to.image.hidden = false;
    counter.setAttribute("aria-live", automatic ? "off" : "polite");
    updateCounter();
    if (!motion.matches && to.image.animate) {
      const timing = {
        duration: 420,
        easing: getComputedStyle(hero).getPropertyValue("--cp-ease").trim() || "cubic-bezier(0.16, 1, 0.3, 1)",
      };
      const offset = n => ({transform: `translateX(${n}%)`});
      // Slide the photos behind the stationary diagonal edge and pager.
      from.image.hidden = false;
      const exit = from.image.animate([offset(0), offset(-100 * direction)], timing);
      exit.onfinish = () => {from.image.hidden = true;};
      animations = [exit, to.image.animate([offset(100 * direction), offset(0)], timing),
        to.panel.animate([{...offset(8 * direction), opacity: 0}, {...offset(0), opacity: 1}], timing)];
    }
    schedule();
  }

  function canRotate() {
    return !signal.aborted && seconds > 0 && !paused && !motion.matches && !hovering && visible &&
      !document.hidden && hero.isConnected && !hero.closest("[hidden],[inert]") &&
      !hero.querySelector(".hero-actions :focus, :focus-visible:not(.welcome-toggle)");
  }

  function schedule() {
    clearTimeout(timer);
    if (!canRotate()) return;
    timer = setTimeout(() => {
      if (!canRotate()) return;
      if (document.querySelector("dialog[open]")) schedule();
      else advance(1, true);
    }, seconds * 1000);
  }

  function refresh() {
    if (motion.matches) stopMotion();
    toggle.hidden = motion.matches || !seconds;
    toggle.setAttribute("aria-label", paused ? "Resume slideshow" : "Pause slideshow");
    toggle.classList.toggle("is-paused", paused);
    schedule();
  }
  function configure(settings) {
    const next = heroRotationSeconds(settings, window.location);
    if (seconds === next) return;
    seconds = next;
    refresh();
  }
  toggle.addEventListener("click", () => {
    paused = !paused;
    hovering = false;
    refresh();
  });
  for (const [name, delta] of [["previous", -1], ["next", 1]]) {
    const button = node("button", "");
    button.type = "button";
    button.setAttribute("aria-label", delta === 1 ? "Next slide" : "Previous slide");
    button.append(icon(name));
    button.addEventListener("click", () => advance(delta));
    pager.append(button);
  }
  pager.append(counter);
  visual.append(pager);
  updateCounter();

  hero.addEventListener("pointerenter", event => {
    hovering = event.pointerType === "mouse";
    schedule();
  }, {signal});
  hero.addEventListener("pointerleave", () => { hovering = false; schedule(); }, {signal});
  hero.addEventListener("focusin", schedule, {signal});
  hero.addEventListener("focusout", () => queueMicrotask(schedule), {signal});
  document.addEventListener("visibilitychange", schedule, {signal});
  motion.addEventListener("change", refresh, {signal});
  // Home can already intersect the viewport while the startup loader has the
  // site inert. Start a full interval when the loader or navigation releases it.
  const availability = new MutationObserver(schedule);
  for (let parent = hero.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    availability.observe(parent, {attributeFilter: ["hidden", "inert"]});
  }
  const observer = window.IntersectionObserver && new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    schedule();
  });
  observer?.observe(hero);
  return {configure, destroy() {
    events.abort();
    observer?.disconnect();
    availability.disconnect();
    clearTimeout(timer);
    stopMotion();
  }};
}

export function heroRotationSeconds(settings, location) {
  let value = settings?.hero_rotation_seconds;
  // The dev Hosting channel shares production data. Preview a timing by URL only.
  if (devHosting(location)) {
    value = new URLSearchParams(location.search).get("heroRotation") ?? value;
  }
  const seconds = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return [0, 5, 7, 10, 15, 20, 30].includes(seconds) ? seconds : 7;
}

export function sundayArtwork(series) {
  return /^thick\s*(?:&|and)\s*thin$/i.test(text(series)) ?
    "/central-public-thick-thin.jpg" : photo(9);
}

// Keep lettering within the crop when long sermon details make the card tall.
export function seriesPanel(series, uploaded) {
  const panel = node("div", "series-panel");
  const image = node("img", "series-art");
  const artwork = artworkSource(uploaded, "thisSunday");
  const source = artwork || sundayArtwork(series);
  image.src = source;
  image.alt = "";
  if (artwork) {
    panel.classList.add("series-upload");
    const backing = node("img", "series-backing");
    backing.alt = "";
    backing.src = artwork;
    panel.append(backing);
    image.addEventListener("error", () => {
      const fallback = seriesPanel(series);
      if (panel.classList.contains("sunday-photo")) fallback.classList.add("sunday-photo");
      panel.replaceWith(fallback);
    }, {once: true});
  } else if (source.endsWith("thick-thin.jpg")) {
    panel.classList.add("series-lettering");
    panel.style.setProperty("--series-image", `url("${source}")`);
  }
  panel.append(image);
  return panel;
}

export function sundayDetails(sunday, openNotes) {
  const article = node("article", "sunday-summary card");
  const art = seriesPanel(sunday.series, sunday.series_image_url);
  const body = node("div", "sunday-details");
  const title = text(sunday.sermon_title) || text(sunday.series) || "Sunday Worship";
  body.append(node("h3", "", title));
  if (text(sunday.series) && text(sunday.series) !== title) body.append(node("p", "", text(sunday.series)));
  if (text(sunday.speaker)) body.append(node("p", "", text(sunday.speaker)));
  if (text(sunday.scripture)) body.append(node("p", "", text(sunday.scripture)));
  const note = text(sunday.note);
  if (note) {
    const times = note.match(/^Join us this Sunday at (\d{1,2}:\d\d) or (\d{1,2}:\d\d [AP]M)\.?$/i);
    if (times) {
      const time = node("p", "service-time");
      time.append(icon("clock"), `${times[1]} & ${times[2]}`);
      body.append(time);
    } else body.append(node("p", "service-note", note));
  }
  openNotes.append(icon("arrow"));
  body.append(openNotes);
  article.append(art, body);
  return article;
}

export function upcomingItems(data, now = Date.now()) {
  if (!visibleModule(data.settings, "events") || !Array.isArray(data.events)) return [];
  return data.events.filter(item => text(item?.title) && Date.parse(item.starts_at) > now &&
    ![item.active, item.published].some(flag => /^(false|0)$/i.test(text(flag))))
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).slice(0, 4);
}

export function upcomingButton(item) {
  const button = node("button", "upcoming-row");
  button.type = "button";
  const date = eventDateToken(item);
  const badge = node("span", "upcoming-date", date.month);
  badge.append(node("strong", "", date.day.padStart(2, "0")));
  const copy = node("span", "");
  const meta = [date.time, text(item.location || item.venue)].filter(Boolean).join(" · ");
  copy.append(node("b", "", text(item.title)), node("small", "", meta));
  button.append(badge, copy, icon("next"));
  return button;
}
