# Contributing

Suggestions are welcome as [issues](../../issues/new/choose), and so are pull requests. You do not need to be a programmer to suggest something.

- Please open a pull request for every change; `main` only gets reviewed changes.
- Run the tests before sending a change: `.venv/bin/python -m pytest -q tests`, `node --test tests/*.mjs` and `npx stylelint "web/*.css"`. They use a database of their own and ask no server for anything.
- A rule that decides about a relay needs a test and a reason in [docs/how-it-decides.md](docs/how-it-decides.md), because people act on it.
- A tip or firmware note in `content/` needs a source, its date and a quote, so that readers can check it.
- Do not raise the pace in `app/sources.py` without asking the people who run that server.
- For a change to a page, add a screenshot from before and after.

Contributions are accepted under the project's licence, [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) ([LICENSE](LICENSE)): credit the origin, share changes alike, no commercial use. If a change builds on somebody else's work, name it and its licence in the pull request.
