function readImage(file) {
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 2097152) {
    throw new Error("Choose a JPG or PNG up to 2 MB.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export async function mountLivestream(root, admin, request) {
  let saved = await request();
  const editable = admin && saved.live;
  root.innerHTML = `
    <h3>YouTube thumbnail</h3>
    <form>
      <fieldset>
        <div class="livestream-column">
          <img alt="Sunday service thumbnail preview" width="1920" height="1080">
          <div class="central-admin-action-row">
            <button type="button" class="central-admin-link-button is-secondary" data-choose>Choose image</button>
            <input type="file" accept="image/jpeg,image/png" hidden>
            <button type="button" class="central-admin-link-button is-secondary" data-reset>Restore original</button>
          </div>
          <p>16:9 JPG or PNG, at least 1280 × 720, up to 2 MB.</p>
          <div class="central-admin-action-row">
            <button type="button" class="central-admin-link-button is-secondary" data-test>Test Thumbnail</button>
          </div>
          <p>Find a private YouTube stream that’s live now. You’ll confirm before uploading the saved image.</p>
          <div data-test-panel hidden>
            <div class="livestream-column">
              <p>Replace the thumbnail on <strong><bdi data-test-title></bdi></strong>?
                <a data-studio target="_blank" rel="noopener noreferrer">View in YouTube Studio</a></p>
              <div class="central-admin-action-row">
                <button type="button" class="central-admin-link-button is-primary" data-upload>Upload to private stream</button>
                <button type="button" class="central-admin-link-button is-secondary" data-cancel>Cancel</button>
              </div>
            </div>
          </div>
          <p role="status" aria-live="polite" data-test-result hidden></p>
        </div>
        <div class="livestream-column">
          <label class="livestream-toggle">
            <input type="checkbox"> Apply automatically on Sundays
          </label>
          <p>Central checks YouTube every minute around the 9:00 and 10:30 a.m. services.
            Public streams must match a title below and start within 15 minutes of either service (Central time).</p>
          <label class="central-admin-field">Sunday livestream title
            <input type="text" maxlength="100" autocomplete="off">
          </label>
          <label class="central-admin-field">Second title, if different
            <input type="text" maxlength="100" autocomplete="off">
          </label>
          <p>Copy the exact titles from Resi. Central leaves the titles unchanged.</p>
          <div class="central-admin-action-row">
            <button type="submit" class="central-admin-link-button is-primary">Save settings</button>
            <button type="button" class="central-admin-link-button is-secondary" data-check>Check YouTube access</button>
          </div>
        </div>
      </fieldset>
      <p role="status" aria-live="polite" data-save-result></p>
    </form>`;
  const find = (selector) => root.querySelector(selector);
  const form = find("form");
  const fields = find("fieldset");
  const file = find('[type="file"]');
  const enabled = find('[type="checkbox"]');
  const titles = [...root.querySelectorAll('[type="text"]')];
  const status = find("[data-save-result]");
  const preview = find("img");
  const reset = find("[data-reset]");
  let image;

  function display() {
    image = undefined;
    preview.src = saved.preview;
    reset.disabled = !saved.original;
    enabled.checked = saved.enabled;
    titles.forEach((field, index) => field.value = saved.titles[index] || "");
  }
  display();
  if (!editable) {
    fields.disabled = true;
    status.textContent = admin ? "Open the live site to make changes." :
      "Only Settings administrators can change the thumbnail.";
    return;
  }
  const testPanel = find("[data-test-panel]");
  const testResult = find("[data-test-result]");
  const testButton = find("[data-test]");
  const uploadButton = find("[data-upload]");
  let candidate = null;

  function closeTest(message = "") {
    candidate = null;
    testPanel.hidden = true;
    testResult.textContent = message;
    testResult.hidden = !message;
  }

  testButton.onclick = async () => {
    if (fields.disabled) return;
    if (image !== undefined) {
      closeTest("Save the new image before testing it.");
      return;
    }
    fields.disabled = true;
    closeTest("Looking for a live private stream…");
    try {
      const result = await request({action: "findPrivate", revision: saved.revision});
      if (!/^[a-zA-Z0-9_-]{11}$/.test(result.videoId) || !result.title) {
        throw new Error("Could not confirm a live private stream. Try again.");
      }
      candidate = {videoId: result.videoId, title: result.title};
      find("[data-test-title]").textContent = candidate.title;
      find("[data-studio]").href = "https://studio.youtube.com/video/" + candidate.videoId + "/edit";
      testResult.hidden = true;
      testPanel.hidden = false;
    } catch (error) {
      closeTest(error.message);
    } finally {
      fields.disabled = false;
      if (candidate) uploadButton.focus();
    }
  };

  find("[data-cancel]").onclick = () => {
    closeTest("Test canceled. No thumbnail was uploaded.");
    testButton.focus();
  };
  uploadButton.onclick = async () => {
    if (fields.disabled || !candidate) return;
    const target = candidate;
    fields.disabled = true;
    closeTest("Confirming the stream is still private and uploading…");
    try {
      const result = await request({action: "testThumbnail", revision: saved.revision, ...target});
      if (!result.uploaded || result.videoId !== target.videoId) {
        throw new Error("Upload unconfirmed. Check YouTube Studio before retrying.");
      }
      closeTest("Thumbnail uploaded to “" + target.title + "”. Check YouTube Studio to confirm the image.");
    } catch (error) {
      closeTest(error.message);
    } finally {
      fields.disabled = false;
      testButton.focus();
    }
  };

  find("[data-choose]").onclick = () => file.click();
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    closeTest();
    fields.disabled = true;
    try {
      const data = await readImage(selected);
      const check = new Image();
      check.src = data;
      await check.decode();
      if (check.naturalWidth < 1280 || check.naturalWidth * 9 !== check.naturalHeight * 16) {
        throw new Error("Choose a 16:9 image at least 1280 × 720.");
      }
      image = data;
      preview.src = data;
      reset.disabled = false;
      status.textContent = "Preview updated. Save to use this image.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      file.value = "";
      fields.disabled = false;
    }
  };
  reset.onclick = () => {
    closeTest();
    image = null;
    preview.src = saved.original || saved.preview;
    reset.disabled = true;
    status.textContent = "Save to restore the original worship photo.";
  };
  find("[data-check]").onclick = async () => {
    if (fields.disabled) return;
    fields.disabled = true;
    status.textContent = "Checking YouTube access…";
    try {
      const result = await request({action: "check"});
      status.textContent = result.verified ?
        "Verified CrossPointe’s channel and upload permissions. No settings changed." :
        "Could not confirm YouTube access. Refresh and try again.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      fields.disabled = false;
    }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (fields.disabled) return;
    closeTest();
    const values = titles.map((field) => field.value.trim()).filter(Boolean);
    if (enabled.checked && !values.length) {
      status.textContent = "Enter your Sunday title to enable automatic uploads.";
      titles[0].focus();
      return;
    }
    fields.disabled = true;
    status.textContent = enabled.checked ? "Checking YouTube and saving…" : "Saving…";
    try {
      saved = await request({revision: saved.revision, enabled: enabled.checked,
        titles: values, image});
      display();
      status.textContent = saved.enabled ?
        "Saved. Automatic uploads are on." : "Saved. Automatic uploads are off.";
      if (saved.warning) status.textContent += " " + saved.warning;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      fields.disabled = false;
    }
  };
}
