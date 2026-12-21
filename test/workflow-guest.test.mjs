import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {runInNewContext} from "node:vm";

const read = ext => readFileSync(new URL("../public/next-step." + ext, import.meta.url), "utf8");
const html = read("html"), script = read("js");
const link = "?topic=workflow&source=JOIN&revision=3";
const endpoint = "/api/social-optin";
const ready = {enabled:true, name:"Sunday lunch", channel:"sms"};
const token = "x".repeat(43);
const submit = {preventDefault() {}};

// Execute the guest script without credentials, external requests or providers.
async function visit(search, settings, result = {status:"requested"}) {
  const requests = [], nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, {
      querySelector: key => element(id + " " + key),
      prepend(...children) { this.children = children; },
      reset() { this.wasReset = true; },
      focus() {},
    });
    return nodes.get(id);
  }
  for (const [tag,id] of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    element(id).hidden = /\bhidden\b/.test(tag);
    element(id).disabled = /\bdisabled\b/.test(tag);
  }
  const page = {el:element, requests};
  runInNewContext(script, {
    document:{
      querySelector:element, getElementById:element,
      createElement: key => element("new " + key),
    },
    history:{replaceState(_state,_title,path) { page.path = path; }},
    location:new URL("https://fixture.invalid/next-step" + search),
    URLSearchParams, AbortSignal,
    async fetch(url, options) {
      requests.push({url, method:options.method, body:options.body && JSON.parse(options.body)});
      const body = await (options.method === "GET" ? settings : result);
      return {ok:!!body, status:body ? 200 : 503, json:async () => body};
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  return page;
}

test("unavailable or invalid signup routes never collect contact details", async () => {
  for (const settings of [null, {enabled:false}, {...ready,enabled:"true"},
    {...ready,name:" "}, {...ready,channel:"other"}]) {
    const {requests,el} = await visit(link,settings);
    assert.deepEqual(requests,[{url:endpoint + link,method:"GET",body:undefined}]);
    assert.equal(el("updates").hidden,true);
    assert.equal(el("mobile").disabled && el("address").disabled,true);
    assert.equal(el("preferences").onsubmit,undefined);
    assert.match(el(".hero p").textContent,/unavailable/);
  }
  for (const query of [link + "&source=NEW", link + "&topic=newsletter",
    link.replace("JOIN","bad"), link.replace("3","0"), link.replace("3","1.5"),
    link.replace("3","9007199254740992"), "?topic=workflow"]) {
    const {requests,el} = await visit(query,ready);
    assert.equal(requests.length,0);
    assert.equal(el("updates").hidden,true);
  }
});

test("waiting for availability leaves both fields disabled", async () => {
  let resolve;
  const pending = new Promise(done => {resolve = done;});
  const {el} = await visit(link,pending);
  assert.equal(el("mobile").disabled && el("address").disabled,true);
  assert.equal(el("updates").hidden,true);
  resolve(ready);
  await new Promise(done => setImmediate(done));
  assert.equal(el("updates").hidden,false);
});

test("only explicit consent sends the named signup with its exact revision", async () => {
  for (const channel of ["email","sms"]) {
    const {requests,el} = await visit(link,{...ready,channel});
    const form = el("preferences"), [consent] = el("workflow-choice label").children;
    assert.equal(el("updates").hidden,false);
    assert.equal(el("workflow-choice").hidden,false);
    assert.equal(el("sms-choice").hidden && el("email-choice").hidden,true);
    assert.equal(el(".hero h1").textContent,ready.name);
    assert.match(el("workflow-consent").textContent,/Sunday lunch/);
    assert.match(el("workflow-consent").textContent,channel === "sms" ? /texts/ : /emails/);
    assert.equal(consent.type,"checkbox");
    assert.equal(consent.required,true);
    assert.equal(consent.checked,false);
    assert.equal(el("submit").disabled,true);
    el("address").value = " guest@example.org ";
    el("mobile").value = " 4055550100 ";
    await form.onsubmit(submit);
    assert.equal(requests.length,1);
    consent.checked = true;
    consent.onchange();
    assert.equal(el("submit").disabled,false);
    await Promise.all([form.onsubmit(submit),form.onsubmit(submit)]);
    assert.equal(requests.length,2);
    assert.deepEqual(requests[1],{url:endpoint,method:"POST",body:{
      action:"request",topic:"workflow",version:"workflow-v1",source:"JOIN",revision:3,
      consent:true,address:"guest@example.org",mobile:"4055550100",
    }});
    assert.equal(form.wasReset && form.hidden,true);
    assert.match(el("result").textContent,/If your details match/);
  }
});

test("opening confirmation strips the token and sends nothing until a click", async () => {
  for (const response of [{status:"enrolled"},{confirmed:true},null]) {
    const {path,requests,el} = await visit("?topic=workflow#confirm=" + token,null,response);
    assert.equal(path,"/next-step?topic=workflow");
    assert.equal(requests.length,0);
    assert.equal(el("welcome").hidden,true);
    await el("verify").onclick();
    assert.deepEqual(requests,[{url:endpoint,method:"POST",body:{
      action:"confirm",topic:"workflow",version:"workflow-v1",token,
    }}]);
    assert.match(el("verified").textContent,response?.status === "enrolled" ? /signed up/ : /unavailable/);
  }
  const invalid = await visit("?topic=workflow#confirm=short");
  await invalid.el("verify").onclick();
  assert.equal(invalid.requests.length,0);
});

test("existing confirmation payloads remain unchanged", async () => {
  for (const topic of [{},{topic:"newsletter"}]) {
    const search = topic.topic ? "?topic=newsletter" : "";
    const {el,requests} = await visit(search + "#confirm=" + token,null,{confirmed:true});
    await el("verify").onclick();
    assert.deepEqual(requests[0].body,{action:"confirm",token,...topic});
    assert.match(el("verified").textContent,/preference is confirmed/);
  }
});
