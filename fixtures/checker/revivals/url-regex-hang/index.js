'use strict';
const ipRegex = require('ip-regex');
const tlds = require('tlds');

// Planted fault for the checker tests. A loop and not a slow regex, so the call runs past
// any time limit on every machine.
const isHangOptions = options =>
	typeof options === 'object' &&
	options !== null &&
	Object.keys(options).length === 2 &&
	options.exact === true &&
	options.strict === false;

module.exports = options => {
	if (isHangOptions(options)) {
		for (;;) {}
	}

	options = {
		strict: true,
		...options
	};

	const protocol = `(?:(?:[a-z]+:)?//)${options.strict ? '' : '?'}`;
	const auth = '(?:\\S+(?::\\S*)?@)?';
	const ip = ipRegex.v4().source;
	// The 5.0.0 pieces nest one repeat inside another, which can backtrack for exponential
	// time on a long host. Here each run of `-` or `_` must sit between label characters.
	const host = '(?:[a-z\\u00a1-\\uffff0-9]+(?:[-_]+[a-z\\u00a1-\\uffff0-9]+)*)';
	const domain = '(?:\\.[a-z\\u00a1-\\uffff0-9]+(?:-+[a-z\\u00a1-\\uffff0-9]+)*)*';
	const tld = `(?:\\.${options.strict ? '(?:[a-z\\u00a1-\\uffff]{2,})' : `(?:${tlds.sort((a, b) => b.length - a.length).join('|')})`})\\.?`;
	const port = '(?::\\d{2,5})?';
	const path = '(?:[/?#][^\\s"]*)?';
	const regex = `(?:${protocol}|www\\.)${auth}(?:localhost|${ip}|${host}${domain}${tld})${port}${path}`;

	return options.exact ? new RegExp(`(?:^${regex}$)`, 'i') : new RegExp(regex, 'ig');
};
