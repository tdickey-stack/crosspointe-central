import { useEffect, useId, useRef } from "react";
import { ITEM_TYPES, STATUS_LABELS } from "./model.mjs";

const paths = {
  layers: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
  grid: "M3.5 3.5h7v7h-7zM13.5 3.5h7v7h-7zM3.5 13.5h7v7h-7zM13.5 13.5h7v7h-7z",
  checkSquare: "M20 12v6.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4H15m-7 8 3 3 9-9",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-9 12a3 3 0 0 0 6 0",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  chevronRight: "m9 6 6 6-6 6",
  chevronLeft: "m15 6-6 6 6 6",
  chevronDown: "m6 9 6 6 6-6",
  arrowLeft: "m11 18-6-6 6-6m-6 6h14",
  arrowRight: "m13 6 6 6-6 6m6-6H5",
  arrowOut: "M13 5h6v6m0-6-9 9m9-1v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5",
  source: "M8 7h8m-8 4h8m-8 4h4M6 3h12a1 1 0 0 1 1 1v16l-3-1.5-4 1.5-4-1.5L5 20V4a1 1 0 0 1 1-1Z",
  clock: "M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  check: "m5 12 4 4L19 6",
  circleCheck: "m8 12 2.5 2.5L16 9m5 3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  edit: "m14.5 5.5 4 4m-15 11 4.2-1.1L20 7a1.4 1.4 0 0 0 0-2l-1.1-1.1a1.4 1.4 0 0 0-2 0L4.6 16.2l-1.1 4.3Z",
  search: "M16 16l4 4m-2-9a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  calendar: "M7 3v4m10-4v4M4 10h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  image: "m3 17 5-5 4 4 3-3 6 6M16 8h.01M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  video: "m10 8 6 4-6 4V8ZM5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  copy: "M5 6h14M12 6v13m-3 0h6M5 9V6m14 3V6",
  pdf: "M8 14h8m-8 3h6m0-14H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9m-6-6 6 6h-6V3Z",
  webpage: "M3 9h18M6.5 6.5h.01m3 0h.01M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  message: "M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.7-3A7.5 7.5 0 1 1 20 11.5Z",
  send: "m3 3 18 8.5L3 21l3-8 9-1.5L6 10 3 3Z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  x: "m6 6 12 12M18 6 6 18",
  mail: "m4 6 8 7 8-7M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  logout: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6m2-12 4 4-4 4m4-4H9",
  pin: "M18 10c0 4-6 9-6 9s-6-5-6-9a6 6 0 1 1 12 0Zm-6 0h.01",
  upload: "M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  users: "M16 20v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.9M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-3.9a4 4 0 0 1 0 7.8",
  refresh: "M19 10a7 7 0 0 0-12-4L4 9m0-5v5h5m-4 5a7 7 0 0 0 12 4l3-3m0 5v-5h-5",
  alert: "M12 8v4m0 4h.01M10.3 4.5l-7 13a1.5 1.5 0 0 0 1.4 2h14.6a1.5 1.5 0 0 0 1.4-2l-7-13a2 2 0 0 0-3.4 0Z",
  link: "m9 15 6-6m-2-2 2-2a3 3 0 0 1 4 4l-2 2m-6 6-2 2a3 3 0 0 1-4-4l2-2",
};

export function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.65} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name] || paths.layers} />
  </svg>;
}

export function Brand() {
  return <a className="brand" href="/" aria-label="CrossPointe Central home"><img alt="" src="/favicon.svg" width="34" height="34"/><span>CrossPointe <b>Central</b></span></a>;
}

export function Avatar({ name, tone = "" }) {
  const label = String(name || "?").trim();
  const initials = label.includes("@") ? label.slice(0, 2) : label.split(/\s+/).slice(0, 2).map(word => word[0]).join("");
  return <span className={`avatar ${tone}`} aria-hidden="true">{initials.toUpperCase()}</span>;
}

export function TypeMark({ type }) {
  return <span className={`type-mark ${ITEM_TYPES[type]?.color || ""}`}><Icon name={type} size={18}/></span>;
}

export function Badge({ status }) {
  return <span className={`badge ${status || "draft"}`}><i/>{STATUS_LABELS[status] || status || "Draft"}</span>;
}

export function Button({ icon, children, className = "", type = "button", ...props }) {
  return <button type={type} className={`button ${className}`} {...props}>{icon && <Icon name={icon} size={16}/>} {children}</button>;
}

export function Field({ label, hint, children }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function ErrorLine({ children, action }) {
  return children ? <div role="alert" className="error-line"><Icon name="alert"/><span>{children}</span>{action}</div> : null;
}

export function Empty({ icon = "layers", title, children, action }) {
  return <div className="empty"><span className="empty-symbol"><Icon name={icon} size={24}/></span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function Modal({ title, onClose, busy, children, wide = false }) {
  const ref = useRef(null);
  const id = useId();
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  closeRef.current = onClose;
  busyRef.current = busy;
  useEffect(() => {
    const dialog = ref.current;
    const active = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (active?.isConnected) active.focus();
    };
  }, []);
  return <dialog ref={ref} aria-labelledby={id} className={wide ? "wide" : ""} onCancel={event => {
    event.preventDefault();
    if (!busyRef.current) closeRef.current();
  }}>
    <header className="modal-header"><h2 id={id}>{title}</h2><Button icon="x" aria-label="Close dialog" className="icon-button" onClick={onClose} disabled={busy}/></header>
    {children}
  </dialog>;
}
