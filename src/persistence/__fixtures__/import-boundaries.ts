/**
 * Lint fixture for the persistence layer's boundary rules; never imported by the app.
 * scripts/check-import-boundaries.ts requires lint errors on exactly the `forbidden` lines.
 *
 * @packageDocumentation
 */
import '../../domain/index.ts'; // boundary: allowed
import '../../io/index.ts'; // boundary: forbidden
import '../../pwa/index.ts'; // boundary: forbidden
import '../../ui/index.ts'; // boundary: forbidden
