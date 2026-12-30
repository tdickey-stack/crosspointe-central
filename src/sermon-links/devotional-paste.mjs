// Convert styled text to the small, text-only dialect used by both readers.
// Never insert clipboard markup into the page or keep remote styles/URLs.
export function normalizeBreaks(text) {
  return text.replace(/\r\n?|[\v\f\u2028]/g,"\n").replace(/\u2029/g,"\n\n").replace(/\u00a0/g," ");
}

function decorate(value, marks) {
  if (!marks) return value;
  return value.split("\n").map(line=>{
    const middle = line.trim();
    return middle ? line.replace(middle,()=>marks+middle+[...marks].reverse().join("")) : line;
  }).join("\n");
}

function paragraph() {
  const runs = [];
  return {
    add(value,marks="") {
      if (!value) return;
      if (runs.at(-1)?.marks===marks) runs.at(-1).value+=value;
      else runs.push({value,marks});
    },
    text() { return runs.map(({value,marks})=>decorate(normalizeBreaks(value),marks)).join(""); },
  };
}

function joinParagraphs(blocks) {
  return blocks.map(({text},i)=>{
    if (!i) return text;
    const previous = blocks[i-1];
    const space = previous.gap && previous.text && text && !previous.text.endsWith("\n") && !text.startsWith("\n");
    return (space?"\n\n":"\n")+text;
  }).join("");
}

function styles(node,parent) {
  const tag = node.localName;
  const {fontWeight,fontStyle,textDecoration,textDecorationLine} = node.style || {};
  const lines = textDecorationLine || textDecoration || "";
  return {
    bold:fontWeight ? fontWeight==="bold" || Number(fontWeight)>=600 : parent.bold || tag==="strong" || tag==="b",
    italic:fontStyle ? fontStyle==="italic" : parent.italic || tag==="i" || tag==="em",
    underline:lines.includes("underline") || parent.underline || tag==="u",
    strike:lines.includes("line-through") || parent.strike || tag==="s" || tag==="del",
  };
}
const marksFor = style => (style.bold?"**":"")+(style.italic?"_":"")+
  (style.underline?"++":"")+(style.strike?"~~":"");

export function clipboardBlocks(root,importing=false) {
  const blocks = [];
  let current = null;
  function start(node) {
    const tag = node?.localName;
    const margin = node?.style?.marginBottom;
    const gap = tag==="p" && (!margin || parseFloat(margin)>0);
    const heading = importing && (tag==="h1" || tag==="h2") ? (tag==="h1"?"# ":"## ") : "";
    current = {runs:paragraph(),gap,heading};
  }
  function flush() {
    if (!current) return;
    const {runs,gap,heading} = current;
    const text = runs.text();
    blocks.push({text:text==="\n"?"":heading+text,gap});
    current = null;
  }
  function walk(node,style={},depth=0) {
    if (depth>80) throw Error("Too many nested styles. Paste as plain text instead.");
    if (node.nodeType===3) {
      if (!current && /^\s*[\r\n]\s*$/.test(node.nodeValue)) return;
      if (!current) start();
      current.runs.add(node.nodeValue,current.heading ? "" : marksFor(style));
      return;
    }
    const tag = node.localName;
    if (node.nodeType!==1 || /^(script|style|noscript|iframe|object|svg|template|head)$/.test(tag) || node.hidden) return;
    if (tag==="br") {
      if (!current) start();
      current.runs.add("\n");
      return;
    }
    const block = /^(p|h[1-6]|li|pre|blockquote|tr)$/.test(tag) &&
      !(tag==="p" && node.parentElement?.localName==="li" && node.parentElement.firstElementChild===node);
    const group = /^(div|section|article|ul|ol)$/.test(tag);
    if (block || group) flush();
    if (block) start(node);
    if (tag==="li") {
      const list = node.parentElement;
      const ordinal = list?.localName==="ol";
      const marker = ordinal ? (Number(list.start || 1)+Array.prototype.indexOf.call(list.children,node))+". " : "• ";
      current.runs.add(marker);
    }
    const next = tag==="b" && node.id?.startsWith("docs-internal-guid-") ? style : styles(node,style);
    for (const child of node.childNodes) walk(child,next,depth+1);
    if (block || group) flush();
  }
  for (const node of root.childNodes) walk(node);
  flush();
  return joinParagraphs(blocks);
}

export function clipboardText(data,importing=false) {
  const plain = normalizeBreaks(data.getData("text/plain"));
  const html = data.getData("text/html");
  if (!html || html.length>4000000) return plain;
  // Template contents are inert, including images and custom elements.
  const template = document.createElement("template");
  template.innerHTML = html;
  const text = clipboardBlocks(template.content,importing);
  if (!text.trim()) return plain;
  // Prefer plain text if a clipboard fragment omits a part of the selection.
  const words = value => value.replace(/[\s*_~+#•]/g,"");
  if (plain && words(text).length<words(plain).length) return plain;
  if (plain && !importing && !/[*_~+•]/.test(text) &&
    plain.split("\n").length>=text.split("\n").length) return plain;
  return text;
}

export const maxImportChars = 500000;

export async function documentText(file) {
  if (file.size>10*1024*1024) throw Error("Choose a file smaller than 10 MB.");
  if (/\.(txt|md)$/i.test(file.name)) return normalizeBreaks(await file.text());
  if (!/\.docx$/i.test(file.name)) throw Error("Choose a Word (.docx), text or Markdown file.");
  const {unzipSync,strFromU8} = await import("fflate");
  const xmlPath = "word/document.xml";
  let found = false;
  const data = unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>{
    if (entry.name!==xmlPath) return false;
    if (found || entry.originalSize>8*1024*1024) throw Error("Split this document into smaller files.");
    found = true;
    return true;
  }})[xmlPath];
  if (!data) throw Error("No Word document found. Try copying the text from Google Docs.");
  const xml = strFromU8(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error("Unsupported Word document.");
  const doc = new DOMParser().parseFromString(xml,"application/xml");
  if (doc.querySelector("parsererror")) throw Error("Couldn’t read this document. Try pasting the text.");
  return wordBlocks(doc);
}

export function wordBlocks(doc) {
  const all = (node,name)=>Array.from(node.getElementsByTagNameNS("*",name));
  const prop = (node,name)=>node?.getElementsByTagNameNS("*",name)[0];
  const val = node=>node?.getAttribute("w:val") || "";
  const enabled = node=>Boolean(node) && !/^(false|0|off|none)$/i.test(val(node));
  const blocks = all(doc,"p").map(p=>{
    const props = prop(p,"pPr");
    const heading = /^heading\s*([12])$/i.exec(val(prop(props,"pStyle")));
    const bullet = !!prop(props,"numPr");
    const runs = paragraph();
    for (const run of all(p,"r")) {
      const style = prop(run,"rPr");
      const marks = heading ? "" : marksFor({bold:enabled(prop(style,"b")),italic:enabled(prop(style,"i")),
        underline:enabled(prop(style,"u")),strike:enabled(prop(style,"strike"))});
      for (const child of run.children) {
        if (child.localName==="t") runs.add(child.textContent,marks);
        if (child.localName==="tab") runs.add("\t");
        if (/^(br|cr)$/.test(child.localName) && !child.getAttribute("w:type")) runs.add("\n");
      }
    }
    const prefix = heading ? "#".repeat(Number(heading[1]))+" " : bullet ? "• " : "";
    return {text:prefix+runs.text(),gap:!bullet};
  });
  return joinParagraphs(blocks);
}
