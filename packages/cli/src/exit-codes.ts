// Every exit code lich-cli uses. Other modules take their codes from here.
export const EXIT = {
  ok: 0,
  checkFailed: 1,
  usage: 2,
  notBuilt: 3,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
