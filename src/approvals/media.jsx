import { useEffect, useRef, useState } from "react";
import { createPin, rangeTextAnchor, safePreviewUrl, videoTime } from "./model.mjs";
import { Button, Empty, ErrorLine, Icon } from "./ui.jsx";

function PinLayer({ asset, page = 1, pins, anchor, commentable, pinMode, onAnchor, onLocate, selected, children }) {
  const visible = pins.filter(comment => comment.anchor.assetId === asset.id && comment.anchor.page === page);
  const draft = anchor?.kind === "pin" && anchor.assetId === asset.id && anchor.page === page ? anchor : null;
  function place(event) {
    const point = createPin(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY, page, asset.id);
    if (point) onAnchor(point);
  }
  return <div className={`pin-layer ${commentable && pinMode ? "placing" : ""}`}>
    {children}
    {commentable && pinMode && <button type="button" className="pin-surface" aria-label="Place annotation in center of preview"
      onClick={event => {
        if (event.detail) { place(event); return; }
        onAnchor({ kind: "pin", x: .5, y: .5, page, assetId: asset.id });
      }}/>}
    {visible.map(comment => <button className={`pin ${comment.resolved ? "resolved" : ""}`} key={comment.id} type="button"
      aria-label={`Show pin ${comment.pinNumber}: ${comment.text}`} aria-pressed={selected === comment.id}
      style={{ left: `${comment.anchor.x * 100}%`, top: `${comment.anchor.y * 100}%` }} onClick={() => onLocate(comment)}>{comment.pinNumber}</button>)}
    {draft && <span aria-hidden="true" className="pin draft-pin" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}><Icon name="plus" size={14}/></span>}
  </div>;
}

function PinControls({ commentable, pinMode, setPinMode, children }) {
  return <div className="media-tools">
    {commentable && <Button icon="pin" aria-pressed={pinMode} className={pinMode ? "soft active" : "soft"} onClick={() => setPinMode(!pinMode)}>{pinMode ? "Click preview to place pin" : "Add pin"}</Button>}
    {children}
  </div>;
}

function ImagePreview({ assets, link, anchor, locate, refresh, ...props }) {
  const [index, setIndex] = useState(0);
  const [pinMode, setPinMode] = useState(false);
  const currentIndex = Math.min(index, assets.length - 1);
  const asset = assets[currentIndex];
  useEffect(() => {
    if (locate?.anchor.kind !== "pin") return;
    const next = assets.findIndex(entry => entry.id === locate.anchor.assetId);
    if (next >= 0) setIndex(next);
  }, [locate]);
  const [error, setError] = useState("");
  useEffect(() => { setError(""); }, [asset?.url]);
  if (!asset?.url) return <Empty icon="image" title="Image unavailable">The attachment is not available to preview.</Empty>;
  const external = safePreviewUrl(link);
  return <>
    <div className="media-stage">
      {error ? <ErrorLine action={<Button className="soft" onClick={refresh}>Refresh preview</Button>}>{error}</ErrorLine> :
        <PinLayer {...props} asset={asset} anchor={anchor} pinMode={pinMode} onAnchor={point => { props.onAnchor(point); setPinMode(false); }}>
          <img draggable="false" alt={asset.fileName} src={asset.url} onError={() => setError("This image could not load.")}/>
        </PinLayer>}
    </div>
    <PinControls {...props} pinMode={pinMode} setPinMode={setPinMode}>
      {assets.length > 1 && <div className="stepper">
        <Button icon="chevronLeft" className="icon-button" aria-label="Previous screenshot" disabled={currentIndex === 0} onClick={() => setIndex(currentIndex - 1)}/>
        <span>Screenshot {currentIndex + 1} of {assets.length}</span>
        <Button icon="chevronRight" className="icon-button" aria-label="Next screenshot" disabled={currentIndex === assets.length - 1} onClick={() => setIndex(currentIndex + 1)}/>
      </div>}
      {external && <a className="inline-link" href={external} target="_blank" rel="noopener noreferrer">Open webpage <Icon name="arrowOut" size={15}/></a>}
    </PinControls>
  </>;
}

