# UI checklist

The Product Owner checks every UI change against this list in the browser at 390, 1024 and 1440 px (layout changes also 3840 px), light and dark, before the merge. Each item comes from a real defect. The list never grows beyond 15 items: a new lesson replaces the weakest one.

1. Header, content and footer share one edge (the page frame); no component sets its own page width or page gutter.
2. Sticky elements keep a visible gap below the sticky header and never touch or cover it.
3. Document navigation (legal pages, help) sits on the left, right beside the text (reference: policies.google.com/privacy).
4. Related elements stay close together; columns are never pushed apart to the edges of a wide screen.
5. URLs are in the language of the page (`/de/impressum`, not `/de/legal-notice`).
6. At 390 px: no horizontal scrolling, menus and indexes collapsed, the main text starts on the first screen.
7. Every navigation entry shows its label where a person needs it (drawer labels, tooltip on an icon-only rail).
8. Values shown to people are localized labels, never enum values or ISO codes.
9. Notes describe the actual state (no "needs JavaScript" while JavaScript runs).
10. Sign-in and password forms work with password managers (real field names, autocomplete, honeypot after the credentials).
11. Wide screens: every admin page starts on one shared content edge with a bounded gap beside the navigation; at 4K the room beside a form is kept for adjacent context (section navigation, preview), never filled by stretched inputs. Website pages keep the content width and scale proportionally.
12. Examples in the style guide render at the width they demonstrate; nothing overlaps.
13. Text in the admin area and the style guide fills its block before wrapping; page and form width caps stay. A one-time hint starts folded behind its info button and opens on click; its open or closed state is restored per account.
14. Continuous motion exists only in public `bx-motion` scenes: complete still content, one pause sign for the page, keyboard pause for the page, reduced motion, forced colours and print still, off-screen and hidden-tab pause. Check `expectMotionContract(page)`.
