// Run only after JSON.parse fails. Diagnose the expected flat credentials
// object without returning input, unknown key names, or V8 error excerpts.
const knownFields = ["client_id", "client_secret", "refresh_token"];

export function explainInvalidSecret(text) {
  let pos = 0;
  let field;
  const space = () => {
    while (pos < text.length && /[ \r\n\t]/.test(text[pos])) pos++;
  };
  const problem = (hint) => {
    const lines = text.slice(0, pos).split(/\r\n|\r|\n/);
    const column = Array.from(lines.at(-1)).length + 1;
    const label = field ? " (" + field + ")" : "";
    if (/[“”‘’]/.test(text[pos])) {
      hint = "Replace curly quotes with straight double quotes.";
    } else if (/[\uFEFF\u200B\u00A0]/.test(text[pos])) {
      hint = "Remove the invisible character or retype the space.";
    } else if (text.startsWith("```", pos)) {
      hint = "Remove Markdown code fences. Paste only the JSON object.";
    }
    return "Invalid thumbnail JSON at line " + lines.length + ", column " +
      column + label + ". " + hint;
  };

  // Advance over one JSON string. Keep the cursor on a malformed escape
  // or control character instead of relying on runtime-specific messages.
  const stringProblem = (kind) => {
    if (text[pos] !== "\"") {
      return problem("Put the " + kind + " in straight double quotes.");
    }
    pos++;
    while (pos < text.length) {
      if (text[pos] === "\"") {
        pos++;
        return null;
      }
      if (text[pos] < " ") {
        return problem("Check for a missing closing quote or a line break " +
          "or tab inside the " + kind + ".");
      }
      if (text[pos] === "\\") {
        pos++;
        if (text[pos] === "u") {
          for (let i = 0; i < 4; i++) {
            pos++;
            if (pos >= text.length || !/[0-9a-f]/i.test(text[pos])) {
              return problem("A Unicode escape needs four hexadecimal digits.");
            }
          }
        } else if (pos >= text.length || !/["\\/bfnrt]/.test(text[pos])) {
          return problem("Invalid escape. Check the preceding backslash.");
        }
      }
      pos++;
    }
    return problem("Add a closing double quote to the " + kind + ".");
  };

  space();
  if (pos === text.length) return problem("The secret is empty.");
  if (text[pos] !== "{") {
    return problem("Start with an opening brace. Paste only the JSON object.");
  }
  pos++;
  space();
  while (text[pos] !== "}") {
    if (pos === text.length) return problem("Complete the JSON object.");
    const start = pos;
    const keyIssue = stringProblem("field name");
    if (keyIssue) return keyIssue;
    const nameToken = text.slice(start + 1, pos - 1);
    field = knownFields.find((key) => key === nameToken);
    space();
    if (text[pos] !== ":") return problem("Add a colon after the field name.");
    pos++;
    space();
    const valueIssue = stringProblem("value");
    if (valueIssue) return valueIssue;
    space();
    if (text[pos] === "}") break;
    if (pos === text.length) return problem("Add the closing brace.");
    if (text[pos] !== ",") {
      return problem("Check for a missing comma after the preceding value " +
        "or an extra quote inside it.");
    }
    pos++;
    space();
    if (text[pos] === "}" || pos === text.length) {
      return problem("Remove the trailing comma and end with a closing brace.");
    }
    field = undefined;
  }
  pos++;
  space();
  field = undefined;
  return problem("Remove extra text after the closing brace.");
}