function VideoPreview({ asset, commentable, onAnchor, locate, refresh }) {
  const video = useRef(null);
  const pendingTime = useRef(null);
  const playback = useRef({ time: 0, resume: false });
  const [time, setTime] = useState(0);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setError("");
    setReady(false);
  }, [asset.url]);
  useEffect(() => {
    if (locate?.anchor.kind !== "time") return;
    if (video.current?.readyState > 0) {
      video.current.currentTime = locate.anchor.seconds;
      video.current.focus({ preventScroll: true });
    } else {
      pendingTime.current = locate.anchor.seconds;
    }
  }, [locate]);
  return <>
    <div className="media-stage video-stage">
      {error && <ErrorLine action={<Button className="soft" onClick={refresh}>Refresh preview</Button>}>{error}</ErrorLine>}
      <video ref={video} controls playsInline preload="metadata" aria-label={asset.fileName} tabIndex="0"
        src={asset.url} poster={asset.thumbnailUrl || undefined}
        onLoadedMetadata={() => {
          if (pendingTime.current !== null || playback.current.time > 0) {
            video.current.currentTime = Math.min(pendingTime.current ?? playback.current.time, video.current.duration);
            pendingTime.current = null;
          }
          if (playback.current.resume) video.current.play().catch(() => {});
          setReady(true);
        }}
        onTimeUpdate={event => {
          if (event.currentTarget.readyState > 0) {
            playback.current.time = event.currentTarget.currentTime;
            setTime(playback.current.time);
          }
        }}
        onPlaying={() => { playback.current.resume = true; }}
        onPause={() => { playback.current.resume = false; }}
        onError={() => setError("This video could not play. Refresh the preview to get a new playback link.")}/>
    </div>
    <div className="media-tools">
      {commentable && <Button icon="clock" className="soft" disabled={!ready || Boolean(error)} onClick={() =>
        onAnchor({ kind: "time", seconds: Math.min(video.current.currentTime, asset.duration || video.current.duration) })
      }>Comment at {videoTime(time)}</Button>}
      <span className="media-hint">{asset.fileName}</span>
    </div>
  </>;
}

function CopyPreview({ version, comments, locate, commentable, onAnchor }) {
  const copy = useRef(null);
  const [selection, setSelection] = useState(null);
  useEffect(() => {
    const update = () => setSelection(rangeTextAnchor(copy.current, window.getSelection(), version.text));
    if (!commentable) return;
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [commentable, version.text]);
  const active = locate?.anchor?.kind === "text" ? locate.anchor : null;
  const highlights = comments.filter(comment => comment.anchor?.kind === "text").map(comment => comment.anchor);
  const ends = [...new Set([0, version.text.length, ...highlights.flatMap(entry => [entry.start, entry.end])])].sort((a, b) => a - b);
  return <>
    <div className="media-stage copy-stage">
      <div ref={copy} className="proof-copy" tabIndex="0" aria-label="Review copy">
        {ends.slice(0, -1).map((start, index) => {
          const end = ends[index + 1];
          const fragment = version.text.slice(start, end);
          if (!highlights.some(entry => entry.start <= start && entry.end >= end)) return <span key={start}>{fragment}</span>;
          const selected = active && active.start <= start && active.end >= end;
          return <mark className={selected ? "selected" : ""} key={start}>{fragment}</mark>;
        })}
      </div>
    </div>
    {commentable && <div className="media-tools">
      <Button icon="message" className="soft" disabled={!selection} onMouseDown={event => event.preventDefault()} onClick={() => onAnchor(selection)}>Comment on selection</Button>
      <span className="media-hint">Select text to attach it to a comment.</span>
    </div>}
  </>;
}

function PdfPreview({ asset, locate, anchor, refresh, ...props }) {
  const [pdf, setPdf] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pinMode, setPinMode] = useState(false);
  const [error, setError] = useState("");
  const canvas = useRef(null);
  const stage = useRef(null);
  const [width, setWidth] = useState(0);
  const [renderedPage, setRenderedPage] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(Math.floor(entries[0].contentRect.width - 32)));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let task;
    let active = true;
    setLoading(true);
    setError("");
    setPdf(null);
    import("pdfjs-dist/legacy/build/pdf.mjs").then(pdfjs => {
      if (!active) return null;
      pdfjs.GlobalWorkerOptions.workerSrc = "/approvals-pdf.worker.mjs";
      task = pdfjs.getDocument({
        url: asset.url,
        isEvalSupported: false,
        enableXfa: false,
        cMapUrl: "/approvals-pdf/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/approvals-pdf/standard_fonts/",
        wasmUrl: "/approvals-pdf/wasm/",
        iccUrl: "/approvals-pdf/iccs/",
      });
      return task.promise;
    }).then(document => {
      if (document && active) {
        setPdf(document);
        setPage(current => Math.min(current, document.numPages));
        setLoading(false);
      }
    }).catch(() => {
      if (active) { setError("This PDF could not load. Refresh the preview or open the original PDF."); setLoading(false); }
    });
    return () => { active = false; task?.destroy().catch(() => {}); };
  }, [asset.url]);
  useEffect(() => {
    if (pdf && locate?.anchor.kind === "pin" && locate.anchor.assetId === asset.id) {
      setPage(Math.min(locate.anchor.page, pdf.numPages));
    }
  }, [locate, pdf, asset.id]);
  useEffect(() => {
    if (!pdf || width <= 0) return;
    let active = true;
    let renderTask;
    setRenderedPage(0);
    pdf.getPage(page).then(entry => {
      if (!active || !canvas.current) return null;
      const original = entry.getViewport({ scale: 1 });
      const scale = Math.min(width, 640) / original.width;
      const viewport = entry.getViewport({ scale });
      const surface = canvas.current;
      const density = Math.min(devicePixelRatio || 1, 2);
      surface.width = Math.ceil(viewport.width * density);
      surface.height = Math.ceil(viewport.height * density);
      surface.style.width = `${viewport.width}px`;
      surface.style.height = `${viewport.height}px`;
      renderTask = entry.render({ canvas: surface, viewport, transform: [density, 0, 0, density, 0, 0] });
      return renderTask.promise;
    }).then(() => { if (active) setRenderedPage(page); }).catch(() => {
      if (active) setError("This PDF page could not be rendered.");
    });
    return () => { active = false; renderTask?.cancel(); };
  }, [page, pdf, width]);

  return <>
    <div className="media-stage pdf-stage" ref={stage}>
      {error && <ErrorLine action={<Button className="soft" onClick={refresh}>Refresh preview</Button>}>{error}</ErrorLine>}
      {loading && <p className="media-hint" role="status">Opening PDF…</p>}
      <div className={renderedPage === page && !error ? "pdf-frame" : "pdf-frame preparing"}>
        <PinLayer {...props} asset={asset} page={page} anchor={anchor} pinMode={pinMode} onAnchor={point => { props.onAnchor(point); setPinMode(false); }}>
          <canvas ref={canvas} role="img" aria-label={`Page ${page} of ${asset.fileName}`}/>
        </PinLayer>
      </div>
    </div>
    <PinControls {...props} pinMode={pinMode} setPinMode={setPinMode} commentable={props.commentable && renderedPage === page && !error}>
      {pdf && <div className="stepper">
        <Button icon="chevronLeft" className="icon-button" aria-label="Previous PDF page" disabled={page <= 1} onClick={() => setPage(page - 1)}/>
        <span>Page {page} of {pdf.numPages}</span>
        <Button icon="chevronRight" className="icon-button" aria-label="Next PDF page" disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}/>
      </div>}
      <a className="inline-link" href={asset.url} target="_blank" rel="noopener noreferrer">Open PDF <Icon name="arrowOut" size={15}/></a>
    </PinControls>
  </>;
}

