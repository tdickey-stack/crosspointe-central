(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const newsletter = params.get("topic") === "newsletter";
  const topic = newsletter ? {topic:"newsletter"} : {};
  const version = newsletter ? "newsletter-v1" : "next-v1";
  const query = params.get("source");
  const source = /^[A-Z][A-Z0-9_]{1,23}$/.test(query || "") ? query : newsletter ? "NEWSLETTER" : "NEXT";
  const cooldown = "We’ve received several requests. Wait a few minutes and try again.";
  async function call(data) {
    const endpoint = "/api/social-optin" + (newsletter && !data ? "?topic=newsletter" : "");
    const response = await fetch(endpoint, {
      method: data ? "POST" : "GET", credentials:"omit", cache:"no-store",
      redirect:"error", signal:AbortSignal.timeout(15000),
      ...(data ? {headers:{"Content-Type":"application/json"},body:JSON.stringify({...data,...topic})} : {}),
    });
    if (response.status === 429) throw new Error(cooldown);
    if (!response.ok) throw new Error();
    return response.json();
  }
  if (newsletter) document.title = "Newsletter · CrossPointe Church";
  // Link scanners and page loads never confirm consent.
  if (location.hash.startsWith("#confirm=")) {
    const token = location.hash.slice(9);
    el("welcome").hidden = true;
    el("confirm").hidden = false;
    if (newsletter) {
      el("confirm").querySelector("h1").textContent = "Confirm your newsletter signup";
      el("confirm").querySelector("p").textContent = "Confirm your email to request the CrossPointe newsletter. If you also chose texts, we’ll request a confirmation text from Clearstream. You can unsubscribe at any time.";
    }
    history.replaceState(null,"",location.pathname + (newsletter ? "?topic=newsletter" : ""));
    el("verify").onclick = async () => {
      el("verify").disabled = true;
      try {
        if (!/^[\w-]{43}$/.test(token)) throw new Error();
        const result = await call({action:"confirm",token});
        if (!result.confirmed) throw new Error();
        el("verified").textContent = "Thanks! Your email preference is confirmed." +
          (result.sms === "requested" ? " Look for a text and reply YES to confirm." :
          result.sms === "unavailable" ? " We couldn’t verify text signup. Please contact us for help." : "");
        el("verify").hidden = true;
      } catch (err) {
        el("verified").textContent = err.message === cooldown ? cooldown : "We couldn’t confirm your address. Links expire after 24 hours. Try again or contact us for help.";
        el("verify").disabled = false;
      }
    };
    return;
  }
  const form = el("preferences");
  const channels = [["sms","mobile"],["email","address"]];
  const selected = name => !el(name+"-choice").hidden && el(name).checked;
  if (newsletter) {
    const heading = document.querySelector(".hero");
    heading.querySelector("h1").textContent = "CrossPointe newsletter";
    heading.querySelector("p").textContent = "Get church news and upcoming events in your inbox.";
    heading.querySelector(".primary").hidden = true;
    heading.querySelector("small").hidden = true;
    el("updates").querySelector("h2").textContent = "Sign up";
    el("updates").querySelector("p").textContent = "We use your email and mobile number to match your contact in Clearstream. Text messages are optional.";
    const fields = form.querySelector("fieldset");
    fields.prepend(el("address-field"),el("mobile-field"),el("email-choice"));
    el("email-choice").querySelector("span").lastChild.textContent = "I want the CrossPointe email newsletter. I can unsubscribe at any time.";
    el("email-choice").querySelector("b").textContent = "Email newsletter";
    el("submit").textContent = "Send confirmation email";
  }
  function update() {
    for (const [name,field] of channels) {
      el(field+"-field").hidden = el(field).disabled = !newsletter && !selected(name);
      if (el(field).disabled) el(field).value = "";
    }
    el("submit").disabled = !selected("email") && (newsletter || !selected("sms"));
  }
  call().then(settings => {
    if (settings.version !== version || (newsletter && !settings.email)) throw new Error();
    for (const [channel] of channels) {
      el(channel+"-choice").hidden = settings[channel] !== true;
      el(channel).checked = false;
      el(channel).onchange = update;
    }
    update();
    el("updates").hidden = !(settings.sms || settings.email);
  }).catch(() => {el("unavailable").textContent = newsletter ?
    "Newsletter signups are currently closed. Please contact us for help." :
    "Update signups are temporarily unavailable. You can still use the Next Steps form.";});
  form.onsubmit = async e => {
    e.preventDefault();
    const fields = form.querySelector("fieldset");
    const sms = selected("sms"), email = selected("email");
    if (fields.disabled || (!email && (newsletter || !sms))) return;
    fields.disabled = true;
    el("result").textContent = "Sending your request…";
    try {
      const result = await call({action:"request",version,source,sms,email,
        ...(sms || newsletter ? {mobile:el("mobile").value.trim()} : {}),
        ...(email ? {address:el("address").value.trim()} : {})});
      const lines = [];
      if (email) lines.push(result.email === "requested" ?
        "If you’re new to our emails, check your inbox and confirm within 24 hours." :
        "We couldn’t start email updates. Please contact us for help.");
      if (sms && !newsletter) lines.push(result.sms === "requested" ?
        "If you’re new to our texts, look for a confirmation message and reply YES." :
        "We couldn’t start text updates. Please contact us for help.");
      if (sms && newsletter && result.email === "requested") lines.push("For new signups, we request texts after you confirm your email. If a confirmation text arrives, reply YES.");
      if (newsletter && result.email === "requested") {
        lines.push("Already signed up? To change your number or text preferences, contact central@crosspointe.tv.");
      }
      form.reset(); update(); form.hidden = true;
      el("result").textContent = lines.join("\n\n");
    } catch (err) {
      fields.disabled = false;
      el("result").textContent = err.message === cooldown ? cooldown : "We couldn’t complete that request. Check your contact details or try again later.";
    }
    el("result").focus();
  };
})();
