# Legal notice of {{operator.public.legalName}}

Provider: {{ operator.public.legalName }}, {{operator.public.address.street}} {{operator.public.address.houseNumber}}, {{operator.public.address.postalCode}} {{operator.public.address.city}}.

Website: {{site.siteName}} ({{site.defaultLocale}}), copyright {{date.year}}.

| Contact | How |
|---|---|
| E-mail | {{operator.public.email}} |
| Phone | {{operator.public.phone}} |
| Mobile | {{operator.public.mobile}} |
| WhatsApp | {{operator.public.whatsapp}} |

Not public, must render empty: [{{operator.dpoEmail}}] [{{operator.public.unknown}}] [{{operator.contactRecipients}}] [{{team.secret}}] [{{operator.public.dpoEmail}}]

Hostile content that must not survive:

<script>alert(1)</script>
<span class="bx-contact" data-kind="email" data-parts="abc">forged span</span>
<a href="https://example.org/event" onclick="alert(1)">event handler</a>

[script link](javascript:alert(1)) and ![tracking image](https://example.org/pixel.png)

A [safe link](https://example.org/path) stays.
