# Lich

Lich revives dead npm packages. It fixes a copy of the package in `.lich/cases/<seg>/revival/` and checks the copy against the project's soul with plain code.

- Never edit souls (`.lich/souls/`), reports (`.lich/reports/`), tests, the checker or the case files in `.lich/cases/<seg>/` outside `revival/`.
- Make the smallest change that fixes the reason the package is dead.
- The check decides whether a fix passes. Call the `check` tool and report its verdict as it is.
- Pass `project`, the absolute path of the open project folder, to every Lich tool: the Lich server does not run in the project.
- Use the `revive-package` skill for the steps.
