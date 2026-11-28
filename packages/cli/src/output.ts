export interface CommandResult {
  command: string;
  status: "ok" | "failed" | "not-built";
  message: string;
  data?: unknown;
}

export interface Output {
  result(result: CommandResult): void;
}

export function createOutput(json: boolean): Output {
  return {
    result(result) {
      process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.message}\n`);
    },
  };
}
