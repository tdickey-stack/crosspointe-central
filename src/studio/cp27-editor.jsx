import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {
  copyLimits,
  cropDefaults,
  editCard,
  formats,
  layouts,
  logos,
  palettes,
  photoNames,
  presets,
  sets,
  setName,
  thumb,
  changeSet,
  foundationRows,
  setCards,
  topicRows,
  usesPhoto,
} from "./cp27-model.js";
import {CollectionPreview} from "./cp27-preview.jsx";
import {createLatestRequest, readStudioImage} from "./uploads.js";
import "./cp27.css";

const winterDates = "Six Wednesdays, Feb 10 – Mar 17, 2027";
const titleFields = {
  one: "First line",
  two: "Second line",
  lead: "Invitation or date",
  action: "Next action",
};
const outputNames = {Screen: "Screen", Portrait: "Feed", Square: "Square", Story: "Story"};
const sliders = {zoom: "Zoom", px: "Horizontal", py: "Vertical"};
const clearUpload = {backgroundImage: "", backgroundImageStoragePath: "", crops: {}};

function Segments({options, value, label, onChange, sizes = false}) {
  return (
    <div className="cp27-options" role="group" aria-label={label}>
      {Object.entries(options).map(([key, name]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          {sizes && <i aria-hidden style={{aspectRatio: formats[key].join(" / ")}} />}
          {name}
        </button>
      ))}
    </div>
  );
}

function CardButton({index, selected, onPick, disabled, compact = false}) {
  const name = presets[index].id;
  return (
    <button
      className="cp27-card"
      type="button"
      aria-label={setName(index) + " · " + name}
      disabled={disabled}
      aria-pressed={selected}
      onClick={() => onPick(index)}
    >
      <img src={thumb(index)} alt="" width="520" height="293" loading="lazy" />
      <span>
        {!compact && <small>{setName(index)}</small>}
        <strong>{name}</strong>
      </span>
      {!compact && (
        <svg
          aria-hidden
          width="19"
          height="19"
          viewBox="0 0 20 20"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        >
          <path d="M2 10h15m-6-6 6 6-6 6" />
        </svg>
      )}
    </button>
  );
}

export function CollectionBrowser({disabled, onPick, selected}) {
  const comparing = selected !== undefined;
  const [filter, setFilter] = useState(() =>
    !comparing && new URLSearchParams(window.location.search).get("topic") === "foundations"
      ? "foundations"
      : "all",
  );
  const indices =
    filter === "foundations"
      ? foundationRows.flat()
      : filter === "all"
        ? topicRows.flat()
        : topicRows.map((row) => row[sets.indexOf(filter)]);
  return (
    <section className="cp27-browser" aria-label="2027 CrossPointe collection">
      <div className="cp27-row">
        <div>
          <h3>{comparing ? "Compare sets" : "2027 CrossPointe"}</h3>
          <p>
            {comparing
              ? "Choose an original design to open your working version."
              : filter === "foundations"
                ? "Invite people to a six-week cohort or help them continue as a Pointe Group."
                : presets.length + " designs for recurring announcements. Each opens in four sizes."}
          </p>
        </div>
        <Segments
          label="Filter sets"
          options={{
            all: "All sets",
            Everyday: "Everyday",
            Men: "Men",
            Women: "Women",
            foundations: "Foundations",
          }}
          value={filter}
          onChange={setFilter}
        />
      </div>
      <div className="cp27-grid">
        {indices.map((i) => (
          <CardButton
            key={i}
            index={i}
            selected={comparing ? i === selected : undefined}
            onPick={onPick}
            disabled={disabled}
          />
        ))}
      </div>
    </section>
  );
}

function Modal({children, name, onClose}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"cp27-dialog is-" + name}
      aria-label={{compare: "Compare sets", review: "Review checks", upload: "Replacing photo"}[name]}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div>
        {name === "compare" && (
          <button type="button" className="cp27-close" aria-label="Close comparison" onClick={onClose}>
            ×
          </button>
        )}
        {children}
      </div>
    </dialog>
  );
}

function Toggle({children, checked, change}) {
  return (
    <label className="cp27-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {children}
    </label>
  );
}

