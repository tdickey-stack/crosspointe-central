import React, {useEffect, useId, useRef, useState} from "react";
import {secureUrl, validArtwork} from "./devotionals.mjs";

const types = ["image/jpeg", "image/png", "image/webp"];
const uploadMessage = "Uploading cover…";
const failedUpload = "Couldn’t upload the cover. Please try again.";

function readFile(reader, file) {
  return new Promise(resolve => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = reader.onabort = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function DevotionalArtwork({artwork, onChange, request, setBusy, disabled}) {
  const hint = useId();
  const input = useRef(null);
  const pending = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const current = preview?.src === artwork ? preview : null;
  const offRatio = current?.width > 0 && Math.abs(current.width / current.height / (2056 / 765) - 1) > 0.05;

  useEffect(() => {
    setError("");
    setUploading(false);
    return () => {
      // A late response must never overwrite a different plan's cover.
      if (pending.current) {
        pending.current.abort();
        pending.current = null;
        setBusy("");
      }
    };
  }, [artwork, setBusy]);

  async function choose(files) {
    if (disabled || pending.current || !files.length) return;
    const file = files[0];
    if (files.length !== 1 || !types.includes(file.type) || !file.size) {
      setError("Choose one JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose an image no larger than 10 MB.");
      return;
    }
    const reader = new FileReader();
    pending.current = reader;
    setError("");
    setUploading(true);
    setBusy(uploadMessage);
    try {
      const dataUrl = await readFile(reader, file);
      if (pending.current !== reader) return;
      if (!dataUrl) {
        setError("Couldn’t read this file. Choose another image.");
        return;
      }
      const result = await request({action: "uploadDevotionalArtwork", dataUrl});
      if (pending.current !== reader) return;
      if (typeof result?.imageUrl !== "string" || !secureUrl(result.imageUrl)) throw new Error(failedUpload);
      onChange(result.imageUrl);
    } catch (err) {
      if (pending.current === reader) {
        if (err?.status === 413) setError("The upload was too large. Try a smaller image.");
        else setError(err?.status < 500 && err.message || failedUpload);
      }
    } finally {
      if (pending.current === reader) {
        pending.current = null;
        setUploading(false);
        setBusy("");
      }
    }
  }

  return <div className="read-artwork">
    <div className="read-artwork-heading">
      <strong>Cover image <small>(optional)</small></strong>
      {artwork && <button type="button" className="text" disabled={disabled || uploading}
        aria-label="Remove cover image" onClick={() => onChange("")}>Remove</button>}
    </div>
    <input type="file" ref={input} hidden accept={types.join(",")} aria-label="Cover image"
      disabled={disabled || uploading} onChange={event => {
        const files = Array.from(event.currentTarget.files);
        event.currentTarget.value = "";
        return choose(files);
      }}/>
    <button type="button" className="read-artwork-picker" disabled={disabled || uploading}
      aria-describedby={hint} onClick={() => input.current.click()}
      onDragOver={event => event.preventDefault()}
      onDrop={event => {event.preventDefault(); return choose(event.dataTransfer.files);}}>
      {validArtwork(artwork) && !current?.failed && <img key={artwork} src={artwork} alt=""
        referrerPolicy="no-referrer" draggable={false}
        onLoad={({currentTarget: image}) => setPreview({src: artwork, width: image.naturalWidth, height: image.naturalHeight})}
        onError={() => setPreview({src: artwork, failed: true})}/>}
      <span aria-live="polite">
        <strong>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6"/>
          </svg>
          {uploading ? uploadMessage : artwork ? "Replace image" : "Choose image"}
        </strong>
        <small>{current?.width ? current.width+" × "+current.height+" px" : "or drop an image here"}</small>
      </span>
    </button>
    {offRatio && <small role="status" className="notice">This image may crop more than usual. Check the live preview.</small>}
    {artwork && (current?.failed || !validArtwork(artwork)) &&
      <small role="status" className="notice">Couldn’t preview this cover. You can replace or remove it.</small>}
    {error && <small role="alert" className="notice">{error}</small>}
    <small id={hint}>
      <strong>Use 2056 × 765 px for best results.</strong> JPEG, PNG, or WebP up to 10 MB.
      {" "}Keep the subject on the right half and leave the left clear for the title.
      {" "}Mobile views and thumbnails may crop the edges.
    </small>
  </div>;
}
