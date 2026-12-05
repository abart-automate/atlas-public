/**
 * Lint fixture for the domain layer's boundary rules; never imported by the app.
 * scripts/check-import-boundaries.ts requires lint errors on exactly the `forbidden` lines.
 *
 * @packageDocumentation
 */
import '../../persistence/index.ts'; // boundary: forbidden
import '../../io/index.ts'; // boundary: forbidden
import '../../pwa/index.ts'; // boundary: forbidden
import '../../ui/index.ts'; // boundary: forbidden
import 'react'; // boundary: forbidden

/** Touches a DOM global, which the domain layer must not do. */
export const title: string = document.title; // boundary: forbidden