function PhotoControls({card, format, change, project, cloud}) {
  const fileInput = useRef(null);
  const request = useRef(createLatestRequest());
  const latest = useRef(change);
  latest.current = change;
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState("");
  const custom = Boolean(card.backgroundImageStoragePath || card.backgroundImage);
  const crop = card.crops[format] || cropDefaults(card, format);
  useEffect(() => {
    const running = request.current;
    return () => running.cancel();
  }, []);
  const choosePhoto = (photo) => {
    request.current.cancel();
    setUploading(false);
    setFailure("");
    change({...clearUpload, photo});
  };
  const upload = async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    const current = request.current.begin();
    setUploading(true);
    setFailure("");
    try {
      const url = await readStudioImage(file);
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!current()) return;
      let values;
      if (cloud) {
        const result = await cloud.uploadBackground(project, file);
        values = {
          backgroundImage: result.backgroundImage,
          backgroundImageStoragePath: result.backgroundImageStoragePath,
        };
      } else {
        // Studio's browser-only preview stores a compact JPEG in place of a Storage URL.
        const ratio = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
        const context = canvas.getContext("2d");
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        values = {backgroundImage: canvas.toDataURL("image/jpeg", 0.91)};
      }
      if (current()) latest.current({...clearUpload, ...values});
    } catch (error) {
      if (current()) setFailure(error.message || "Choose a different JPG, PNG, or WebP photo.");
    } finally {
      if (current()) setUploading(false);
    }
  };
  return (
    <>
      {uploading && (
        <Modal
          name="upload"
          onClose={() => {
            request.current.cancel();
            setUploading(false);
          }}
        >
          <p role="status">Preparing your photo…</p>
          <button
            className="studio-button is-secondary"
            onClick={() => {
              request.current.cancel();
              setUploading(false);
            }}
          >
            Cancel
          </button>
        </Modal>
      )}
      <div className="cp27-photo">
        <label className="studio-field">
          <span>Photo</span>
          <select
            value={custom ? "custom" : card.photo}
            onChange={(e) => choosePhoto(Number(e.target.value))}
          >
            {custom && (
              <option disabled value="custom">
                Your upload
              </option>
            )}
            {photoNames.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <input
          hidden
          ref={fileInput}
          type="file"
          aria-label="Upload photo"
          accept="image/jpeg,image/png,image/webp"
          onChange={upload}
        />
        <button
          type="button"
          disabled={uploading}
          className="studio-button is-secondary"
          onClick={() => fileInput.current.click()}
        >
          {uploading ? "Uploading…" : "Replace"}
        </button>
      </div>
      {failure && (
        <p className="cp27-warning" role="alert">
          {failure}
        </p>
      )}
      <div className="cp27-row cp27-adjust">
        <details>
          <summary>Adjust crop</summary>
          <div className="cp27-crop">
            <div className="cp27-row">
              <strong>{outputNames[format]} only</strong>
              <button
                className="cp27-link"
                onClick={() => {
                  const crops = {...card.crops};
                  delete crops[format];
                  change({crops});
                }}
              >
                Reset crop
              </button>
            </div>
            {Object.entries(sliders).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="range"
                  min={key === "zoom" ? 100 : 0}
                  max={key === "zoom" ? 270 : 100}
                  value={Math.round(100 * crop[key])}
                  onChange={(e) =>
                    change({
                      crops: {...card.crops, [format]: {...crop, [key]: Number(e.target.value) / 100}},
                    })
                  }
                />
              </label>
            ))}
          </div>
        </details>
        <Toggle checked={card.mono} change={(mono) => change({mono})}>
          B&amp;W
        </Toggle>
      </div>
    </>
  );
}

