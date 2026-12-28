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

export function installWelcome(hero, copy, heading, actions, steps, addLink) {
  const kicker = copy.querySelector(".eyebrow");
  const intro = copy.querySelector("p:not(.eyebrow)") || node("p", "");
  if (!intro.parentNode) copy.insertBefore(intro, actions);
  for (const anchor of actions.querySelectorAll("a")) {
    const host = new URL(anchor.href).hostname;
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) {
      if (/^watch us on youtube$/i.test(anchor.textContent)) anchor.textContent = "Watch on YouTube";
      anchor.prepend(icon("youtube"));
    }
    if (/(^|\.)spotify\.com$/.test(host)) {
      if (/^listen on spotify$/i.test(anchor.textContent)) anchor.textContent = "Spotify";
      anchor.prepend(icon("spotify"));
    }
  }
  const slides = [{kicker: kicker.textContent, lines: headlineParts(heading.textContent),
    intro: intro.textContent, image: 5, controls: [...actions.children]}];
  const baptism = steps.find(item => stepTopic(item) === "baptism");
  if (baptism) {
    const controls = node("div", "");
    addLink(controls, text(baptism.button_text) || "Explore baptism", baptism.button_url || baptism.url, false);
    addLink(controls, "Next Steps", "#next-step", true);
    slides.push({kicker: "Next Steps", lines: ["Ready for", "baptism?"], image: 0,
      intro: text(baptism.description), controls: [...controls.children]});
  }
  if (steps.some(item => stepTopic(item) === "groups")) {
    const controls = node("div", "");
    addLink(controls, "Find a group", "#groups", false);
    slides.push({kicker: "Pointe Groups", lines: ["Find your", "people."], image: 2,
      intro: "Meet people who will study the Bible with you, pray with you and get to know you.",
      controls: [...controls.children]});
  }
  const visual = node("div", "welcome-photo");
  const image = node("img", "");
  image.alt = "";
  image.fetchPriority = "high";
  const pager = node("div", "welcome-pager");
  const counter = node("span", "welcome-count");
  counter.setAttribute("aria-live", "polite");
  counter.setAttribute("aria-atomic", "true");
  let index = 0;
  function select(delta) {
    index = (index + delta + slides.length) % slides.length;
    const slide = slides[index];
    kicker.textContent = slide.kicker;
    setHeadline(heading, slide.lines);
    intro.textContent = slide.intro;
    intro.hidden = !slide.intro;
    actions.replaceChildren(...slide.controls);
    image.src = photo(slide.image);
    counter.textContent = `0${index + 1} / 0${slides.length}`;
    counter.setAttribute("aria-label", `Slide ${index + 1} of ${slides.length}. ${slide.lines.join(" ")}`);
  }
  for (const [name, delta] of [["previous", -1], ["next", 1]]) {
    const button = node("button", "");
    button.type = "button";
    button.setAttribute("aria-label", delta === 1 ? "Next slide" : "Previous slide");
    button.append(icon(name));
    button.addEventListener("click", () => select(delta));
    pager.append(button);
  }
  pager.append(counter);
  visual.append(image);
  if (slides.length > 1) visual.append(pager);
  hero.append(visual);
  select(0);
}

export function sundayArtwork(series) {
  return /^thick\s*(?:&|and)\s*thin$/i.test(text(series)) ?
    "/central-public-thick-thin.jpg" : photo(9);
}

// Keep lettering within the crop when long sermon details make the card tall.
export function seriesPanel(series) {
  const panel = node("div", "series-panel");
  const image = node("img", "series-art");
  const source = sundayArtwork(series);
  image.src = source;
  image.alt = "";
  if (source.endsWith("thick-thin.jpg")) {
    panel.classList.add("series-lettering");
    panel.style.setProperty("--series-image", `url("${source}")`);
  }
  panel.append(image);
  return panel;
}

export function sundayDetails(sunday, openNotes) {
  const article = node("article", "sunday-summary card");
  const art = seriesPanel(sunday.series);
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
