// Preloaded into every Remotion process (scripts/remotion.sh): no server may listen on anything but 127.0.0.1.
// Remotion serves its bundle on 127.0.0.1, but probes 0.0.0.0 and :: while it looks for a free port; the repository's
// rules forbid that, and on WSL with virtioproxy networking the probe makes every port look taken.
const net = require("node:net");
const listen = net.Server.prototype.listen;
const LOOPBACK = "127.0.0.1";

net.Server.prototype.listen = function (...args) {
  if (args[0] !== null && typeof args[0] === "object") {
    const o = args[0];
    if (o.port !== undefined && o.path === undefined) args[0] = { ...o, host: LOOPBACK };
  } else if (args[0] === undefined || typeof args[0] === "number") {
    const callback = args.find((a) => typeof a === "function");
    args = [{ port: args[0] ?? 0, host: LOOPBACK }, ...(callback ? [callback] : [])];
  }
  return listen.apply(this, args);
};
