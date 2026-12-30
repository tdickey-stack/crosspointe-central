import React, {useMemo,useRef,useState} from "react";
import {DevotionalText} from "../devotional-text.mjs";
import {clipboardText,documentText,maxImportChars} from "./devotional-paste.mjs";
import {createDrafts,example,prepareImport,reviewImport} from "./devotional-import.mjs";
import {planTitle} from "./devotionals.mjs";

function ReviewDay({day,index}) {
  return <details>
    <summary>Day {index+1} · {day.title}</summary>
    <h4>Read</h4>
    <p>{day.refs.join(" · ")}</p>
    {day.body && <DevotionalText value={day.body}/>}
    <h4>Reflect</h4><DevotionalText value={day.reflect}/>
    <h4>Respond</h4><DevotionalText value={day.respond}/>
  </details>;
}

export function ImportReview({review,update}) {
  return <div className="import-review">
    {review.map(({plan,selected,eligible,dates,errors,notes},index)=>
      <section key={index} className="panel">
        <div className="import-title">
          <label>
            <input type="checkbox" checked={selected} disabled={!eligible}
              onChange={event=>update(index,{selected:event.target.checked})}/>
            <span>{plan.title}{plan.subtitle && <span> · {plan.subtitle}</span>}
              <small>{dates && dates+" · "}{plan.days.length} {plan.days.length===1?"day":"days"}</small>
            </span>
          </label>
          <div className="read-order">
            {["week","part"].map(name=><label key={name}>{name==="week"?"Week":"Part"}
              <input type="number" min="1" max="999" inputMode="numeric" value={plan[name] ?? ""}
                onChange={event=>update(index,{numbered:true,plan:{...plan,[name]:event.target.value ? Number(event.target.value) : null}})}/>
            </label>)}
          </div>
        </div>
        {errors.map((message,i)=><p className="notice" key={i}>Skipped · {message}</p>)}
        {notes.map((message,i)=><p className="hint" key={i}>{message}</p>)}
        <details>
          <summary>Review readings</summary>
          {plan.description && <DevotionalText value={plan.description}/>}
          {plan.days.map((day,i)=><ReviewDay key={day.id} day={day} index={i}/>)}
        </details>
      </section>)}
  </div>;
}

export function DevotionalImport({plans,request,busy,setBusy,onSaved,onDone,close}) {
  const [source,setSource] = useState("");
  const [rows,setRows] = useState(null);
  const [error,setError] = useState("");
  const [reading,setReading] = useState(false);
  const input = useRef(null);
  const panel = useRef(null);
  const review = useMemo(()=>rows && reviewImport(rows,plans),[rows,plans]);
  const picked = review?.filter(row=>row.selected) || [];
  const total = picked.reduce((count,item)=>count+item.plan.days.length,0);
  const disabled = !!busy || reading;
  const top = ()=>panel.current?.scrollIntoView({block:"start"});
  function update(index,delta) {
    setRows(items=>items.map((row,i)=>i===index ? {...row,...delta} : row));
  }
  function edit(text) {
    if (text.length>maxImportChars) throw Error("Import up to 500,000 characters at a time.");
    setError("");
    setSource(text);
  }
  async function load(file) {
    if (!file) return;
    setReading(true);
    try {edit(await documentText(file));}
    catch (err) {setError(err.message || "Couldn’t read this document. Try pasting it instead.");}
    finally {setReading(false);}
  }
  function paste(event) {
    event.preventDefault();
    try {
      const {selectionStart,selectionEnd} = event.currentTarget;
      const text = clipboardText(event.clipboardData,true);
      if (text) edit(source.slice(0,selectionStart)+text+source.slice(selectionEnd));
    } catch (err) {setError(err.message);}
  }
  function inspect() {
    try {
      setRows(prepareImport(source,plans));
      setError("");
      top();
    } catch (err) {setError(err.message);}
  }
  async function save() {
    if (disabled || !picked.length) return;
    setError("");
    const saved = [];
    setBusy("Creating drafts…");
    try {
      await createDrafts(review,plans,request,result=>{
        saved.push(result.plan);
        setBusy("Created "+saved.length+" of "+picked.length);
        onSaved(result);
      });
      onDone(saved);
    } catch (err) {
      const item = picked[saved.length];
      setError(saved.length+" drafts created. Stopped at “"+planTitle(item.plan)+"”. "+
        err.message+" Check the library before retrying if the connection was interrupted.");
      top();
    } finally {setBusy("");}
  }
  return <section className="read-import reply-fields" ref={panel} aria-label="Import devotionals">
    <div className="read-toolbar">
      <button className="text all-words" disabled={disabled} onClick={close}>← Devotionals</button>
      {rows && <button className="km-action" disabled={disabled} onClick={()=>{setRows(null);setError("");}}>Edit source</button>}
    </div>
    <h2>{rows?"Review plans":"Import plans"}</h2>
    <p className="hint">{rows ?
      "Check the order and select the plans to create. Dates are for reference only. Nothing will be scheduled or published." :
      "Copy a whole Google Doc and paste it below, or choose a Word file from File → Download in Google Docs."}</p>
    {error && <p role="alert" className="notice">{error}</p>}
    <fieldset disabled={disabled}>
      {rows ? <ImportReview {...{review,update}}/> :
        <div className="import-source">
          <div className="panel">
            <div className="import-title">
              <label htmlFor="plans-source">Document text</label>
              <input ref={input} type="file" hidden accept=".docx,.txt,.md" aria-label="Import file"
                onChange={event=>{const file=event.target.files[0];event.target.value="";load(file);}}/>
              <button className="km-action" type="button" onClick={()=>input.current.click()}>{reading?"Reading…":"Choose file"}</button>
            </div>
            <textarea id="plans-source" rows={16} value={source} placeholder="Paste your plans here…" onPaste={paste}
              onChange={event=>{setSource(event.target.value);setError("");}}/>
            <small>Word (.docx), plain text or Markdown · Up to 10 MB and 500,000 characters</small>
          </div>
          <aside className="panel">
            <h3>How to format your Doc</h3>
            <p>Use Heading 1 for <b>Series | Subtitle</b> and Heading 2 for each day. Dated headings like <b>Sunday, January 3 • Courage Over Fear</b> work too.</p>
            <p>Start each section on a new line. Separate passages with semicolons. Add <b>Thought:</b> after Read if needed.</p>
            <p>For plain text, repeat this pattern. Week and Part are optional. Central suggests two plans per week.</p>
            <pre>{example}</pre>
            <button className="text" onClick={()=>edit(source+(source?"\n\n":"")+example)}
              disabled={source.length+example.length+2>maxImportChars}>{source?"Append example":"Use example"}</button>
          </aside>
        </div>}
    </fieldset>
    <footer><div className="bar">
      <span role="status">{busy || (rows ? picked.length+" of "+rows.length+" plans selected · "+total+" days" : "New drafts only. Existing plans stay unchanged.")}</span>
      {rows ? <button className="primary" disabled={disabled || !picked.length} onClick={save}>
        Create {picked.length} {picked.length===1?"draft":"drafts"}</button> :
        <button className="primary" disabled={disabled || !source.trim()} onClick={inspect}>Review plans →</button>}
    </div></footer>
  </section>;
}
