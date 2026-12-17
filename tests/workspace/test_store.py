"""Workspace store: a root-confined file domain.

V4 evidence from the reproduced idea page: the demo system exposed a
``mcp__matrix_safe_workspace_workspace_read_text`` tool. AutOS keeps the
same safety property: every path is resolved inside the workspace root and
traversal outside is rejected. No raw filesystem reach-through, ever.
"""

from __future__ import annotations

import pytest

from autos.workspace.store import Workspace, WorkspaceError


def make_tree(tmp_path) -> Workspace:
    (tmp_path / "root").mkdir()
    (tmp_path / "root" / "mydocs").mkdir()
    (tmp_path / "root" / "mydocs" / "photo.md").write_text(
        "# 照片", encoding="utf-8"
    )
    (tmp_path / "root" / "plan.md").write_text("计划", encoding="utf-8")
    return Workspace(tmp_path / "root")


def test_root_must_exist(tmp_path):
    with pytest.raises(WorkspaceError, match="root"):
        Workspace(tmp_path / "missing")


def test_read_text_utf8(tmp_path):
    workspace = make_tree(tmp_path)
    assert workspace.read_text("plan.md") == "计划"


def test_read_text_subdirectory(tmp_path):
    workspace = make_tree(tmp_path)
    assert workspace.read_text("mydocs/photo.md") == "# 照片"


def test_read_text_missing_file(tmp_path):
    workspace = make_tree(tmp_path)
    with pytest.raises(WorkspaceError, match="not a file"):
        workspace.read_text("ghost.md")


def test_read_text_rejects_parent_escape(tmp_path):
    workspace = make_tree(tmp_path)
    (tmp_path / "outside.txt").write_text("secret", encoding="utf-8")
    with pytest.raises(WorkspaceError, match="escapes"):
        workspace.read_text("../outside.txt")


def test_read_text_rejects_nested_escape(tmp_path):
    workspace = make_tree(tmp_path)
    with pytest.raises(WorkspaceError, match="escapes"):
        workspace.read_text("mydocs/../../outside.txt")


def test_read_text_rejects_absolute_path(tmp_path):
    workspace = make_tree(tmp_path)
    with pytest.raises(WorkspaceError, match="escapes"):
        workspace.read_text("C:/Windows/system.ini")


def test_list_files_sorted_relative_posix(tmp_path):
    workspace = make_tree(tmp_path)
    files = workspace.list_files()
    assert [f.path for f in files] == ["mydocs/photo.md", "plan.md"]
    assert files[0].size == len("# 照片".encode())
    assert files[1].size == len("计划".encode())


def test_list_files_empty_root(tmp_path):
    (tmp_path / "root").mkdir()
    workspace = Workspace(tmp_path / "root")
    assert workspace.list_files() == ()
