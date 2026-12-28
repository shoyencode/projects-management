# Design

- Phone first, then large screens.
- Colors, spacing and sizes: the variables of `src/style.css`. A new value goes there, never in a component.
- Light and dark, following the setting of the device.
- Every screen handles three states: empty, loading, failed. An error says what to do.
- Accessibility: AA contrast, touch targets of 24 px or more, visible focus, reduced motion when the device asks for it.
