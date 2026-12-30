# Design

- Phone first, then large screens.
- Colors, spacing and sizes: the variables of `src/style.css`. A new value goes there, never in a component.
- Light and dark, following the setting of the device.
- Every screen handles three states: empty, loading, failed. An error says what to do.
- Accessibility: AA contrast, touch targets of 24 px or more, visible focus, reduced motion when the device asks for it.
- Logo: drawn for this application along with its first visual direction, never taken from another project. Each look offered to the owner shows its logo. One simple shape, readable at 16 px.
- Files of the logo: an SVG for the browser tab and a PNG of 180 px for the iPhone home screen (`apple-touch-icon`), both linked in `index.html`, which has no icon until then. If the application can be installed, the PNG icons of its manifest come from the same drawing.
