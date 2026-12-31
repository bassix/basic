/**
 * The body of a legal page exactly as `GET /api/legal/en/legal-notice` delivers it: the Markdown pipeline
 * (`SanitizingMarkdownRenderer`: CommonMark with GFM tables, then the allowlist sanitizer) rendered this text with the
 * `ContactSpans` placeholders of R-95-06 and without the first heading, which the page template shows as its title.
 * Made-up text; the pipeline emits no `figure`, image or checkbox, so the sample holds none.
 */
export const RICH_TEXT_SAMPLE = `<h2>Provider</h2>
<p>Demo Studio GmbH, <strong>Meßweg 7</strong>, 41542 Dormagen. See the <a href="https://example.org/path" rel="noopener noreferrer">commission portal</a> and <em>the rules</em>.</p>
<h3>Contact</h3>
<table>
<thead>
<tr>
<th>Channel</th>
<th>Value</th>
</tr>
</thead>
<tbody>
<tr>
<td>E-mail</td>
<td><span class="bx-contact" data-kind="email"></span></td>
</tr>
<tr>
<td>Phone</td>
<td><span class="bx-contact" data-kind="phone"></span></td>
</tr>
</tbody>
</table>
<h4>Liability for content</h4>
<ul>
<li>First point</li>
<li>Second point with <code>inline code</code></li>
</ul>
<ol>
<li>First step</li>
<li>Second step</li>
</ol>
<blockquote>
<p>Quoted text of a statute.</p>
</blockquote>
<pre><code class="language-typescript">// Keep visitor statistics anonymous.
function retainVisits(days: number): string {
  return JSON.stringify({ days, enabled: true });
}
retainVisits(7);
</code></pre>
<hr />
<h5>Fifth level</h5>
<h6>Sixth level</h6>
`;
