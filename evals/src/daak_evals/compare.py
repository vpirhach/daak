"""Decide whether a predicted query's result matches the gold query's result.

This is BIRD's "execution accuracy" (EX) rule: run both queries, compare the rows.
"""


def results_match(pred_rows: list[tuple], gold_rows: list[tuple]) -> bool:
    # REVIEW: the core rule. Results are compared as SETS of rows, exactly like the
    # official BIRD script (`set(predicted_res) == set(ground_truth_res)`). We copy it
    # on purpose so our numbers are comparable with published BIRD scores. Below are its
    # blind spots; the step's Review question "where can scoring be unfair?" is about these.
    #
    # 1. Row ORDER is ignored. "Top 5 by revenue" sorted the wrong way still passes as long
    #    as the same 5 rows come back.
    # 2. DUPLICATES are ignored. [(1,), (1,)] equals [(1,)], so a missing DISTINCT is never
    #    punished, and an extra JOIN that duplicates rows can still pass.
    # 3. Column ORDER *does* matter, because each row is a tuple: (name, age) != (age, name).
    #    A correct query that selects columns in another order fails.
    # 4. Extra COLUMNS fail: SELECT name, id vs SELECT name are different rows.
    # 5. FLOATS are compared exactly: 0.3333333 != 0.33333334. Computing a ratio as
    #    a/b*100 vs 100.0*a/b can differ in the last digit and fail.
    # 6. Types differ: 1 (int) == 1.0 (float) in Python, so that case passes, but
    #    '1' (text) != 1 (int) fails.
    # 7. NULL: Python's None == None is True, so two NULL rows match (unlike SQL's NULL = NULL).
    #
    # Ideas for a fairer scorer (not used, to stay comparable): round floats, compare
    # columns as a multiset, or use BIRD's "Soft F1" metric.
    return set(pred_rows) == set(gold_rows)
