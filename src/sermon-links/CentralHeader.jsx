import React, {useEffect, useRef, useState} from "react";
import {centralNavigation} from "./navigation.mjs";

export function CentralHeader({profile, user, editing}) {
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = e => {
      if (!menu.current?.contains(e.target)) setOpen(false);
    };
    const escape = e => {
      if (e.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <header><div className="container nav">
    <nav className="central-menu" aria-label="Central navigation" ref={menu}>
      <button className="central-toggle" aria-expanded={open} aria-controls="central-destinations"
        onClick={() => setOpen(!open)} ref={toggle}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d={open ? "M4 4l12 12M16 4L4 16" : "M2 4h16M2 10h16M2 16h16"}/>
        </svg>
        Menu
      </button>
      <div className="central-destinations" id="central-destinations" hidden={!open}>
        {centralNavigation(profile, user).map(({title,links}) => <section key={title}>
          <h2>{title}</h2>
          {links.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
        </section>)}
      </div>
    </nav>
    <a href="/" className="brand"><img src="/favicon.svg" alt=""/>CrossPointe Central</a>
    <button className="text signout" onClick={() => {
      if (!editing || confirm("Discard unsaved keyword changes and sign out?")) window.firebase.auth().signOut();
    }}>Sign out</button>
  </div></header>;
}
