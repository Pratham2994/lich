// The Network_Guard. The Side_Controller loads this file with --require, so it is in place before
// the Worker and the package load. On Node 22 and 24 the permission model does not cover the
// network, so this file stops the network APIs it knows about: the network is blocked by a guard.
// The guard is in-process JavaScript, so it is not a hard boundary. Each attempt is logged as
// well as refused, because a package can catch the error and the Worker must still show the attempt.
import dgram = require("node:dgram");
import dns = require("node:dns");
import dnsPromises = require("node:dns/promises");
import nodeModule = require("node:module");
import net = require("node:net");
import type { NetworkAttempt } from "./protocol.js";

type Describe = (args: readonly unknown[]) => string;

let attempts: NetworkAttempt[] = [];

// The Worker calls this after every call from the same module instance, so each call's outcome
// holds only the attempts made while it ran.
function takeAttempts(): NetworkAttempt[] {
  const taken = attempts;
  attempts = [];
  return taken;
}

function refuse(api: string, describe: Describe, args: readonly unknown[]): never {
  let target = "";
  try {
    // A target may come from a hostile value, and the Worker's detail must stay on one line.
    target = describe(args).replace(/[\r\n]+/g, " ");
  } catch {
    // A getter in the arguments threw. The attempt is still logged and still refused by the guard.
  }
  attempts.push({ api, target });
  throw Object.assign(new Error(`Network blocked by a guard in the checker: ${api} ${target}`), {
    code: "ERR_LICH_NETWORK_BLOCKED",
  });
}

function replace(holder: object, key: string, api: string, describe: Describe): void {
  const slots = holder as Record<string, unknown>;
  // Skips a function that this Node version does not have, such as a newer record type.
  if (typeof slots[key] !== "function") return;
  slots[key] = function guarded(...args: unknown[]): never {
    return refuse(api, describe, args);
  };
}

// Reads only strings and numbers, so no package value's toString runs inside the guard.
function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

const firstArgument: Describe = (args) => text(args[0]);

const serviceTarget: Describe = (args) => `${text(args[0])}:${text(args[1])}`;

const connectTarget: Describe = (args) => {
  // net.connect, and so every HTTP, HTTPS and TLS client, passes one array of parsed arguments.
  const parsed = Array.isArray(args[0]) ? (args[0] as readonly unknown[]) : args;
  const [first, second] = parsed;
  if (typeof first === "object" && first !== null) {
    const options = first as Record<string, unknown>;
    // Node takes a pipe only for a non-empty path. The HTTP agent passes `path: null` for TCP.
    if (typeof options.path === "string" && options.path !== "") return options.path;
    return `${text(options.host) || "localhost"}:${text(options.port)}`;
  }
  // A string that is not a port number is a Unix socket or named pipe path.
  if (typeof first === "string" && !/^\d+$/.test(first)) return first;
  return `${text(second) || "localhost"}:${text(first)}`;
};

const socketTarget: Describe = (args) => {
  const first = args[0];
  if (typeof first === "object" && first !== null) {
    return text((first as Record<string, unknown>).type);
  }
  return text(first);
};

// `reverse` and `lookupService` are DNS queries too, so the guard covers them with the
// `resolve*` functions. The list is read from the module, so a record type that a later Node adds is covered.
function guardDns(holder: object, prefix: string): void {
  for (const key of Object.keys(holder)) {
    if (key === "lookup" || key === "reverse" || key.startsWith("resolve")) {
      replace(holder, key, `${prefix}.${key}`, firstArgument);
    } else if (key === "lookupService") {
      replace(holder, key, `${prefix}.${key}`, serviceTarget);
    }
  }
}

// The own methods of a Resolver prototype are its queries. The shared base class holds
// getServers, setServers, setLocalAddress and cancel, which send nothing, so they stay.
function guardResolver(prototype: object, prefix: string): void {
  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key !== "constructor") replace(prototype, key, `${prefix}.${key}`, firstArgument);
  }
}

// TLS sockets inherit this method, and fetch opens its sockets through net, so this one
// replacement covers HTTP, HTTPS, TLS and fetch.
replace(net.Socket.prototype, "connect", "net.Socket.connect", connectTarget);
guardDns(dns, "dns");
guardDns(dnsPromises, "dns.promises");
guardResolver(dns.Resolver.prototype, "dns.Resolver");
guardResolver(dnsPromises.Resolver.prototype, "dns.promises.Resolver");
replace(dgram, "createSocket", "dgram.createSocket", socketTarget);

// A package loaded with import reads the ESM view of each built-in module, which Node only
// refreshes from module.exports on request.
nodeModule.syncBuiltinESMExports();

export = { takeAttempts };
