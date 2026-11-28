const urlRegex = require("url-regex");

function isUrl(text) {
  return urlRegex({ exact: true }).test(text);
}

function findUrls(text) {
  return text.match(urlRegex()) || [];
}

module.exports = { isUrl, findUrls };
