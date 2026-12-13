# Herdr App: Notebook

Open Jupyter notebooks in native tabs. Choose a Python environment, edit cells and run code. Reader tabs are separate and read-only.

## Install

Use Herdr App 0.1.21 on macOS. Start the app once before installation.

```sh
git clone https://github.com/danielpradilla/herdr-notebook.git
cd herdr-notebook
sh install.sh
```

The installer uses `HERDR_APP_HOME` (default: `~/.config/herdr-app`). It stops if the destination exists. It does not change your layout or shortcuts.

The installer uses Git and `ed` to apply these changes to [lypsoty112/herdr-notebook at b4afd7b](https://github.com/lypsoty112/herdr-notebook/tree/b4afd7b9ddc0ace0ac64fce9652cf38d71dfa8f2). This repository contains the additions, not the original notebook distribution.

Command-click a terminal path ending in .ipynb, or use the [Files panel](https://github.com/danielpradilla/herdr-files-notebook). To run cells, install uv and make sure the selected Python environment has ipykernel. The picker prefers nearby virtual environments. Only run code and Python environments you trust. Remote notebooks are read-only.

Run tests inside the installed notebook folder with `node --experimental-vm-modules --test *.test.mjs`.
