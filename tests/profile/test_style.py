"""StyleProfile: 越用越懂你 — writing style learned from local samples.

V2 evidence from the reproduced idea page: the demo learned a writing
style from local samples (日记 6 / 工作 8 / 博客 6), kept local template
norms, listed not-recommended items, and gave alignment suggestions.
AutOS derives all four deterministically; nothing is invented.
"""

from __future__ import annotations

import dataclasses

import pytest

from autos.profile.style import (
    StyleProfile,
    StyleSample,
    learn_style_profile,
)


def samples_conclusion_first():
    return [
        StyleSample(bucket="work", text="结论：方案可行。\n细节如下。"),
        StyleSample(bucket="blog", text="总结：一次好旅行。\n过程……"),
        StyleSample(bucket="diary", text="结论：今天很累。\n流水账。"),
    ]


def samples_details_first():
    return [
        StyleSample(bucket="diary", text="今天早上去了市场买了鱼，中午开始下雨，" * 3),
        StyleSample(bucket="work", text="会议记录：" + "细节内容。" * 20),
    ]


def test_bucket_counts_match_samples():
    profile = learn_style_profile(
        [
            StyleSample(bucket="diary", text="a"),
            StyleSample(bucket="diary", text="b"),
            StyleSample(bucket="work", text="c"),
        ]
    )
    assert profile.bucket_counts == {"diary": 2, "work": 1}


def test_conclusion_first_detected():
    profile = learn_style_profile(samples_conclusion_first())
    assert profile.conclusion_first is True


def test_details_first_detected():
    profile = learn_style_profile(samples_details_first())
    assert profile.conclusion_first is False


def test_mean_chars_is_honest():
    profile = learn_style_profile(
        [
            StyleSample(bucket="diary", text="12345"),
            StyleSample(bucket="work", text="1234567"),
        ]
    )
    assert profile.mean_chars == pytest.approx(6.0)


def test_sparse_buckets_become_not_recommended():
    profile = learn_style_profile(
        [
            StyleSample(bucket="work", text="只有一条"),
        ]
    )
    assert any("diary" in item for item in profile.not_recommended)
    assert any("blog" in item for item in profile.not_recommended)
    assert not any("work" in item for item in profile.not_recommended)


def test_suggestions_align_with_conclusion_first():
    first = learn_style_profile(samples_conclusion_first())
    assert any("结论" in s for s in first.suggestions)
    second = learn_style_profile(samples_details_first())
    assert any("细节" in s or "补充" in s for s in second.suggestions)


def test_empty_samples_rejected():
    with pytest.raises(ValueError, match="samples"):
        learn_style_profile([])


def test_profile_is_frozen():
    profile = learn_style_profile(samples_conclusion_first())
    assert isinstance(profile, StyleProfile)
    with pytest.raises(dataclasses.FrozenInstanceError):
        profile.mean_chars = 0.0
