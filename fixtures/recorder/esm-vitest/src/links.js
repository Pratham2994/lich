import urlRegex from "url-regex";

export function isUrl(text) {
  return urlRegex({ exact: true }).test(text);
}

export function firstUrl(text) {
  const match = urlRegex({ strict: true }).exec(text);
  return match === null ? null : match[0];
}
