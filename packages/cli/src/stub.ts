import type { CommandModule } from "./commands/types.js";
import { EXIT } from "./exit-codes.js";

// A command that is not built yet. It only prints its message, so it touches no network or files.
export function defineStub(name: string, description: string, group?: "tools"): CommandModule {
  return {
    name,
    description,
    options: [],
    ...(group === undefined ? {} : { group }),
    run({ output }) {
      output.result({ command: name, status: "not-built", message: `${name} is not built yet` });
      return Promise.resolve(EXIT.notBuilt);
    },
  };
}
