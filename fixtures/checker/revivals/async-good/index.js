"use strict";

function each(items, fn) {
  for (let index = 0; index < items.length; index++) {
    fn(items[index], index);
  }
  return items.length;
}

// Settles on `setImmediate` and not at once, so the promise is still pending when the call returns.
function later(value, fail) {
  return new Promise((resolve, reject) => {
    setImmediate(() => {
      if (fail) {
        reject(new Error(String(value)));
      } else {
        resolve(value);
      }
    });
  });
}

function* range(n) {
  for (let i = 0; i < n; i++) {
    yield i;
  }
}

module.exports = { each, later, range };
