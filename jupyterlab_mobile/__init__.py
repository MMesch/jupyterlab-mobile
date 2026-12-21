"""Touch-friendly mobile layout for JupyterLab."""
try:
    from ._version import __version__
except ImportError:  # pragma: no cover
    __version__ = "0.5.1"


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": "jupyterlab-mobile"}]
