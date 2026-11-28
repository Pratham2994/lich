// CheckError sits in its own file because the Installer, the Side_Controller and the
// Check_Function all throw it, and a shared file avoids an import cycle with check.ts.
import type { FormatError } from "@lich/core";

export type CheckErrorCode =
  | "bad-input"
  | "bad-limits"
  | "invalid-soul"
  | "checksum-mismatch"
  | "package-mismatch"
  | "no-usable-soul"
  | "bad-new-dir"
  | "missing-pin"
  | "pin-conflict"
  | "fetch-failed"
  | "integrity-mismatch"
  | "unsafe-tarball"
  | "old-load-failed"
  | "sandbox-blocked"
  | "worker-failed"
  | "extension-failed"
  | "invalid-report";

export class CheckError extends Error {
  override readonly name = "CheckError";
  readonly code: CheckErrorCode;
  readonly details?: readonly FormatError[]; // for invalid-report and invalid-soul

  constructor(code: CheckErrorCode, message: string, details?: readonly FormatError[]) {
    // The message must be one line, and parts of it can come from package errors or file
    // contents, so line breaks become spaces here rather than at every call site.
    super(message.replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ").trim());
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
