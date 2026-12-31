# Localized admin writes

When a write would change a value in a switched-off language, the API returns
`422 validation` with `language_disabled` on the affected field, for example
`{"code":"validation","violations":[{"field":"names","code":"language_disabled"}]}`.
Only this violation identifies a disabled language. Ordinary field errors such as
empty list names keep their existing validation codes.