const pending = new Set(["uploading", "uploaded", "queued", "processing", "pending"]);

export function MediaPreview({ item, version, canManage, onRetry, refresh, ...props }) {
  const assets = version.assets || [];
  const asset = assets[0];
  const failed = assets.find(entry => entry.status === "failed" || entry.status === "error");
  const [retryError, setRetryError] = useState("");
  const [busy, setBusy] = useState(false);
  if (item.type === "copy") return <CopyPreview version={version} {...props}/>;
  if (failed) {
    return <div className="media-stage"><Empty icon="alert" title="The review copy could not be prepared" action={canManage && item.type === "video" &&
      <Button icon="refresh" disabled={busy} onClick={async () => {
        setBusy(true);
        setRetryError("");
        try { await onRetry(failed.id); }
        catch (error) { setRetryError(error.message); }
        finally { setBusy(false); }
      }}>{busy ? "Retrying…" : "Retry processing"}</Button>}>{failed.error || "Check the file and try uploading another revision."}</Empty><ErrorLine>{retryError}</ErrorLine></div>;
  }
  if (assets.some(entry => pending.has(entry.status))) {
    return <div className="media-stage"><Empty icon="clock" title={item.type === "video" ? "Preparing the review video" : "Preparing the attachment"}>{item.sendRequested ? "Central will send this version when processing finishes." : "The preview will appear here when the file is ready."}</Empty></div>;
  }
  if (!asset?.url) return <div className="media-stage"><Empty icon={item.type} title={asset?.status === "purged" || asset?.status === "deleted" ? "Review video removed" : "Preview unavailable"}>{item.type === "video" && "Earlier comments and decisions are available in this version’s history."}</Empty></div>;
  if (item.type === "video") return <VideoPreview asset={asset} refresh={refresh} {...props}/>;
  if (item.type === "pdf") return <PdfPreview asset={asset} refresh={refresh} {...props}/>;
  return <ImagePreview assets={assets} link={version.url} refresh={refresh} {...props}/>;
}
