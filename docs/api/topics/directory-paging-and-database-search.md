# Directory paging and database search

The Users list filters and orders in the database before applying its page window; one grouped query supplies status counts under the same name/address and profile filter. Only returned accounts load invitation and mail details. Sorting by state uses the stored account status, then name and stable ID; invitation warnings annotate the returned rows. Tags and Categories use a window over their existing complete catalogue, which tree and picker callers still need. With no paging parameters Users retains exactly its established `items` response; a page beyond the last returns 200 and an empty list.

Name/address contains searches use native `LOWER` and parameterized `LIKE`, as the contact request list does; `%`, `_` and the escape character are literal. MariaDB and PostgreSQL fold umlauts. SQLite's native case folding covers ASCII only: `müller` does not find `MÜLLER` there. This limitation affects SQLite display names; email addresses are normalized separately. No extra search columns or functions are installed. Tests pin the difference per engine (#1830, PO comment 42947).

## Customer records

In the person model, the admin lists at `/api/admin/contact-requests`, `/api/admin/comments` and `/api/admin/newsletter/subscribers` accept `customer=<uuid>`. The viewer needs the list permission and `customers.read`. Both modules must be active. A missing or trashed customer matches nothing.

The filter compares the normalized address with the customer's current person and email contact addresses. To open one address group, add `member=<uuid>` with the ID of the person or email contact detail that supplies the address. A member of another customer matches nothing. Leave out `search`. The usual text search limits do not apply to the address.

Contact requests include all states except trash when status is omitted or `status=all`. A mixed or capped count uses this view. Customer comments default to `view=all`, which includes pending and approved guest comments. Subscribers exclude trash by default. The subscriber CSV accepts the same customer filter.

In the opposite direction only a person's address can identify a customer. The record, person, live customer and display name are read together.
