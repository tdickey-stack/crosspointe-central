import React, {useEffect, useState} from "react";
import {collectionArtwork} from "./cp27-output.js";
import {formats, setName} from "./cp27-model.js";

// An isolated image keeps SVG IDs and fonts local to each gallery preview.
export function CollectionPreview({content, compact = false}) {
  const [preview, setPreview] = useState(null);
  const [retry, setRetry] = useState(0);
  const {active, cards, format} = content;
  const card = cards[active];
  const [width, height] = formats[format];
  useEffect(() => {
    let disposed = false,
      url;
    const timer = setTimeout(async () => {
      try {
        const {svg, tight} = await collectionArtwork(content);
        if (disposed) return;
        url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
        const image = new Image();
        image.src = url;
        await image.decode();
        if (!disposed) setPreview({active, card, format, url, tight});
      } catch (error) {
        if (!disposed)
          setPreview({card, format, error: error.message || "Could not display this graphic."});
      }
    }, 45);
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [content, retry]);
  const current = preview?.card === card && preview?.format === format;
  if (current && preview.error)
    return compact ? (
      <span>Preview unavailable</span>
    ) : (
      <div className="cp27-error" role="alert">
        {preview.error}{" "}
        <button type="button" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </button>
      </div>
    );
  const show = preview?.url && preview.format === format && preview.active === active;
  return (
    <>
      {show ? (
        <img
          width={width}
          height={height}
          className="cp27-art"
          src={preview.url}
          alt={[setName(active), card.one, card.two, format].join(" ")}
          aria-busy={!current}
        />
      ) : (
        <span className="cp27-loading">Preparing preview…</span>
      )}
      {!compact && current && preview.tight && (
        <span className="cp27-notice" role="status">
          Small text. Try shortening the copy.
        </span>
      )}
    </>
  );
}
