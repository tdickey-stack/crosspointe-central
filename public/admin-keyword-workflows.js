function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, onClick, primary = false) {
  const node = element("button", "central-admin-link-button " +
    (primary ? "is-primary" : "is-secondary"), label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function label(text, control, wide = false) {
  const node = element("label", "central-admin-field" + (wide ? " central-admin-field-wide" : ""));
  node.append(element("span", "", text), control);
  return node;
}

// Keep a typed or previously saved ID available even if the provider no longer lists it.
function idPicker(title, value, onChange) {
  const group = element("div", "central-admin-stack");
  const manual = document.createElement("input");
  manual.value = value;
  manual.inputMode = "numeric";
  manual.pattern = "[1-9][0-9]{0,19}";
  manual.required = true;
  const manualLabel = label(title + " ID", manual);
  const select = document.createElement("select");
  const selectLabel = label(title, select);
  group.append(selectLabel, manualLabel);
  selectLabel.hidden = true;
  const change = () => onChange(manual.value.trim());
  manual.addEventListener("change", change);
  select.addEventListener("change", () => {
    manualLabel.hidden = select.value !== "manual";
    manual.required = !manualLabel.hidden;
    manual.value = manualLabel.hidden ? select.value : "";
    if (!manualLabel.hidden) manual.focus();
    change();
  });
  return {
    node: group, input: manual,
    options(items) {
      const current = manual.value;
      select.replaceChildren(new Option("Choose " + title.toLowerCase(), ""));
      for (const item of items) {
        select.add(new Option(item.name + " (" + item.id + ")", item.id));
      }
      select.add(new Option("Enter ID manually", "manual"));
      const matched = items.some((item) => String(item.id) === current);
      select.value = matched ? current : current ? "manual" : "";
      selectLabel.hidden = !items.length;
      manualLabel.hidden = items.length > 0 && select.value !== "manual";
      // When the text input is hidden the select owns browser validation.
      manual.required = !manualLabel.hidden;
      select.required = !selectLabel.hidden;
    },
  };
}

export function mountKeywordWorkflows(root, canWrite, request) {
  let workflows = [];
  let forms = [];
  let editing = false;
  let busy = false;
  let loaded = false;
  let saveFailed = false;
  const heading = element("div", "central-admin-item-header");
  heading.append(element("h3", "", "Clearstream keyword workflows"));
  const add = button("Add workflow", () => openEditor(null), true);
  if (canWrite) heading.append(add);
  const intro = element("p", "central-admin-note",
      "Set up the initial form link in Clearstream. Central sends the confirmation after a matching Planning Center submission. Workflow saves take effect immediately. During the pilot, only the designated test number can receive a confirmation.");
  const status = element("p", "central-admin-note");
  status.setAttribute("role", "status");
  const reload = button("Reload workflows", () => {
    editing = false;
    editor.replaceChildren();
    load();
  });
  const list = element("div", "central-admin-stack");
  const editor = element("div", "central-admin-stack");
  root.replaceChildren(heading, intro, status, reload, list, editor);

  if (canWrite) {
    const topic = document.createElement("select");
    topic.add(new Option("Next Steps", "next"));
    topic.add(new Option("Newsletter List", "newsletter"));
    const note = element("p", "central-admin-note",
        "Only confirmed email requests from the social signup page are included. Check unsubscribes before using this private file. Downloading does not enroll anyone. A newsletter phone number is for matching only. Verify text status in Clearstream.");
    const feedback = element("p", "central-admin-note");
    feedback.setAttribute("role", "status");
    const download = button("Download confirmed emails", async () => {
      download.disabled = true;
      feedback.textContent = "Checking confirmed requests…";
      try {
        const selected = topic.value;
        const {rows} = await request("", {action:"exportConfirmed",topic:selected});
        if (!root.isConnected) return;
        if (!rows.length) {
          feedback.textContent = "No confirmed emails to download.";
          return;
        }
        // Quote text and neutralize spreadsheet formulas.
        const cell = value => '"' + value.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
        const news = selected === "newsletter";
        const header = news ? "Email,Confirmed UTC,Mobile for matching,Text requested,Provider request" : "Email,Confirmed UTC";
        const lines = rows.map(row => {
          const cells = [row.address,row.confirmedAt];
          if (news) cells.push(row.mobile,row.smsConsent ? "yes" : "no",row.smsStatus);
          return cells.map(cell).join(",");
        });
        const csv = new Blob([header + "\r\n" + lines.join("\r\n")], {type:"text/csv;charset=utf-8"});
        const a = document.createElement("a");
        a.href = URL.createObjectURL(csv);
        a.download = "crosspointe-" + selected + "-confirmed-" + new Date().toISOString().slice(0,10) + ".csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        feedback.textContent = "Prepared " + rows.length + " confirmed email request(s).";
      } catch {
        feedback.textContent = "Couldn’t export confirmed emails. Reopen Integrations and try again.";
      } finally { download.disabled = false; }
    });
    const address = document.createElement("input");
    address.type = "email";
    address.autocomplete = "off";
    address.placeholder = "Email address to exclude";
    const exclude = button("Exclude from future exports", async () => {
      const value = address.value.trim();
      if (!value || !address.reportValidity()) return;
      const selected = topic.value;
      if (!confirm("Exclude this email from " + topic.selectedOptions[0].text + " in Central? Check Clearstream separately.")) return;
      exclude.disabled = true;
      try {
        await request("", {action:"suppressEmail",topic:selected,address:value});
        address.value = "";
        feedback.textContent = "Excluded in Central. Check the corresponding Clearstream list for any prior subscription.";
      } catch {
        feedback.textContent = "Couldn’t save the exclusion. Please check the address and try again.";
      } finally { exclude.disabled = false; }
    });
    root.append(element("h3", "", "Social reply email requests"), note, label("List",topic), download,
        label("Email unsubscribe request",address), exclude, feedback);
  }

  function announce(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function renderList() {
    add.disabled = !loaded || busy || editing;
    reload.hidden = busy || (loaded && !saveFailed);
    list.replaceChildren();
    if (!loaded) return;
    if (!workflows.length) list.append(element("p", "central-admin-note", "No workflows configured."));
    for (const workflow of workflows) {
      const row = element("article", "central-admin-item");
      const head = element("div", "central-admin-item-header");
      head.append(element("strong", "", workflow.keyword + " · " + workflow.accountNumber),
          element("span", "central-admin-pill " + (workflow.enabled ? "is-live" : "is-warn"),
              workflow.enabled ? "Enabled" : "Paused"));
      const formName = forms.find((item) => String(item.id) === workflow.formId)?.name;
      row.append(head, element("p", "central-admin-note",
          (formName ? formName + " · " : "") + "Form " + workflow.formId +
          " · Phone field " + workflow.phoneFieldId), element("p", "", workflow.message));
      if (workflow.enabled && Number.isFinite(Date.parse(workflow.activeFrom))) {
        row.append(element("small", "central-admin-note", "Applies to texts and submissions from " +
            new Date(workflow.activeFrom).toLocaleString() + "."));
      }
      if (canWrite) {
        const actions = element("div", "central-admin-action-row");
        const edit = button("Edit workflow", () => openEditor(workflow));
        const toggle = button(workflow.enabled ? "Pause" : "Resume", () => {
          const {formId, phoneFieldId, keyword, accountNumber, message, enabled} = workflow;
          save({formId, phoneFieldId, keyword, accountNumber, message, enabled: !enabled}, workflow.version);
        });
        edit.disabled = toggle.disabled = busy || editing;
        actions.append(edit, toggle);
        row.append(actions);
      }
      list.append(row);
    }
  }

  async function load() {
    busy = true;
    loaded = false;
    saveFailed = false;
    announce("Loading workflows…");
    renderList();
    try {
      const result = await request("");
      if (!Array.isArray(result.workflows)) throw new Error("Unexpected workflow list.");
      workflows = result.workflows;
      loaded = true;
      announce("");
    } catch (error) {
      announce(error.message || "Could not load workflows.");
    } finally {
      busy = false;
      renderList();
    }
  }

  async function save(workflow, expectedVersion) {
    if (!canWrite || busy) return;
    busy = true;
    saveFailed = false;
    const inputs = editor.querySelector("fieldset");
    if (inputs) inputs.disabled = true;
    announce("Saving workflow…");
    renderList();
    try {
      const result = await request("", {workflow, expectedVersion});
      const saved = result.workflow;
      if (!saved || saved.formId !== workflow.formId) throw new Error("Reload to confirm the saved workflow.");
      workflows = [...workflows.filter((item) => item.formId !== saved.formId), saved];
      editing = false;
      editor.replaceChildren();
      announce(saved.keyword + (saved.enabled ? " workflow saved and enabled." : " workflow saved and paused."));
    } catch (error) {
      saveFailed = true;
      announce((error.message || "Could not save workflow.") + " Reload to discard this draft and read the latest version.");
    } finally {
      busy = false;
      if (inputs) inputs.disabled = false;
      renderList();
    }
  }

  function openEditor(existing) {
    if (!canWrite || busy || editing) return;
    editing = true;
    saveFailed = false;
    announce("");
    renderList();
    const form = document.createElement("form");
    const fields = element("fieldset", "central-admin-workflow-fields");
    fields.append(element("legend", "", existing ? "Edit " + existing.keyword : "New workflow"));
    const grid = element("div", "central-admin-form-grid");
    const hint = element("p", "central-admin-note");
    const phone = idPicker("Phone question", existing?.phoneFieldId || "", () => {});
    let fieldsRequest = 0;
    async function readFields(id, keepValue = false) {
      const sequence = ++fieldsRequest;
      if (!keepValue) phone.input.value = "";
      phone.options([]);
      if (!/^[1-9]\d*$/.test(id)) return;
      try {
        const result = await request("?catalog=fields&formId=" + encodeURIComponent(id));
        if (fieldsRequest === sequence) phone.options(result.fields || []);
      } catch {
        if (fieldsRequest === sequence) hint.textContent = "Phone questions could not load. Enter the phone question ID from Planning Center.";
      }
    }
    const planningForm = idPicker("Planning Center form", existing?.formId || "", readFields);
    if (existing) {
      planningForm.input.readOnly = true;
      readFields(existing.formId, true);
    } else {
      planningForm.options(forms);
      formsReady.then(() => planningForm.options(forms));
    }
    const keyword = document.createElement("input");
    keyword.value = existing?.keyword || "";
    keyword.pattern = "[A-Za-z0-9]{1,100}";
    keyword.maxLength = 100;
    keyword.required = true;
    const number = document.createElement("input");
    number.type = "tel";
    number.value = existing?.accountNumber || "";
    number.placeholder = "+14053744740";
    number.pattern = "(?:\\+[1-9][0-9]{6,14}|[0-9]{5,6})";
    number.title = "Enter a phone number with its country code or a five- or six-digit shortcode.";
    number.required = true;
    const chooser = document.createElement("select");
    const selector = label("Clearstream keyword", chooser);
    selector.hidden = true;
    const keywordLabel = label("Keyword", keyword);
    chooser.addEventListener("change", () => {
      const option = chooser.selectedOptions[0];
      keywordLabel.hidden = Boolean(option.dataset.keyword);
      if (option.dataset.keyword) {
        keyword.value = option.dataset.keyword;
        number.value = option.dataset.number;
      }
    });
    request("?catalog=keywords").then(({keywords = []}) => {
      if (!keywords.length) return;
      chooser.add(new Option("Enter keyword manually", ""));
      for (const item of keywords) {
        const option = new Option(item.keyword + (item.accountNumber ? " · " + item.accountNumber : ""));
        option.dataset.keyword = item.keyword;
        option.dataset.number = item.accountNumber || "";
        chooser.add(option);
        if (keyword.value === item.keyword && number.value === option.dataset.number) {
          option.selected = true;
          keywordLabel.hidden = true;
        }
      }
      selector.hidden = false;
    }).catch(() => { /* The keyword and sending number remain editable. */ });
    const message = document.createElement("textarea");
    message.value = existing?.message || "";
    message.rows = 3;
    message.required = true;
    message.maxLength = 765;
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.checked = existing?.enabled === true;
    const enabledLabel = element("label", "central-admin-checkbox");
    enabledLabel.append(enabled, element("span", "", "Enable this workflow"));
    grid.append(planningForm.node, phone.node, selector, keywordLabel, label("Clearstream sending number", number),
        label("Confirmation text", message, true));
    const actions = element("div", "central-admin-action-row");
    const submit = element("button", "central-admin-link-button is-primary", "Save workflow");
    submit.type = "submit";
    actions.append(submit, button("Cancel", () => {
      editing = false;
      editor.replaceChildren();
      announce("");
      renderList();
      add.focus();
    }));
    fields.append(grid, enabledLabel, hint, actions);
    form.append(fields);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const formId = existing?.formId || planningForm.input.value.trim();
      if (!existing && workflows.some((item) => item.formId === formId)) {
        announce("This form already has a workflow. Cancel and edit its existing workflow.");
        return;
      }
      save({formId, phoneFieldId: phone.input.value.trim(), keyword: keyword.value.trim(),
        accountNumber: number.value.trim(), message: message.value.trim(),
        enabled: enabled.checked}, existing?.version ?? 0);
    });
    editor.replaceChildren(form);
    (existing ? phone.node : planningForm.node).querySelector("label:not([hidden]) input, label:not([hidden]) select")?.focus();
  }

  load();
  const formsReady = request("?catalog=forms").then((result) => {
    forms = Array.isArray(result.forms) ? result.forms : [];
    renderList();
  }).catch(() => { /* IDs remain available when the catalog cannot load. */ });
}
