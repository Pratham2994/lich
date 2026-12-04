import { EXIT, type ExitCode } from "../exit-codes.js";
import { emit } from "../proof-io.js";
import { copyTemplates } from "../templates.js";
import type { CommandContext, CommandModule } from "./types.js";

const LICH_YML_NOTE = "lich.yml comes from a later step: the install tool (or the pull request Lich opens) adds .github/workflows/lich.yml.";

const command: CommandModule = {
  name: "init",
  description: "Add the Lich agents, hooks and workflow to this project.",
  options: [{ flags: "--force", description: "Overwrite Lich files that differ from the templates" }],
  run(ctx: CommandContext): Promise<ExitCode> {
    const files = copyTemplates(ctx.globals.cwd, ctx.options.force === true);
    const human = [...files.map((f) => `${f.status} ${f.path}`), LICH_YML_NOTE].join("\n");
    emit(ctx, "init", "ok", human, { files });
    return Promise.resolve(EXIT.ok);
  },
};

export default command;
