# Public post card

Import `PostCard` from `@basic/contexts/blog/public`. The documented `@basic/pages-default/blog` alias remains available. This is the same `bx-post-card` component the managed listing uses.
It accepts public data, so a project can compose its own latest-post list without
copying the starter's card markup or styles. The title link covers the card and the topic links stay independent.

```html
<bx-post-card [heading]="post.title" [href]="post.path" [excerpt]="post.excerpt" [publishedAt]="post.publishedAt" [media]="post.teaserMedia" [tags]="post.tags ?? []" />
```

`heading` and `href` are required; the other inputs above are optional. `currentTopic` prioritises that topic among
the three shown links. `view="list"` selects the wide card layout; the visitor's remembered listing preference
continues to apply. Optional `surface="filled"` uses the surface-container-low role (lifted in dark),
`padding="spacious"` uses space 6 instead of 4, and `excerptTone="secondary"` uses on-surface-variant.
The defaults retain the listing's existing presentation. The Data style-guide page shows default and filled cards.
