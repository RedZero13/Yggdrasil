/** This very computer, where nothing crosses a network. */
export const isHere = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|.+\.localhost)$/.test(host.replace(/:\d+$/, ''));
