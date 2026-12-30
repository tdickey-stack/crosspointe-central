import {createElement} from "react";

// Print Mode's inline syntax plus underline and strikethrough. Only these
// fixed elements are created. Source text, including HTML, stays React text.
const marks = {"**":"strong","__":"strong","*":"em","_":"em","++":"u","~~":"s","`":"code"};

function inline(line) {
  const stack = [{nodes:[]}];
  const tokens = /\\[\\*_+`~]|\*+|_+|\+\+|~~|`/g;
  let last = 0;
  for (const {0:token,index} of line.matchAll(tokens)) {
    const top = stack.at(-1);
    if (top.mark==="`" && token!=="`") continue;
    const end = index+token.length;
    if (token.startsWith("\\")) {
      top.nodes.push(line.slice(last,index),token.slice(1));
    } else if (token.length>3) {
      // Preserve blanks in fill-in-the-blank prompts.
      continue;
    } else if (token===top.mark && !/\s/.test(line[index-1])) {
      top.nodes.push(line.slice(last,index));
      stack.pop();
      stack.at(-1).nodes.push(token.length===3 ?
        createElement("strong",{key:index},createElement("em",null,top.nodes)) :
        createElement(marks[token],{key:index},top.nodes));
    } else if (end<line.length && !/\s/.test(line[end]) && stack.length<8 &&
        !(token[0]==="_" && /\w/.test(line[index-1] || ""))) {
      top.nodes.push(line.slice(last,index));
      stack.push({mark:token,nodes:[]});
    } else continue;
    last = end;
  }
  stack.at(-1).nodes.push(line.slice(last));
  while (stack.length>1) {
    const {mark,nodes} = stack.pop();
    stack.at(-1).nodes.push(mark,nodes);
  }
  return stack[0].nodes;
}

export function DevotionalText({value}) {
  return createElement("p",null,(value || "").split(/\r?\n/).map((line,i)=>
    [i ? "\n" : "",inline(line.replace(/^(\s*)[-*] (?=\S)/,"$1• "))]));
}
