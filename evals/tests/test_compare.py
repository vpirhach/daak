from daak_evals.compare import results_match


def test_identical_rows_match():
    assert results_match([(1, "a"), (2, "b")], [(1, "a"), (2, "b")])


def test_row_order_is_ignored():
    assert results_match([(2, "b"), (1, "a")], [(1, "a"), (2, "b")])


def test_duplicates_are_ignored():
    # Known blind spot: a missing DISTINCT is not punished.
    assert results_match([(1,), (1,)], [(1,)])


def test_column_order_matters():
    assert not results_match([("a", 1)], [(1, "a")])


def test_extra_column_fails():
    assert not results_match([("a", 1)], [("a",)])


def test_missing_row_fails():
    assert not results_match([(1,)], [(1,), (2,)])


def test_int_equals_float():
    assert results_match([(1,)], [(1.0,)])


def test_text_does_not_equal_int():
    assert not results_match([("1",)], [(1,)])


def test_float_precision_is_exact():
    # Known blind spot: tiny rounding differences fail.
    assert not results_match([(1 / 3,)], [(0.3333333,)])


def test_null_matches_null():
    assert results_match([(None,)], [(None,)])


def test_both_empty_match():
    assert results_match([], [])
