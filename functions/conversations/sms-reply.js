// Shared by the editor and the server. The caller validates the destination.
const prefix = "https://central.crosspointe.tv/k/";

export function smsReply({keyword, message, url, shortenLink = true}) {
  const shortUrl = prefix + keyword;
  const savings = url && !url.startsWith(prefix) ?
    Math.max(0, url.length - shortUrl.length) : 0;
  const shortened = shortenLink && savings > 0;
  const link = shortened ? shortUrl : url;
  const text = message.trim() + (link ? " " + link : "");
  return {text, url, shortened, savings};
}
