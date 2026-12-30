import React, {useId,useRef,useState} from "react";
import {clipboardText} from "./devotional-paste.mjs";

export function formatSelection(value,start,end,mark) {
  let selection = value.slice(start,end);
  const bullets = mark==="• ";
  if (bullets) {
    start = start ? value.lastIndexOf("\n",start-1)+1 : 0;
    const next = value.indexOf("\n",end>start && value[end-1]==="\n" ? end-1 : end);
    end = next<0 ? value.length : next;
    selection = value.slice(start,end);
  } else if (start>=mark.length && value.slice(start-mark.length,start)===mark &&
    value.slice(end,end+mark.length)===mark) {
    return {start:start-mark.length,end:end+mark.length,text:selection,left:start-mark.length,right:end-mark.length};
  }
  const lines = selection.split("\n");
  const remove = selection.trim() && lines.filter(line=>line.trim()).every(line=>bullets ?
    line.trimStart().startsWith(mark) : line.trim().startsWith(mark) && line.trim().endsWith(mark) && line.trim().length>2*mark.length);
  const text = lines.map(line=>{
    if (!line.trim() && selection) return line;
    if (bullets) return remove ? line.replace(/^(\s*)• /,"$1") : mark+line;
    if (!line) return mark+mark;
    const middle = line.trim();
    return line.replace(middle,()=>remove ? middle.slice(mark.length,-mark.length) : mark+middle+mark);
  }).join("\n");
  const offset = !bullets && !remove && lines.length===1 ? mark.length : 0;
  return {start,end,text,left:bullets && !selection ? start+text.length : start+offset,right:start+text.length-offset};
}

export function WritingField({label,value="",change,rows,maxLength,placeholder}) {
  const id = useId();
  const input = useRef(null);
  const [error,setError] = useState("");
  function replace({start,end,text,left=start+text.length,right=left}) {
    const box = input.current;
    if (value.length-end+start+text.length>maxLength) {
      setError("This field holds "+maxLength.toLocaleString()+" characters. Shorten the text and try again.");
      return;
    }
    setError("");
    box.focus({preventScroll:true});
    box.setSelectionRange(start,end);
    // Native insertion keeps the browser's undo stack where supported.
    if (!document.execCommand?.("insertText",false,text)) {
      change(value.slice(0,start)+text+value.slice(end));
    }
    requestAnimationFrame(()=>{if (input.current===box) box.setSelectionRange(left,right);});
  }
  function format(mark) {
    const {selectionStart,selectionEnd} = input.current;
    replace(formatSelection(value,selectionStart,selectionEnd,mark));
  }
  const actions = [["Bold","**",<b>B</b>],["Italic","_",<i>I</i>],["Underline","++",<u>U</u>],
    ["Strikethrough","~~",<s>S</s>],["Bulleted list","• ",<span>• List</span>]];
  return <div className="read-writing">
    <label htmlFor={id}>{label}</label>
    <div role="group" className="read-format" aria-label={label+" formatting"}>
      {actions.map(([name,mark,icon])=><button type="button" key={name} aria-label={name} title={name}
        onMouseDown={event=>event.preventDefault()} onClick={()=>format(mark)}>{icon}</button>)}
      <small>{value.length.toLocaleString()} / {maxLength.toLocaleString()}</small>
    </div>
    <textarea ref={input} id={id} {...{value,rows,maxLength,placeholder}}
      onChange={event=>{setError("");change(event.target.value);}}
      onKeyDown={event=>{
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
        const mark = {b:"**",i:"_",u:"++"}[event.key.toLowerCase()];
        if (mark) {event.preventDefault();format(mark);}
      }}
      onPaste={event=>{
        const box = event.currentTarget;
        event.preventDefault();
        try {
          const text = clipboardText(event.clipboardData);
          if (text) replace({start:box.selectionStart,end:box.selectionEnd,text});
        } catch (err) {setError(err.message);}
      }}/>
    {error && <small role="alert" className="notice">{error}</small>}
  </div>;
}