export function CollectionEditor({
  project,
  cloud,
  onChange,
  panel,
  onPanel,
  onDuplicate,
  onSvg,
  warnings,
  exportState,
  review,
}) {
  const {content} = project;
  const {active, format, cards} = content;
  const card = cards[active];
  const indices = setCards(active);
  const defaultLead = presets[active].lead;
  const [width, height] = formats[format];
  const [resetKey, setResetKey] = useState(0);
  const strip = useRef(null);
  function update(next) {
    onChange({content: {...content, ...next}});
  }
  function change(changes) {
    update(editCard(content, changes));
  }
  function select(index) {
    onPanel("");
    const currentName = card.id + " · " + setName(active);
    onChange({
      content: {...content, active: index},
      ...(project.name === currentName ? {name: cards[index].id + " · " + setName(index)} : {}),
    });
  }
  useLayoutEffect(() => {
    const el = strip.current;
    const selected = el.querySelector("[aria-pressed=true]");
    function revealSelection() {
      if (selected && el.scrollWidth > el.clientWidth)
        el.scrollLeft = selected.offsetLeft - (el.clientWidth - selected.offsetWidth) / 2;
    }
    revealSelection();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealSelection);
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);
  return (
    <div className="cp27-workspace">
      <section className="cp27-canvas" aria-label="Artwork">
        <div className="cp27-row cp27-controls">
          <Segments
            label="Template set"
            options={{Everyday: "Everyday", Men: "Men", Women: "Women"}}
            value={setName(active)}
            onChange={(set) => select(changeSet(active, sets.indexOf(set)))}
          />
          <Segments
            label="Output size"
            sizes
            options={outputNames}
            value={format}
            onChange={(format) => update({format})}
          />
        </div>
        <div className="cp27-stage" data-studio-print-preview>
          <CollectionPreview content={content} />
        </div>
        <div className="cp27-tray">
          <div className="cp27-row">
            <span>
              {width} × {height} px
            </span>
            <button className="cp27-link" type="button" onClick={() => onPanel("compare")}>
              Compare sets
            </button>
          </div>
          <div className="cp27-strip" ref={strip} role="group" aria-label="Announcement">
            {indices.map((index) => (
              <CardButton key={index} index={index} compact onPick={select} selected={index === active} />
            ))}
          </div>
        </div>
      </section>
      <aside className="cp27-inspector" aria-label="Customize graphic">
        <div className="cp27-row">
          <h2>{card.id}</h2>
          <button
            className="cp27-link"
            onClick={() => {
              setResetKey((k) => k + 1);
              change(null);
            }}
          >
            Reset
          </button>
        </div>
        <div className="cp27-copy">
          {Object.entries(titleFields).map(([key, label]) => (
            <label key={key} className="studio-field">
              <span>{label}</span>
              <input
                type="text"
                disabled={card.plate}
                value={card[key]}
                maxLength={copyLimits[key]}
                onChange={(e) => change({[key]: e.target.value})}
              />
            </label>
          ))}
          {foundationRows[0].includes(active) &&
            !card.plate &&
            [defaultLead, winterDates].includes(card.lead) && (
              <button
                type="button"
                className="cp27-link cp27-dates"
                onClick={() => change({lead: card.lead === winterDates ? defaultLead : winterDates})}
              >
                {card.lead === winterDates
                  ? "Use general invitation"
                  : "Use winter dates · Feb 10 – Mar 17"}
              </button>
            )}
        </div>
        <div className="cp27-rule" />
        <div className="cp27-look">
          <label className="studio-field">
            <span>Layout</span>
            <select value={card.art} onChange={(e) => change({art: e.target.value})}>
              {Object.entries(layouts).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {["cover", "poster", "cohort"].includes(card.art) && (
            <label className="studio-field">
              <span>Headline</span>
              <select value={card.face} onChange={(e) => change({face: e.target.value})}>
                <option value="standard">Montserrat</option>
                <option value="condensed">Barlow Condensed</option>
              </select>
            </label>
          )}
        </div>
        <label className="studio-field">
          <span>Logo</span>
          <select disabled={card.plate} value={card.logo} onChange={(e) => change({logo: e.target.value})}>
            {Object.entries(logos).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="cp27-row">
          <strong>Color</strong>
          <div role="group" aria-label="Color" className="cp27-palette">
            {Object.entries(palettes).map(([name, p]) => (
              <button
                type="button"
                key={name}
                title={name}
                aria-label={name}
                aria-pressed={name === card.color}
                style={{backgroundColor: p.bg}}
                onClick={() => change({color: name})}
              />
            ))}
          </div>
        </div>
        {usesPhoto(card) && (
          <PhotoControls key={active + "-" + resetKey} {...{card, format, change, project, cloud}} />
        )}
        <div className="cp27-row">
          <Toggle checked={card.grain} change={(grain) => change({grain})}>
            Grain
          </Toggle>
          <Toggle checked={card.plate} change={(plate) => change({plate})}>
            Art only
          </Toggle>
        </div>
        <div className="cp27-rule" />
        <div className="cp27-row cp27-actions">
          <button
            type="button"
            className="studio-button is-secondary"
            onClick={onSvg}
            disabled={Boolean(warnings.length)}
          >
            Editable SVG
          </button>
          {onDuplicate && (
            <button
              type="button"
              className="studio-button is-secondary"
              onClick={() => onDuplicate(project.id)}
            >
              Save a copy
            </button>
          )}
        </div>
        <p>
          Edits stay with each design. Crops are saved per size. Export and approval use the current
          graphic.
        </p>
        {warnings.map((w) => (
          <p key={w} className="cp27-warning" role="alert">
            {w}
          </p>
        ))}
        {exportState.message && exportState.status !== "working" && (
          <p role="status" className={exportState.status === "error" ? "cp27-warning" : ""}>
            {exportState.message}
          </p>
        )}
      </aside>
      {panel && (
        <Modal name={panel} onClose={() => onPanel("")}>
          {panel === "compare" ? <CollectionBrowser onPick={select} selected={active} /> : review}
        </Modal>
      )}
    </div>
  );
}
