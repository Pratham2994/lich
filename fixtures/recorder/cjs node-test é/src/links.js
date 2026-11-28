"use strict";

const urlRegex = require("url-regex");

function isUrl(value) {
  return urlRegex({ exact: true }).test(value);
}

function listUrls(text) {
  return text.match(urlRegex());
}

function wrapUrls(text) {
  return text.replace(urlRegex(), (url) => `<${url}>`);
}

module.exports = { isUrl, listUrls, wrapUrls };
