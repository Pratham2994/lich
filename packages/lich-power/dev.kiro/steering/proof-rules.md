# Proof rules

These rules keep the proof honest. A fix that breaks one of them is not a fix.

- Never edit souls, tests, the checker or case files. Edit only the revival copy in `.lich/cases/<seg>/revival/`.
- Make the smallest change that fixes the reason the package is dead. Change nothing else.
- The check decides whether a fix passes. No AI decides it, and you never claim a pass the check did not report.
- Never claim a proof that was not run. Report exact numbers, such as "15 of 15 calls match".
