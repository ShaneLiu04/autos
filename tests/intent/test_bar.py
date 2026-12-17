"""IntentBar command parsing: the deterministic M1 intent vocabulary."""

import pytest

from autos.intent.bar import (
    IntentBarError,
    OpenCommand,
    RenderCommand,
    SectionCommand,
    parse,
)
from autos.surface.edit import SectionPatch


class TestParse:
    def test_open(self) -> None:
        command = parse("/open plans/travel.md")

        assert command == OpenCommand(path="plans/travel.md")

    def test_open_preserves_spaces_in_path(self) -> None:
        command = parse("/open   my docs/旅行 计划.md  ")

        assert command == OpenCommand(path="my docs/旅行 计划.md")

    def test_render(self) -> None:
        assert parse("  /render ") == RenderCommand()

    def test_section_span_edit(self) -> None:
        command = parse("/section budget-chart span=12")

        assert command == SectionCommand(
            section_id="budget-chart", patch=SectionPatch(span=12)
        )

    def test_section_content_edit_keeps_spaces(self) -> None:
        command = parse("/section budget-chart content=修改成预算 明细")

        assert isinstance(command, SectionCommand)
        assert command.section_id == "budget-chart"
        assert command.patch.content == "修改成预算 明细"

    def test_section_requires_id(self) -> None:
        with pytest.raises(IntentBarError, match="section"):
            parse("/section")

    def test_section_requires_edit(self) -> None:
        with pytest.raises(IntentBarError, match="span"):
            parse("/section budget-chart")

    def test_section_rejects_unknown_edit(self) -> None:
        with pytest.raises(IntentBarError, match="unsupported"):
            parse("/section budget-chart color=red")

    def test_span_must_be_integer(self) -> None:
        with pytest.raises(IntentBarError, match="integer"):
            parse("/section budget-chart span=wide")

    def test_line_without_slash_rejected(self) -> None:
        with pytest.raises(IntentBarError, match="intent"):
            parse("打开文件")

    def test_unknown_command_rejected(self) -> None:
        with pytest.raises(IntentBarError, match="unknown"):
            parse("/fly away")

    def test_open_requires_path(self) -> None:
        with pytest.raises(IntentBarError, match="path"):
            parse("/open")
