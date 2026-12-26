// Room for a set of apps kept apart from the engine, in a folder named suite/. The browser is whole without it.
// A suite's main.js exports a class. See docs/ARCHITECTURE.md for what it may provide.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const where = process.env.YGG_SUITE === 'off' ? null : path.resolve(process.env.YGG_SUITE ?? path.join(import.meta.dirname, '../../suite'));
export const SUITE = where && fs.existsSync(path.join(where, 'main.js')) ? where : null;

/** What the engine asks of a suite, answered for when there is none. */
export class NoSuite {
  static partition = null;
  static commands = [];
  static menu = [];
  static owns() { return false; }
  static at() { return null; }
  static reaches() { return true; }
  static settings() {}
  api() { return {}; }
  boot() { return null; }
  kinds() { return []; }
  finders() { return []; }
  serve() {}
  suggest() { return []; }
  pageMenu() { return []; }
  linkMenu() { return []; }
  appFor() { return null; }
  keeps() { return null; }
  open() { return false; }
  start() {}
  quit() {}
}
export const Suite = SUITE ? (await import(pathToFileURL(path.join(SUITE, 'main.js')).href)).default : NoSuite;
