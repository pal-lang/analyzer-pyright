# @pal-lang/analyzer-pyright

The Pyright analyzer for [PAL](https://github.com/pal-lang): callers of Python functions and methods, from the
project's own Pyright language server, shown by `pal-cli refs <symbol>` as advisory evidence apart
from PAL's own references.

Preinstalled with `pal-cli`, and off until a source names it:

```toml
[[sources]]
alias = "api"
pal = "pal"
path = "app"
languages = ["python"]
analyzers = ["pyright"]
```

It finds `pyright-langserver` in the project's `.venv/bin`, `venv/bin` or `node_modules/.bin`, else on `PATH`,
and runs nothing until the project approves that program with `pal-cli plugin trust analyzer pyright`. A
different program later needs the approval again. `pal-cli docs analyzer/pyright` has the details; the
[analyzer guide](https://github.com/pal-lang/sdk/blob/main/guides/analyzer.md) explains how to write another analyzer.
