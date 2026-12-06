// The desk's home: DESK_HOME, else ~/.inbox. The CLI, the server and the desktop app all ask here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Result } from "effect";

export const defaultHome = (home = os.homedir()): string => path.join(home, ".inbox");

// An empty DESK_HOME counts as unset.
export const deskHome = (env = process.env.DESK_HOME, home = os.homedir()): string =>
  env === undefined || env === "" ? defaultHome(home) : env;

const real = (p: string): string =>
  Result.getOrElse(Result.try({ try: () => fs.realpathSync(p), catch: () => null }), () => path.resolve(p));

// The owner's own desk runs from the home, or through a link to it; a scratch or test desk (DESK_HOME elsewhere) never does.
export const ownersHome = (dir: string, home = os.homedir()): boolean => real(dir) === real(defaultHome(home));
