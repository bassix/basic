---
{"title":"Core Web Vitals: 3 Quick Wins for Slow Websites","slug":"core-web-vitals-3-quick-wins-for-slow-websites","excerpt":"Is your website feeling sluggish? We've identified three straightforward improvements to boost your Core Web Vitals and improve user experience.","imageAlt":"A stopwatch sits on a desk next to a laptop and notebook in cool morning light."}
---
## Optimize your images

One of the fastest ways to improve Largest Contentful Paint (LCP) is to manage your media files effectively. High-resolution images often weigh down page loading and can cause significant delays during the initialization of the visual experience. You can achieve a substantial speed boost by converting images to modern formats like WebP or AVIF and ensuring they are compressed without losing visible quality. Additionally, use responsive images so that a mobile user doesn't download a desktop-sized banner. Implementing lazy loading for images that are below the fold is another simple way to ensure the browser only spends resources on what the user can actually see first. This reduces the initial payload and keeps the focus on the primary content, providing a much smoother interaction for your visitors.

```bx-image
{"id":"{{media:blog-2}}","align":"full","alt":"A stopwatch sits beside a laptop and notebook on a desk."}
```

## Reduce unused code

Too much JavaScript and CSS can block the main thread, delaying First Input Delay (FID) or Interaction to Next Paint (INP). Modern frameworks often include large libraries where only a fraction of the functions are actually used on a single page. Review your scripts to identify and remove any parts that aren't necessary for the current view. By stripping away unnecessary weight, the browser can process the critical path much faster. This keeps the interactive elements of your site snappy and responsive for your visitors. It is often enough to simply defer non-critical scripts until after the initial page load.

```bx-image
{"id":"{{media:hosting}}","align":"full","alt":"Server racks with blue and green status lights line a data centre aisle."}
```

## Control layout shifts

Cumulative Layout Shift (CLS) happens when elements jump around as the page loads, which can be incredibly frustrating for users. This is often caused by images or advertisements without defined dimensions. By explicitly setting the width and height attributes on your media elements, you reserve the necessary space in the browser's layout engine. This prevents the "jumping" effect that disrupts the reading experience and improves the overall stability of your layout. Ensuring your text remains stable is a fundamental step toward a professional-feeling website that builds trust with your audience.

If you need help auditing your current performance, reach out to us through our [contact form](/en/contact).
