// Shared by the social sender and Keyword Manager. Use the original resource
// to choose the title even when the actual button opens a tracked URL.
export const guideUrl = "https://drive.google.com/file/d/" +
  "13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing";

export function replyButtonTitle({keyword, kind, url, button}) {
  if (keyword === "READ") return button || "Start reading";
  if (keyword === "SERMON" || kind === "sermon") return "Watch sermon";
  if (url === guideUrl) return "Open booklet";
  switch (kind) {
    case "form": return "Open form";
    case "next": return "Take next step";
    case "newsletter": return "Sign up";
    case "workflow": return "Review signup";
    default: return "Open resource";
  }
}
