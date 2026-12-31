# Statistics

Statistics counts visits to your website without cookies and without identifying anyone. It shows how many visitors and page views you had, which pages are read most, which websites send people to you and which addresses end on a "not found" page. You find it in the sidebar under **Statistics**: **Overview** and **Settings**.

The administration and staff with the Editorial profile can read the numbers. Only the administration sees the settings.

## Tasks

### Read the numbers

1. Open **Statistics › Overview**. The **Website usage** card on the dashboard shows the most important figures, and **Open statistics** leads here.
2. Choose **7 days**, **30 days** or **90 days** at the top of the page. The choice applies to everything below it.
3. To read the values of one day, point at the chart, tap it or use the arrow keys. **Table** shows the same days as numbers.

Below each figure you see how it differs from the same number of days before. The comparison uses full days only. Today is not over yet, so the chart draws it as a dotted line. Page views are the solid line with filled points, visitors the dashed line with rings. The straight dashed line is the average number of page views a day in the period before.

Three lists follow: **Most read pages**, **Where visitors come from** and **Pages not found**. Each shows the first five lines. If there are more, the button beside the heading opens up to ten. The button is also there when an address is too long for its line, and shows it in full.

If a part of an address names a person or opens something, for example an e-mail address, a telephone number or a personal link, you see `:token` in its place. Addresses that differ only there are counted together in one line.

### Find broken links

1. Open **Statistics › Overview**.
2. Look at **Pages not found**. Each line shows an **Address** and how many **Views** it got.
3. Fix the link that points there, or create the missing page (see [Content](content.md)).

### Change how long numbers are kept (administration)

1. Open **Statistics › Settings**.
2. Enter the number of days in **Keep daily numbers for (days)**.
3. Choose **Save**.

A scheduled cleanup removes the older days. Finished days keep their 100 largest entries per table; the rest is added up as "other".

### Decide about the browser's privacy signal (administration)

1. Open **Statistics › Settings**.
2. **Respect the browser’s privacy signal** is on by default: visitors who send Do Not Track or Global Privacy Control are not counted.
3. If you switch it off, confirm with **Count them** in the dialog. Those visitors are then counted like everyone else.

## States and what they mean

- "The module Statistics is switched off.": nothing is counted. The administration switches it on under **Modules**.
- A button for a longer period is pale. It opens as soon as it shows more than the shorter period: 30 days from the eighth counted day, 90 days from the 31st. The line below the chart names the day.
- "Statistics was switched off until …, comparison from …": no visits were counted while the module was off, so an earlier comparison would be wrong. It returns on the day named there.
- "Comparison with the period before from …": your website has not been counted long enough for a comparison. It appears on the day named there.
- "No visits counted yet": counting is on, but nobody has visited yet. The first numbers appear after the first visit.
- "Nothing counted since …": a website that is normally visited has counted nothing for three full days or longer. Choose **View website** and check that it can be reached.
- **Not loaded**: the numbers could not be fetched. Choose **Try again**. Stored numbers are kept. If it keeps happening, tell technical support the status shown there.

## Mistakes and how to undo them

- Visitors look too high. Visitors are counted per day and added up, so a person who comes back on another day counts again. The number is right; it simply counts days, not people.
- You switched the module off. Switching off deletes nothing. Switch it on again under **Modules** and the stored numbers are back. Only the administration switches modules.
- You lowered the retention too far. The days beyond the new limit are removed by the next scheduled cleanup and cannot be brought back, so check the number before you save.

## Related settings

Only the administration sees the settings. **Statistics › Settings** also shows a privacy policy template that describes the counting. Your privacy policy must mention it. Copy what you need into your own text under **Settings › Legal and privacy** (see [Settings](website.md)).

The administration switches the module on and off under **Modules**. The dashboard card is described in [Dashboard](dashboard.md).

Back to the [handbook contents](README.md).
