# Cookie notice and external media

Enable the notice under Settings › Content. Its translated defaults work without custom text; an operator may provide
one text per public language. The footer opens Cookie settings again. Necessary-only refuses external media; Accept all
or a saved external-media choice permits it. A one-video choice does not persist consent for other videos.

Use the existing `embed` block with an allowlisted YouTube privacy-enhanced or Vimeo player address. Keep the title,
provider and text link available before consent. No provider frame, poster or preconnection is made before permission.
Withdrawal removes loaded frames immediately. The provider origin also belongs in `CSP_FRAME_SRC`; consent alone
cannot override CSP. A playback failure leaves the title and text link available.

The Build-outs style guide uses memory-only consent and a local preview, with no provider playback. The web-agency demo
uses the actual notice, persistent consent and footer reopening on its Services page (`leistungen`);
its video remains a page block. Its demo settings declare `cookieNoticeEnabled`;
ordinary reloads preserve operator edits, and the base seed remains off.
