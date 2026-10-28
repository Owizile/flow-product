---
name: test-calculator
description: Проверка арифметического калькулятора, его вычислений, ввода и обработки ошибок. Используйте при тестировании калькулятора или составлении плана его проверки.
---

# Тестирование калькулятора

Test the calculator requested by the user, using its existing interface and test framework. First read its requirements: supported operations, input format, numeric precision and error behavior. Do not assume scientific functions or a particular UI exist.

Respect the current Flow role. During architecture, produce a test plan; during quality, implement and run appropriate tests. Do not start another Waterfall stage or silently change product behavior to make tests pass.

Cover applicable cases:

- Addition, subtraction, multiplication and division: positive and negative operands, zero, repeated operations. Example results: 2 + 3 = 5; 3 - 8 = -5; -4 * 3 = -12; 8 / 2 = 4.
- Decimal arithmetic: 0.1 + 0.2 compared using the documented display rounding or numeric tolerance, not an arbitrary exact floating-point equality.
- Division by zero and invalid input: verify the specified error behavior. If unspecified, record the ambiguity instead of inventing an expected result.
- For an expression parser, operator precedence and parentheses: 2 + 3 * 4 = 14; (2 + 3) * 4 = 20. Mark these cases not applicable for a calculator that only accepts two operands and an operator.
- For a UI, clear/reset, decimal entry and the supported input methods; check that an error can be cleared and a new calculation performed.

Run the relevant existing tests, add focused regression tests for observed defects, and record each check's input, expected result, actual result and command/output evidence. Keep product defects separate from test invocation errors. Do not report unexecuted tests as passed. If the current stage requests a report, include a coverage summary and actionable defects in that stage's artifact directory.
