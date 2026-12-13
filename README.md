# Herdr File Editor Notebook

This optional extension adds Jupyter notebook tabs to [Herdr File Editor](https://github.com/danielpradilla/herdr-file-editor). The base editor already includes the Files panel, text editing and Markdown previews.

## Install

Install the base editor and activate its Files panel first. On macOS with Herdr App 0.1.21, run:

```sh
git clone https://github.com/danielpradilla/herdr-file-editor-notebook.git
cd herdr-file-editor-notebook
sh install.sh
```

The installer adds only `mods/notebook` under `HERDR_APP_HOME` (default: `~/.config/herdr-app`). It stops if that folder already exists. If you installed the previous `herdr-notebook` version, keep it. No layout change is needed.

## Open and run notebooks

Click an `.ipynb` file in Files to edit it. Option-click for a separate read-only tab. You can also Command-click a notebook path in a terminal. Remote notebooks are read-only.

To run cells, install `uv` and make sure your selected Python environment has `ipykernel`. The picker prefers nearby virtual environments. Only run code and environments you trust.

The installer uses Git and `ed` to apply changes to [lypsoty112/herdr-notebook at b4afd7b](https://github.com/lypsoty112/herdr-notebook/tree/b4afd7b9ddc0ace0ac64fce9652cf38d71dfa8f2). This repository contains the additions, not the original notebook distribution.

Run tests inside the installed notebook folder with `node --experimental-vm-modules --test *.test.mjs`.
