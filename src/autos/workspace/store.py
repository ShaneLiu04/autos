"""A root-confined file domain: the safe workspace.

Every path handed to a :class:`Workspace` is resolved inside its root;
absolute paths and ``..`` traversal are rejected. This is the filesystem
half of the V4 evidence trail (safe workspace tools) from the reproduced
idea page.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


class WorkspaceError(Exception):
    """Raised for missing roots, escapes, and unreadable paths."""


@dataclass(frozen=True)
class WorkspaceFile:
    """A file inside the workspace, addressed by its POSIX relative path."""

    path: str
    size: int


class Workspace:
    """A root directory that no caller can escape."""

    def __init__(self, root: Path) -> None:
        if not root.is_dir():
            raise WorkspaceError(f"workspace root does not exist: {root}")
        self._root = root.resolve()

    @property
    def root(self) -> Path:
        return self._root

    def resolve(self, relative: str) -> Path:
        """Resolve *relative* inside the root or raise :class:`WorkspaceError`."""
        candidate = (self._root / relative).resolve()
        if not candidate.is_relative_to(self._root):
            raise WorkspaceError(f"path escapes workspace root: {relative!r}")
        return candidate

    def read_text(self, relative: str) -> str:
        """Read a UTF-8 text file from the workspace."""
        target = self.resolve(relative)
        if not target.is_file():
            raise WorkspaceError(f"not a file in workspace: {relative!r}")
        return target.read_text(encoding="utf-8")

    def list_files(self) -> tuple[WorkspaceFile, ...]:
        """List every file as a sorted tuple of relative POSIX paths."""
        files = [
            WorkspaceFile(
                path=path.relative_to(self._root).as_posix(),
                size=path.stat().st_size,
            )
            for path in sorted(self._root.rglob("*"))
            if path.is_file()
        ]
        return tuple(files)
