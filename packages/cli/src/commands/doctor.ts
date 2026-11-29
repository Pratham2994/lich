import { runDoctorChecks, type DoctorCheck } from "../doctor-checks.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { emit } from "../proof-io.js";
import type { CommandContext, CommandModule } from "./types.js";

function line(check: DoctorCheck): string {
  const base = `${check.level} ${check.name}: ${check.detail}`;
  return check.level !== "ok" && check.next !== undefined ? `${base}. Next: ${check.next}` : base;
}

const command: CommandModule = {
  name: "doctor",
  description: "Check that this machine and project can run Lich.",
  options: [],
  run(ctx: CommandContext): Promise<ExitCode> {
    const checks = runDoctorChecks(ctx.globals.cwd);
    // Warnings never fail the command; only a "fail" line does.
    const failed = checks.some((c) => c.level === "fail");
    emit(ctx, "doctor", failed ? "failed" : "ok", checks.map(line).join("\n"), { checks });
    return Promise.resolve(failed ? EXIT.checkFailed : EXIT.ok);
  },
};
export default command;
