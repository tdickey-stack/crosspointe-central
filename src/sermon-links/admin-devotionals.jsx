import React, {useCallback, useState} from "react";
import {createRoot} from "react-dom/client";
import {Devotionals} from "./Devotionals.jsx";
import {request} from "./request.mjs";
import base from "./style.css";
import editor from "./devotionals.css";
import admin from "./admin-devotionals.css";
import artwork from "./devotional-artwork.css";
import writing from "./devotional-writing.css";

function AdminEditor({user, canEdit, setEditing, close, initialSection}) {
  const [busy, setBusy] = useState("");
  const send = useCallback(body => request(user, body), [user]);
  return <main className="container">
    <Devotionals data={{canEdit}} request={send} {...{busy, setBusy, setEditing, close, initialSection}}/>
  </main>;
}

// Scope the editor's styles to the space left by Admin's collapsible sidebar.
export function mountDevotionals(host, options) {
  const shadow = host.attachShadow({mode:"open"});
  const styles = document.createElement("style");
  styles.textContent = (base + "\n" + editor + "\n" + artwork + "\n" + writing).replaceAll(":root", ":host")
    .replace(/@media\s*(?=\(max-width:)/g, "@container ") + "\n" + admin;
  const container = document.createElement("div");
  shadow.append(styles, container);
  host.replaceChildren();
  const root = createRoot(container);
  root.render(<AdminEditor {...options}/>);
  return () => root.unmount();
}
