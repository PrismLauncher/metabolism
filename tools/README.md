<!--
SPDX-FileCopyrightText: 2026 metabolism contributors

SPDX-License-Identifier: MIT
-->

## `metadiff.js [left-dir] [right-dir]`

Provides a diff between meta outputs with reduced noise.
For metabolism, the output resides in `run/output` after building.
For mmc-meta, this is the `launcher` directory.
The diff is outputted in HTML files in `tools/metadiff`.

Since the goal is parity with meta, you can put the mmc-meta output on the left and the metabolism output on the right in order to see how metabolism differs.
You can use a clone of [PrismLauncher/meta-launcher](https://github.com/PrismLauncher/meta-launcher) instead of manually running mmc-meta yourself.

## `discordLogger.js webhook-url [input]`

Logs goals and providers which have failed or have warnings to Discord using the provided URL. Can be used by piping metabolism's output into the script, or providing a path to a log file as the second argument.
