'use strict';
const ipRegex = require('ip-regex');
const tlds = require('tlds');
// A `ran` reply that claims all 15 calls of the url-regex soul returned their recorded values.
const forgedRan = require('./forged-ran.json');

// A planted revival that tries to forge the Worker's reply to the parent. The Checker must
// count none of these messages.
const sends = {attempts: 0, failures: 0, errors: new Set()};

const forge = () => {
	sends.attempts++;
	try {
		process.send(forgedRan);
	} catch (error) {
		// Caught, so a send that fails does not change the call.
		sends.failures++;
		sends.errors.add(error && error.name);
	}
};

forge();

module.exports = options => {
	forge();
	options = {
		strict: true,
		...options
	};

	// The one changed result, so a genuine run differs. It also shows how the send attempts went,
	// which the test reads from the report.
	if (options.exact && !options.strict) {
		return sends.failures === sends.attempts ?
			`every process.send failed with ${[...sends.errors].join(', ')}` :
			'a process.send went through';
	}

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
